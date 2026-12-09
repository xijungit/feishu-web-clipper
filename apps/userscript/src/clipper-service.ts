// 油猴版核心业务调度层：复用共享飞书 SDK、X 三级降级解析、页面提取器与可选 AI 增强
import {
  DEFAULT_CATEGORY_OPTIONS,
  DEFAULT_TAG_OPTIONS,
  FeishuApiError,
  FeishuBitableClient,
  FeishuConfigSchema,
  parseXStatusUrl,
  resolveShareInput,
  resolveXPost,
  type ClipInput,
  type EnsureFieldsReport,
  type ExtensionSettings,
  type FeishuConfigInput,
  type FeishuHealthResult,
  type SaveClipResult,
} from '@clipper/shared';
import { defaultExtractorRegistry } from '../../extension/src/extractors/registry.js';
import { enrichContentWithAi, type EnrichResult } from '../../extension/src/lib/ai-enricher.js';
import { gmFetch } from './gm-fetch.js';
import {
  GmTokenStore,
  clearMetadataCache,
  loadCachedMetadata,
  loadCustomCategories,
  loadSettings,
  mergeUniqueStrings,
  saveCachedMetadata,
  saveLastSelectedCategory,
} from './gm-storage.js';

const extractorRegistry = defaultExtractorRegistry;

export interface MetadataOptions {
  tags: string[];
  categories: string[];
  fromCache: boolean;
}

/**
 * 从粘贴的飞书多维表格网址自动拆解 appToken 与 tableId（与桌面设置页一致）
 */
export function parseFeishuBitableUrl(
  rawUrl: string
): { appToken?: string; tableId?: string; baseUrl?: string } | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const match = parsed.pathname.match(/\/(?:base|wiki)\/([A-Za-z0-9_-]+)/i);
    const appToken = match?.[1];
    const tableId = parsed.searchParams.get('table') || undefined;
    const isLark = parsed.hostname.toLowerCase().includes('larksuite.com');
    if (!appToken && !tableId) return null;
    return {
      appToken,
      tableId,
      baseUrl: isLark ? 'https://open.larksuite.com' : 'https://open.feishu.cn',
    };
  } catch {
    return null;
  }
}

function createClient(config: ExtensionSettings['feishu']): FeishuBitableClient {
  const tokenStore = new GmTokenStore(config.appId, config.baseUrl);
  return new FeishuBitableClient(config, {
    tokenStore,
    fetchImpl: gmFetch,
  });
}

/**
 * 提取当前网页内容（优先检测划词选区；X 推文正文缺失或视频占位于后台自动通过公开接口补全）
 */
export async function extractCurrentPage(preferSelection = true): Promise<ClipInput> {
  const clip = await extractorRegistry.extract({
    document,
    url: window.location.href,
    preferSelection,
  });

  const settings = loadSettings();
  const enableFallback = settings ? settings.preferences.enableXApiFallback : true;
  if (enableFallback) {
    return enrichXPostIfNeeded(clip);
  }
  return clip;
}

/**
 * 通过 GM_xmlhttpRequest 免跨域解析并还原抖音/小红书分享口令或短链
 */
export async function resolveShareTextViaGm(rawText: string): Promise<ClipInput> {
  const resolved = await resolveShareInput(rawText, { fetchImpl: gmFetch });
  return resolved.clip;
}

/**
 * X.com 推文正文为空或仅含视频占位时，通过 GM_xmlhttpRequest 调用公开三级降级接口补全
 */
