// 飞书多维表格直连客户端（零服务器架构核心 SDK，浏览器插件与 Node 通用）
import { FEISHU_FIELD_NAMES, FEISHU_REQUIRED_FIELDS, type FeishuFieldSpec } from './feishu-schema.js';
import { detectPlatform } from './platform.js';
import {
  ClipPayloadSchema,
  FeishuConfigSchema,
  type ClipInput,
  type ErrorCode,
  type FeishuConfig,
  type FeishuConfigInput,
  type FeishuHealthResult,
  type MediaItem,
  type SaveClipResult,
} from './schema.js';
import { normalizeUrl } from './url.js';

/** 提前 10 分钟刷新 Token，防止边界过期 */
const TOKEN_REFRESH_BUFFER_MS = 10 * 60 * 1000;

/** 飞书单单元格安全文本上限（留足余量防超限报错） */
const MAX_CELL_TEXT_LENGTH = 48_000;

/** 飞书 Token 失效错误码集合 */
const TOKEN_INVALID_CODES = new Set([99991661, 99991663, 99991664]);

/** 飞书无权限错误码集合 */
const PERMISSION_DENIED_CODES = new Set([91402, 91403, 1254002, 99991672]);

/** 飞书字段不匹配或格式错误码集合 */
const SCHEMA_MISMATCH_CODES = new Set([1254043, 1254060, 1254064]);

/** 飞书限流错误码 */
const RATE_LIMIT_CODE = 1254607;

export interface CachedToken {
  appId: string;
  token: string;
  expiresAt: number;
}

/** 可注入的 Token 存储接口：浏览器插件用 chrome.storage.local，Node 用 MemoryTokenStore */
export interface TokenStore {
  get(): Promise<CachedToken | null>;
  set(data: CachedToken): Promise<void>;
  clear(): Promise<void>;
}

/** 默认内存级 Token 缓存实现（适用于 Node 脚本与单元测试） */
export class MemoryTokenStore implements TokenStore {
  private cached: CachedToken | null = null;

  async get(): Promise<CachedToken | null> {
    return this.cached;
  }

  async set(data: CachedToken): Promise<void> {
    this.cached = data;
  }

  async clear(): Promise<void> {
    this.cached = null;
  }
}

/** 飞书业务异常（包含统一错误码与原始飞书错误码） */
export class FeishuApiError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly rawCode?: number
  ) {
    super(message);
    this.name = 'FeishuApiError';
  }
}

export interface FeishuFieldMeta {
  field_id: string;
  field_name: string;
  type: number;
  is_primary?: boolean;
  property?: {
    options?: Array<{ id?: string; name: string; color?: number }>;
    [key: string]: unknown;
  };
}

interface FeishuApiResponse<T = unknown> {
  code: number;
  msg: string;
  data?: T;
}

interface FeishuRecordItem {
  record_id: string;
  fields: Record<string, unknown>;
}

export interface EnsureFieldsReport {
  renamedPrimary: boolean;
  created: string[];
  skipped: string[];
  updatedOptions: Array<{ fieldName: string; added: string[] }>;
  typeMismatches: Array<{ fieldName: string; actualType: number; expectedType: number }>;
}

export interface FeishuClientOptions {
  tokenStore?: TokenStore;
  fetchImpl?: typeof fetch;
  /** 限流重试等待时间（毫秒），默认 500ms，测试时可调小 */
  retryDelayMs?: number;
}

/**
 * 飞书多维表格直连客户端
 */
export class FeishuBitableClient {
  private readonly config: FeishuConfig;
  private readonly tokenStore: TokenStore;
  private readonly fetchImpl: typeof fetch;
  private readonly retryDelayMs: number;
  private readonly baseUrl: string;

  constructor(configInput: FeishuConfigInput, options: FeishuClientOptions = {}) {
    this.config = FeishuConfigSchema.parse(configInput);
    this.tokenStore = options.tokenStore ?? new MemoryTokenStore();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.retryDelayMs = options.retryDelayMs ?? 500;
    this.baseUrl = this.config.baseUrl.replace(/\/+$/, '');
  }