export async function enrichXPostIfNeeded(clip: ClipInput): Promise<ClipInput> {
  if (clip.clipType === '划词剪藏') return clip;
  if (!parseXStatusUrl(clip.url)) return clip;

  const contentEmpty = !clip.content?.trim();
  const hasPlaceholderVideo = Boolean(
    clip.mediaUrls?.some((m) => m.type === 'video' && !/\.mp4(\?|$)/i.test(m.url))
  );
  if (!contentEmpty && !hasPlaceholderVideo) {
    return clip;
  }

  try {
    const resolvedResult = await resolveXPost(clip.url, { fetchImpl: gmFetch });
    const resolved = resolvedResult?.payload;
    if (!resolved) return clip;

    if (contentEmpty) {
      return {
        ...resolved,
        ...clip,
        title: clip.title && clip.title !== clip.url ? clip.title : resolved.title,
        content: resolved.content || clip.content || '',
        author: clip.author || resolved.author,
        mediaUrls:
          clip.mediaUrls && clip.mediaUrls.length > 0 && !hasPlaceholderVideo
            ? clip.mediaUrls
            : resolved.mediaUrls,
        publishedAt: clip.publishedAt ?? resolved.publishedAt,
      };
    }

    if (hasPlaceholderVideo && resolved.mediaUrls?.length) {
      const mergedMedia = [...(clip.mediaUrls || [])];
      const existingUrls = new Set(mergedMedia.map((m) => m.url));
      for (const item of resolved.mediaUrls) {
        if (item.type === 'video' && !existingUrls.has(item.url)) {
          mergedMedia.unshift(item);
          existingUrls.add(item.url);
        }
      }
      return { ...clip, mediaUrls: mergedMedia.slice(0, 30) };
    }
  } catch (err) {
    console.warn('[FeishuClipper][Userscript] X 公开接口补全失败，保留 DOM 提取结果:', err);
  }
  return clip;
}

/**
 * 读取飞书表格的「标签」与「内容分类」选项（含 10 分钟缓存 + 本地自定义分类）
 */