  /**
   * 获取有效的 tenant_access_token（自动命中缓存，提前 10 分钟刷新）
   */
  async getTenantAccessToken(forceRefresh = false): Promise<string> {
    const now = Date.now();
    if (!forceRefresh) {
      const cached = await this.tokenStore.get();
      if (
        cached &&
        cached.appId === this.config.appId &&
        cached.expiresAt - TOKEN_REFRESH_BUFFER_MS > now
      ) {
        return cached.token;
      }
    }

    let resp: Response;
    try {
      resp = await this.fetchImpl(
        `${this.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({
            app_id: this.config.appId,
            app_secret: this.config.appSecret,
          }),
        }
      );
    } catch (err) {
      throw new FeishuApiError(
        'NETWORK_ERROR',
        `连接飞书鉴权接口失败，请检查网络：${err instanceof Error ? err.message : String(err)}`
      );
    }

    const json = (await resp.json()) as {
      code: number;
      msg: string;
      tenant_access_token?: string;
      expire?: number;
    };

    if (json.code !== 0 || !json.tenant_access_token) {
      throw new FeishuApiError(
        'FEISHU_AUTH_FAILED',
        `飞书应用鉴权失败 [${json.code}]：${json.msg}（请检查 App ID 与 App Secret）`,
        json.code
      );
    }

    const expireSec = json.expire ?? 7200;
    await this.tokenStore.set({
      appId: this.config.appId,
      token: json.tenant_access_token,
      expiresAt: now + expireSec * 1000,
    });

    return json.tenant_access_token;
  }

  /**
   * 统一飞书开放平台 HTTP 请求封装（内置 Token 失效自愈 + 限流退避重试）
   */
  private async request<T>(
    path: string,
    init: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown } = {},
    retryState = { authRetried: false, rateRetried: false }
  ): Promise<T> {
    const token = await this.getTenantAccessToken();
    const url = `${this.baseUrl}${path}`;

    let resp: Response;
    try {
      resp = await this.fetchImpl(url, {
        method: init.method ?? 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
    } catch (err) {
      throw new FeishuApiError(
        'NETWORK_ERROR',
        `请求飞书接口网络异常：${err instanceof Error ? err.message : String(err)}`
      );
    }

    // 处理 HTTP 429 限流
    if (resp.status === 429 && !retryState.rateRetried) {
      await delay(this.retryDelayMs);
      return this.request<T>(path, init, { ...retryState, rateRetried: true });
    }

    const json = (await resp.json()) as FeishuApiResponse<T>;

    if (json.code === 0) {
      return json.data as T;
    }

    // Token 失效自动清缓存重试一次
    if (TOKEN_INVALID_CODES.has(json.code) && !retryState.authRetried) {
      await this.tokenStore.clear();
      return this.request<T>(path, init, { ...retryState, authRetried: true });
    }

    // 飞书 QPS 限流自动退避重试一次
    if (json.code === RATE_LIMIT_CODE && !retryState.rateRetried) {
      await delay(this.retryDelayMs);
      return this.request<T>(path, init, { ...retryState, rateRetried: true });
    }

    throw mapFeishuError(json.code, json.msg);
  }

  /**
   * 获取目标数据表的全部字段元数据
   */
  async listFields(): Promise<FeishuFieldMeta[]> {
    const data = await this.request<{ items?: FeishuFieldMeta[] }>(
      `/open-apis/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/fields?page_size=100`
    );
    return data?.items ?? [];
  }

  /**
   * 健康检查：验证连接、权限以及 14 个标准字段完整性
   */
  async checkHealth(): Promise<FeishuHealthResult> {
    const fields = await this.listFields();
    const fieldMap = new Map(fields.map((f) => [f.field_name, f]));

    const missingFields: string[] = [];
    const typeMismatches: FeishuHealthResult['typeMismatches'] = [];

    for (const spec of FEISHU_REQUIRED_FIELDS) {
      const actual = fieldMap.get(spec.field_name);
      if (!actual) {
        missingFields.push(spec.field_name);
      } else if (actual.type !== spec.type) {
        typeMismatches.push({
          fieldName: spec.field_name,
          actualType: actual.type,
          expectedType: spec.type,
        });
      }
    }

    return {
      connected: true,
      tableFieldCount: fields.length,
      missingFields,
      typeMismatches,
    };
  }

  /**
   * 幂等初始化/补齐 15 个标准字段（并无损向已有单选/多选字段追加缺失的预置选项）
   */
  async ensureRequiredFields(): Promise<EnsureFieldsReport> {
    const fields = await this.listFields();
    const existing = new Map(fields.map((f) => [f.field_name, f]));

    const report: EnsureFieldsReport = {
      renamedPrimary: false,
      created: [],
      skipped: [],
      updatedOptions: [],
      typeMismatches: [],
    };

    // 若第一列主键列尚未命名为「标题」且表中没有「标题」列，则将其直接重命名为「标题」
    const primaryField = fields.find((f) => f.is_primary);
    if (
      primaryField &&
      primaryField.field_name !== FEISHU_FIELD_NAMES.TITLE &&
      !existing.has(FEISHU_FIELD_NAMES.TITLE)
    ) {
      await this.request(
        `/open-apis/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/fields/${primaryField.field_id}`,
        {
          method: 'PUT',
          body: { field_name: FEISHU_FIELD_NAMES.TITLE, type: 1 },
        }
      );
      existing.set(FEISHU_FIELD_NAMES.TITLE, {
        ...primaryField,
        field_name: FEISHU_FIELD_NAMES.TITLE,
        type: 1,
      });
      report.renamedPrimary = true;
    }

    // 逐个校验并补建缺失字段或无损补齐单选/多选新选项（如「抖音」「视频」）
    for (const spec of FEISHU_REQUIRED_FIELDS) {
      const current = existing.get(spec.field_name);
      if (current) {
        if (current.type !== spec.type) {
          report.typeMismatches.push({
            fieldName: spec.field_name,
            actualType: current.type,
            expectedType: spec.type,
          });
        } else {
          const added = await this.appendMissingSelectOptions(current, spec);
          if (added.length > 0) {
            report.updatedOptions.push({ fieldName: spec.field_name, added });
          }
          report.skipped.push(spec.field_name);
        }
        continue;
      }

      await this.createField(spec);
      report.created.push(spec.field_name);
    }

    return report;
  }

  /** 为已存在的单选/多选字段无损追加尚未包含的预置选项（保留原选项 ID 与自定义选项） */
  private async appendMissingSelectOptions(
    current: FeishuFieldMeta,
    spec: FeishuFieldSpec
  ): Promise<string[]> {
    if (spec.type !== 3 && spec.type !== 4) return [];
    const desiredRaw = spec.property?.options;
    if (!Array.isArray(desiredRaw) || desiredRaw.length === 0) return [];

    const existingOptions = current.property?.options ?? [];
    const existingNames = new Set(existingOptions.map((o) => o.name));
    const missingNames = desiredRaw
      .map((item) => (typeof item === 'object' && item !== null ? (item as { name?: unknown }).name : undefined))
      .filter((name): name is string => typeof name === 'string' && name.length > 0 && !existingNames.has(name));

    if (missingNames.length === 0) return [];

    await this.request(
      `/open-apis/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/fields/${current.field_id}`,
      {
        method: 'PUT',
        body: {
          field_name: current.field_name,
          type: current.type,
          property: {
            ...(current.property ?? {}),
            options: [...existingOptions, ...missingNames.map((name) => ({ name }))],
          },
        },
      }
    );

    return missingNames;
  }

  /** 创建单个字段 */
  private async createField(spec: FeishuFieldSpec): Promise<void> {
    const body: Record<string, unknown> = {
      field_name: spec.field_name,
      type: spec.type,
    };
    if (spec.property) {
      body.property = spec.property;
    }

    await this.request(
      `/open-apis/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/fields`,
      { method: 'POST', body }
    );
  }

  /**
   * 一次性读取飞书多维表格「标签」与「内容分类」所有现有选项（减少接口请求次数）
   */
  async listMetadataOptions(): Promise<{ tags: string[]; categories: string[] }> {
    const fields = await this.listFields();
    const tagField = fields.find((f) => f.field_name === FEISHU_FIELD_NAMES.TAGS);
    const categoryField = fields.find((f) => f.field_name === FEISHU_FIELD_NAMES.CATEGORY);
    return {
      tags: (tagField?.property?.options ?? []).map((opt) => opt.name).filter(Boolean),
      categories: (categoryField?.property?.options ?? []).map((opt) => opt.name).filter(Boolean),
    };
  }

  /**
   * 读取飞书多维表格「标签」字段所有现有选项（供弹窗下拉联想）
   */
  async listTagOptions(): Promise<string[]> {
    const { tags } = await this.listMetadataOptions();
    return tags;
  }

  /**
   * 读取飞书多维表格「内容分类」单选字段所有现有选项
   */
  async listCategoryOptions(): Promise<string[]> {
    const { categories } = await this.listMetadataOptions();
    return categories;
  }

  /**
   * 按「规范链接 + 收藏类型 != 划词剪藏」检索已有整篇记录
   */
  async findExistingRecord(canonicalUrl: string): Promise<FeishuRecordItem | null> {
    const data = await this.request<{ items?: FeishuRecordItem[] }>(
      `/open-apis/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/records/search`,
      {
        method: 'POST',
        body: {
          page_size: 5,
          filter: {
            conjunction: 'and',
            conditions: [
              {
                field_name: FEISHU_FIELD_NAMES.CANONICAL_URL,
                operator: 'is',
                value: [canonicalUrl],
              },
              {
                field_name: FEISHU_FIELD_NAMES.CLIP_TYPE,
                operator: 'isNot',
                value: ['划词剪藏'],
              },
            ],
          },
        },
      }
    );

    return data?.items?.[0] ?? null;
  }

  /**
   * 核心收藏写入入口（支持智能去重更新与划词追加）
   */
  async saveClip(rawInput: ClipInput): Promise<SaveClipResult> {
    const parsed = ClipPayloadSchema.safeParse(rawInput);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；');
      throw new FeishuApiError('INVALID_PAYLOAD', `收藏数据校验失败：${msg}`);
    }

    const payload = parsed.data;
    const canonicalUrl = payload.canonicalUrl
      ? normalizeUrl(payload.canonicalUrl)
      : normalizeUrl(payload.url);
    const platform = payload.platform ?? detectPlatform(payload.url);

    // 决定写入模式：显式 append 或划词剪藏直接新增；其余执行按规范链接查重更新
    const shouldUpsert =
      payload.mode === 'upsert' ||
      (payload.mode === 'auto' && payload.clipType !== '划词剪藏');

    const existing = shouldUpsert ? await this.findExistingRecord(canonicalUrl) : null;

    const fields = buildFeishuRecordFields({
      payload,
      canonicalUrl,
      platform,
      existingFields: existing?.fields,
    });

    let recordId: string;
    let action: 'created' | 'updated';

    if (existing) {
      const updated = await this.request<{ record?: { record_id: string } }>(
        `/open-apis/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/records/${existing.record_id}`,
        { method: 'PUT', body: { fields } }
      );
      recordId = updated?.record?.record_id ?? existing.record_id;
      action = 'updated';
    } else {
      const created = await this.request<{ record?: { record_id: string } }>(
        `/open-apis/bitable/v1/apps/${this.config.appToken}/tables/${this.config.tableId}/records`,
        { method: 'POST', body: { fields } }
      );
      recordId = created?.record?.record_id ?? '';
      action = 'created';
    }

    return {
      action,
      recordId,
      canonicalUrl,
      feishuRecordUrl: this.buildRecordUrl(recordId),
    };
  }

  /** 生成飞书多维表格记录直达链接 */
  buildRecordUrl(recordId?: string): string {
    const isLark = this.baseUrl.includes('larksuite.com');
    const webHost = isLark ? 'https://www.larksuite.com' : 'https://feishu.cn';
    const base = `${webHost}/base/${this.config.appToken}?table=${this.config.tableId}`;
    return recordId ? `${base}&record=${recordId}` : base;
  }
}

/** 构造符合飞书多维表格各字段类型规范的 fields 对象 */
function buildFeishuRecordFields(params: {
  payload: ReturnType<typeof ClipPayloadSchema.parse>;
  canonicalUrl: string;
  platform: string;
  existingFields?: Record<string, unknown>;
}): Record<string, unknown> {
  const { payload, canonicalUrl, platform, existingFields } = params;

  const fields: Record<string, unknown> = {
    [FEISHU_FIELD_NAMES.TITLE]: payload.title.slice(0, 300),
    [FEISHU_FIELD_NAMES.PLATFORM]: platform,
    [FEISHU_FIELD_NAMES.CLIP_TYPE]: payload.clipType,
    [FEISHU_FIELD_NAMES.CONTENT]: truncateCellText(payload.content),
    [FEISHU_FIELD_NAMES.SOURCE_URL]: {
      text: '打开原文',
      link: payload.url,
    },
    [FEISHU_FIELD_NAMES.CANONICAL_URL]: canonicalUrl,
    [FEISHU_FIELD_NAMES.CLIPPED_AT]: Date.now(),
  };

  const existingCategory = existingFields?.[FEISHU_FIELD_NAMES.CATEGORY];
  if (payload.category && payload.category.trim().length > 0) {
    fields[FEISHU_FIELD_NAMES.CATEGORY] = payload.category.trim();
  } else if (typeof existingCategory === 'string' && existingCategory.trim().length > 0) {
    // 更新已有记录且本次未选分类时，保留原记录的分类不被清空
    fields[FEISHU_FIELD_NAMES.CATEGORY] = existingCategory.trim();
  }

  if (payload.excerpt) {
    fields[FEISHU_FIELD_NAMES.EXCERPT] = truncateCellText(payload.excerpt, 20_000);
  }

  // 更新记录时，若本次未填写备注则不覆盖已有备注
  if (payload.note && payload.note.trim().length > 0) {
    fields[FEISHU_FIELD_NAMES.NOTE] = payload.note.trim();
  }

  if (payload.aiSummary && payload.aiSummary.trim().length > 0) {
    fields[FEISHU_FIELD_NAMES.AI_SUMMARY] = payload.aiSummary.trim();
  }

  if (payload.author && payload.author.trim().length > 0) {
    fields[FEISHU_FIELD_NAMES.AUTHOR] = payload.author.trim();
  }

  // 合并新旧标签（去重并集），避免更新记录时丢失历史标签
  const oldTags = extractStringArray(existingFields?.[FEISHU_FIELD_NAMES.TAGS]);
  const mergedTags = Array.from(new Set([...oldTags, ...(payload.tags ?? [])])).filter(Boolean);
  if (mergedTags.length > 0) {
    fields[FEISHU_FIELD_NAMES.TAGS] = mergedTags;
  }

  const mediaText = formatMediaUrls(payload.mediaUrls);
  if (mediaText) {
    fields[FEISHU_FIELD_NAMES.MEDIA_URLS] = mediaText;
  }

  if (typeof payload.publishedAt === 'number' && payload.publishedAt > 0) {
    fields[FEISHU_FIELD_NAMES.PUBLISHED_AT] = payload.publishedAt;
  }

  return fields;
}

/** 格式化图片/视频原始 URL 为多行文本 */
export function formatMediaUrls(mediaUrls?: MediaItem[]): string {
  if (!mediaUrls || mediaUrls.length === 0) return '';
  return mediaUrls
    .map((item) => `[${item.type === 'video' ? 'VIDEO' : 'IMG'}] ${item.url}`)
    .join('\n');
}

/** 超长单元格文本安全截断 */
function truncateCellText(text: string, maxLen = MAX_CELL_TEXT_LENGTH): string {
  if (!text) return '';
  if (text.length <= maxLen) return text;
  const suffix = '\n\n[正文超长已截断，完整内容请查看原文链接]';
  return text.slice(0, maxLen - suffix.length) + suffix;
}

/** 安全提取已有飞书多选字段的字符串数组 */
function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

/** 将飞书原始错误码映射为友好的中文业务异常 */
function mapFeishuError(code: number, msg: string): FeishuApiError {
  if (PERMISSION_DENIED_CODES.has(code)) {
    return new FeishuApiError(
      'FEISHU_PERMISSION_DENIED',
      `无权访问目标多维表格 [${code}]：${msg}。请确认已在表格右上角「更多 -> 添加文档应用」授权并已发布应用版本。`,
      code
    );
  }
  if (SCHEMA_MISMATCH_CODES.has(code)) {
    return new FeishuApiError(
      'FEISHU_SCHEMA_MISMATCH',
      `飞书多维表格字段不匹配 [${code}]：${msg}。请在插件设置页点击「一键补齐缺失字段」或运行 pnpm feishu:init。`,
      code
    );
  }
  if (code === RATE_LIMIT_CODE) {
    return new FeishuApiError(
      'FEISHU_RATE_LIMITED',
      `飞书多维表格触发写入限流 [${code}]，请稍后重试。`,
      code
    );
  }
  if (TOKEN_INVALID_CODES.has(code)) {
    return new FeishuApiError(
      'FEISHU_AUTH_FAILED',
      `飞书 Token 无效 [${code}]：${msg}`,
      code
    );
  }
  return new FeishuApiError('INTERNAL_ERROR', `飞书接口返回错误 [${code}]：${msg}`, code);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