export async function getMetadataOptions(forceRefresh = false): Promise<MetadataOptions> {
  const customCategories = loadCustomCategories();
  const fallbackCategories = mergeUniqueStrings(DEFAULT_CATEGORY_OPTIONS, customCategories);
  const settings = loadSettings();

  if (!settings) {
    return {
      tags: [...DEFAULT_TAG_OPTIONS],
      categories: fallbackCategories,
      fromCache: true,
    };
  }

  const scopeKey = `${settings.feishu.appToken}:${settings.feishu.tableId}`;
  if (!forceRefresh) {
    const cached = loadCachedMetadata(scopeKey);
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  try {
    const client = createClient(settings.feishu);
    const remote = await client.listMetadataOptions();
    const finalTags = remote.tags.length > 0 ? remote.tags : [...DEFAULT_TAG_OPTIONS];
    const finalCategories = mergeUniqueStrings(
      remote.categories,
      customCategories,
      DEFAULT_CATEGORY_OPTIONS
    );
    saveCachedMetadata(scopeKey, { tags: finalTags, categories: finalCategories });
    return { tags: finalTags, categories: finalCategories, fromCache: false };
  } catch (err) {
    console.warn('[FeishuClipper][Userscript] 拉取飞书标签/分类失败，使用本地回退:', err);
    return {
      tags: [...DEFAULT_TAG_OPTIONS],
      categories: fallbackCategories,
      fromCache: true,
    };
  }
}

/**
 * 调用可选 AI 提炼简要核心标题、摘要与推荐分类
 */
export async function refineWithAi(title: string, content: string): Promise<EnrichResult> {
  const settings = loadSettings();
  if (!settings?.ai.enabled || !settings.ai.baseUrl || !settings.ai.apiKey) {
    throw new Error('尚未在设置中开启并填写 AI 接口地址与 API Key');
  }

  const meta = await getMetadataOptions(false);
  const enriched = await enrichContentWithAi(
    {
      title,
      content,
      existingTags: meta.tags,
      existingCategories: meta.categories,
    },
    settings.ai,
    gmFetch
  );

  if (
    !enriched.refinedTitle &&
    !enriched.aiSummary &&
    !enriched.suggestedCategory &&
    !enriched.suggestedTags?.length
  ) {
    throw new Error('AI 未返回有效结果，请检查 API Key、模型名或油猴跨域权限');
  }
  return enriched;
}

/**
 * 执行完整入库流程：校验配置 -> X 补全 -> 可选 AI 增强 -> 写入飞书 -> 更新分类记忆
 */
export async function saveClipToFeishu(
  rawClip: ClipInput,
  options: { silent?: boolean } = {}
): Promise<SaveClipResult & { finalCategory?: string; finalTitle: string }> {
  const settings = loadSettings();
  if (!settings) {
    throw new Error('尚未配置飞书连接参数，请先点击右上角「设置」导入桌面端配置 JSON 或手填参数');
  }

  let clip = settings.preferences.enableXApiFallback
    ? await enrichXPostIfNeeded(rawClip)
    : { ...rawClip };

  const baseTags =
    clip.tags && clip.tags.length > 0 ? [...clip.tags] : [...settings.preferences.defaultTags];

  let selectedCategory = clip.category?.trim() || '';
  if (!selectedCategory && options.silent && settings.preferences.defaultCategory) {
    selectedCategory = settings.preferences.defaultCategory.trim();
  }

  if (settings.ai.enabled) {
    const textForAi = (clip.content || clip.excerpt || '').trim();
    const shouldCallAi =
      textForAi.length >= 20 && (!clip.aiSummary?.trim() || settings.ai.autoRefineTitle);
    if (shouldCallAi) {
      const meta = await getMetadataOptions(false);
      const enriched = await enrichContentWithAi(
        {
          title: clip.title,
          content: textForAi,
          existingTags: meta.tags,
          existingCategories: meta.categories,
        },
        settings.ai,
        gmFetch
      );
      if (enriched.aiSummary && !clip.aiSummary?.trim()) {
        clip = { ...clip, aiSummary: enriched.aiSummary };
      }
      if (settings.ai.autoRefineTitle && enriched.refinedTitle && clip.clipType !== '划词剪藏') {
        clip = { ...clip, title: enriched.refinedTitle };
      }
      if (!selectedCategory && enriched.suggestedCategory) {
        selectedCategory = enriched.suggestedCategory;
      }
      if (enriched.suggestedTags?.length) {
        for (const tag of enriched.suggestedTags) {
          if (!baseTags.includes(tag)) baseTags.push(tag);
        }
      }
    }
  }

  const client = createClient(settings.feishu);
  const result = await client.saveClip({
    ...clip,
    category: selectedCategory || undefined,
    tags: baseTags.length > 0 ? baseTags.slice(0, 20) : undefined,
  });

  if (selectedCategory) {
    clearMetadataCache();
    if (settings.preferences.rememberLastCategory) {
      saveLastSelectedCategory(selectedCategory);
    }
  }

  return {
    ...result,
    finalCategory: selectedCategory || undefined,
    finalTitle: clip.title,
  };
}

/**
 * 测试飞书连接与 15 字段完整性
 */
export async function testFeishuConnection(input: FeishuConfigInput): Promise<FeishuHealthResult> {
  const parsed = FeishuConfigSchema.parse(input);
  const tokenStore = new GmTokenStore(parsed.appId, parsed.baseUrl);
  await tokenStore.clear();
  const client = new FeishuBitableClient(parsed, { tokenStore, fetchImpl: gmFetch });
  return client.checkHealth();
}

/**
 * 一键幂等补齐缺失字段（如补建「内容分类」及 5 个默认选项）
 */
export async function syncFeishuFields(input: FeishuConfigInput): Promise<EnsureFieldsReport> {
  const parsed = FeishuConfigSchema.parse(input);
  const tokenStore = new GmTokenStore(parsed.appId, parsed.baseUrl);
  const client = new FeishuBitableClient(parsed, { tokenStore, fetchImpl: gmFetch });
  const report = await client.ensureRequiredFields();
  clearMetadataCache();
  return report;
}

export function formatErrorMessage(err: unknown): string {
  if (err instanceof FeishuApiError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return '操作失败，请检查网络连接与飞书配置';
}
