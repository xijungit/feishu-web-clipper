// 油猴脚本持久化存储层：基于 GM_getValue / GM_setValue 存储飞书配置、Token、分类与浮球偏好
import {
  DEFAULT_CATEGORY_OPTIONS,
  DEFAULT_TAG_OPTIONS,
  ExtensionSettingsSchema,
  type CachedToken,
  type ExtensionSettings,
  type TokenStore,
} from '@clipper/shared';

const SETTINGS_KEY = 'feishu_clipper_us_settings_v1';
const TOKEN_PREFIX = 'feishu_clipper_us_token_v1:';
const METADATA_CACHE_KEY = 'feishu_clipper_us_metadata_v1';
const CUSTOM_CATEGORIES_KEY = 'feishu_clipper_us_custom_categories_v1';
const LAST_CATEGORY_KEY = 'feishu_clipper_us_last_category_v1';
const UI_PREFS_KEY = 'feishu_clipper_us_ui_prefs_v1';

const METADATA_CACHE_TTL_MS = 10 * 60 * 1000;

export interface UserscriptUiPrefs {
  /** 是否在网页显示贴边吸附小浮球 */
  enableFloatingBall: boolean;
  /** 底部抽屉中点击分类胶囊是否立即保存（快捷模式） */
  quickSaveOnCategoryTap: boolean;
  /** 浮球吸附屏幕边缘侧 */
  ballEdge: 'left' | 'right';
  /** 浮球纵向位置比例（0.1 ~ 0.85） */
  ballTopRatio: number;
  /** 隐藏浮球的站点域名黑名单（小写 hostname） */
  hiddenHosts: string[];
}

export const DEFAULT_UI_PREFS: UserscriptUiPrefs = {
  enableFloatingBall: true,
  quickSaveOnCategoryTap: false,
  ballEdge: 'right',
  ballTopRatio: 0.68,
  hiddenHosts: [],
};

export interface MetadataCacheEntry {
  tags: string[];
  categories: string[];
  cachedAt: number;
  scopeKey: string;
}

export interface StorageBackend {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

const memoryFallback = new Map<string, unknown>();

/**
 * 默认存储后端：优先使用 Tampermonkey 的 GM_getValue/GM_setValue（跨所有网站共享配置），
 * 在单测或无油猴环境下自动降级到内存 Map
 */
export function createDefaultStorageBackend(): StorageBackend {
  return {
    get<T>(key: string, fallback: T): T {
      if (typeof GM_getValue === 'function') {
        const val = GM_getValue<T>(key, fallback);
        return val === undefined ? fallback : val;
      }
      return memoryFallback.has(key) ? (memoryFallback.get(key) as T) : fallback;
    },
    set(key: string, value: unknown): void {
      if (typeof GM_setValue === 'function') {
        GM_setValue(key, value);
        return;
      }
      memoryFallback.set(key, value);
    },
    remove(key: string): void {
      if (typeof GM_deleteValue === 'function') {
        GM_deleteValue(key);
        return;
      }
      memoryFallback.delete(key);
    },
  };
}

let activeBackend: StorageBackend = createDefaultStorageBackend();

/** 允许测试注入隔离存储后端 */
export function setStorageBackendForTest(backend: StorageBackend): void {
  activeBackend = backend;
}

export function mergeUniqueStrings(...lists: Array<readonly string[] | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const raw of list) {
      const clean = raw.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

export function loadSettings(): ExtensionSettings | null {
  const raw = activeBackend.get<unknown>(SETTINGS_KEY, null);
  if (!raw) return null;
  const parsed = ExtensionSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function loadRawSettings(): Partial<ExtensionSettings> | null {
  const raw = activeBackend.get<unknown>(SETTINGS_KEY, null);
  if (!raw || typeof raw !== 'object') return null;
  return raw as Partial<ExtensionSettings>;
}

export function saveSettings(input: unknown): ExtensionSettings {
  const parsed = ExtensionSettingsSchema.parse(input);
  activeBackend.set(SETTINGS_KEY, parsed);
  clearMetadataCache();
  return parsed;
}

/** 配置文件上传体积上限（1 MB），防止误选图片/视频造成页面卡顿 */
export const MAX_SETTINGS_FILE_BYTES = 1024 * 1024;

/**
 * 主文件选择器 MIME / 扩展名配置（纯非媒体文档类型）
 * 严禁包含通配符（星号/星号）或 image/video/audio，避免 Android Edge 误拉起相机与图库选择器
 */
export const SETTINGS_FILE_ACCEPT_PRIMARY =
  '.json,.txt,application/json,text/plain,text/json';

/**
 * 兼容模式文件选择器配置（覆盖微信/飞书将 .json 标记为 application/octet-stream 的国产机型）
 * 同样不包含任何媒体类型，确保直达系统文件管理器而非相册
 */
export const SETTINGS_FILE_ACCEPT_COMPAT =
  'application/octet-stream,application/json,text/plain,.json,.txt';

/**
 * 兼容桌面端插件「导出配置 JSON / 下载 JSON 文件」格式，一键同步全部飞书凭证、偏好与 AI 配置
 */
export function importSettingsJson(jsonText: string): ExtensionSettings {
  // 剔除 Windows / 微信 / 飞书传输文件可能附带的 UTF-8 BOM 与首尾空白
  const normalized = jsonText.replace(/^\uFEFF/, '').trim();
  if (!normalized) {
    throw new Error('请先上传 JSON 配置文件或粘贴配置文本');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(normalized);
  } catch {
    throw new Error('JSON 格式无效，请确认上传或复制的是完整的 feishu-clipper-settings.json 配置内容');
  }
  const parsed = ExtensionSettingsSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `配置校验失败（${first?.path.join('.') || 'root'}）：${first?.message || '字段不完整'}`
    );
  }
  return saveSettings(parsed.data);
}

export interface SettingsUploadFileLike {
  name?: string;
  size: number;
  text?: () => Promise<string>;
}

/**
 * 读取浏览器选中的文本文件（优先使用 File.text()，兼容旧环境回退 FileReader）
 */
async function readUploadFileText(file: SettingsUploadFileLike): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  if (typeof FileReader !== 'undefined' && file instanceof Blob) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('读取本地文件失败，请重试或改用文本粘贴导入'));
      reader.readAsText(file, 'utf-8');
    });
  }
  throw new Error('当前浏览器不支持读取本地文件，请改用下方文本粘贴导入');
}

/**
 * 从用户上传的 JSON 配置文件读取、校验并写入油猴存储
 */
export async function importSettingsFromFile(
  file: SettingsUploadFileLike
): Promise<ExtensionSettings> {
  if (!file) {
    throw new Error('未选择任何配置文件');
  }
  if (file.size <= 0) {
    throw new Error('所选配置文件为空，请确认桌面端已正确导出 JSON 文件');
  }
  if (file.size > MAX_SETTINGS_FILE_BYTES) {
    throw new Error('所选文件超过 1 MB，请确认选择的是 feishu-clipper-settings.json 配置文件');
  }

  const text = await readUploadFileText(file);
  return importSettingsJson(text);
}

export function exportSettingsJson(settings: ExtensionSettings): string {
  return JSON.stringify(settings, null, 2);
}

/**
 * 基于油猴存储的飞书 tenant_access_token 缓存实现（跨网站共享有效 Token）
 */
export class GmTokenStore implements TokenStore {
  private readonly key: string;

  constructor(appId: string, baseUrl = 'https://open.feishu.cn') {
    const cleanBase = baseUrl.replace(/\/+$/, '').toLowerCase();
    this.key = `${TOKEN_PREFIX}${cleanBase}:${appId.trim()}`;
  }

  async get(): Promise<CachedToken | null> {
    const entry = activeBackend.get<CachedToken | null>(this.key, null);
    if (!entry || typeof entry.token !== 'string' || typeof entry.expiresAt !== 'number') {
      return null;
    }
    return entry;
  }

  async set(token: CachedToken): Promise<void> {
    activeBackend.set(this.key, token);
  }

  async clear(): Promise<void> {
    activeBackend.remove(this.key);
  }
}

export function loadCustomCategories(): string[] {
  const list = activeBackend.get<unknown>(CUSTOM_CATEGORIES_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

export function addCustomCategory(name: string): string[] {
  const clean = name.trim().slice(0, 40);
  const current = loadCustomCategories();
  if (!clean) return current;
  const next = mergeUniqueStrings(current, [clean]);
  activeBackend.set(CUSTOM_CATEGORIES_KEY, next);
  clearMetadataCache();
  return next;
}

export function removeCustomCategory(name: string): string[] {
  const next = loadCustomCategories().filter((item) => item !== name);
  activeBackend.set(CUSTOM_CATEGORIES_KEY, next);
  clearMetadataCache();
  return next;
}

export function loadCachedMetadata(
  scopeKey: string
): { tags: string[]; categories: string[] } | null {
  const entry = activeBackend.get<MetadataCacheEntry | null>(METADATA_CACHE_KEY, null);
  if (!entry || entry.scopeKey !== scopeKey || !Array.isArray(entry.tags)) {
    return null;
  }
  if (Date.now() - entry.cachedAt > METADATA_CACHE_TTL_MS) {
    return null;
  }
  const custom = loadCustomCategories();
  return {
    tags: entry.tags,
    categories: mergeUniqueStrings(entry.categories, custom, DEFAULT_CATEGORY_OPTIONS),
  };
}

export function saveCachedMetadata(
  scopeKey: string,
  meta: { tags: string[]; categories: string[] }
): void {
  const custom = loadCustomCategories();
  const entry: MetadataCacheEntry = {
    tags: meta.tags.length > 0 ? meta.tags : [...DEFAULT_TAG_OPTIONS],
    categories: mergeUniqueStrings(meta.categories, custom, DEFAULT_CATEGORY_OPTIONS),
    cachedAt: Date.now(),
    scopeKey,
  };
  activeBackend.set(METADATA_CACHE_KEY, entry);
}

export function clearMetadataCache(): void {
  activeBackend.remove(METADATA_CACHE_KEY);
}

export function loadLocalCategoriesSnapshot(): string[] {
  const entry = activeBackend.get<MetadataCacheEntry | null>(METADATA_CACHE_KEY, null);
  const cached = Array.isArray(entry?.categories) ? entry.categories : [];
  return mergeUniqueStrings(cached, loadCustomCategories(), DEFAULT_CATEGORY_OPTIONS);
}

export function loadLastSelectedCategory(): string {
  const val = activeBackend.get<unknown>(LAST_CATEGORY_KEY, '');
  return typeof val === 'string' ? val : '';
}

export function saveLastSelectedCategory(category: string): void {
  activeBackend.set(LAST_CATEGORY_KEY, category.trim());
}

/**
 * 读取/保存手机端浮球交互偏好与站点隐藏黑名单
 */
export function loadUiPrefs(): UserscriptUiPrefs {
  const raw = activeBackend.get<Partial<UserscriptUiPrefs> | null>(UI_PREFS_KEY, null);
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_UI_PREFS, hiddenHosts: [] };
  }
  const ratio =
    typeof raw.ballTopRatio === 'number' && Number.isFinite(raw.ballTopRatio)
      ? Math.min(0.85, Math.max(0.1, raw.ballTopRatio))
      : DEFAULT_UI_PREFS.ballTopRatio;
  const hiddenHosts = Array.isArray(raw.hiddenHosts)
    ? mergeUniqueStrings(
        raw.hiddenHosts
          .filter((h): h is string => typeof h === 'string')
          .map((h) => h.trim().toLowerCase())
      )
    : [];

  return {
    enableFloatingBall:
      typeof raw.enableFloatingBall === 'boolean'
        ? raw.enableFloatingBall
        : DEFAULT_UI_PREFS.enableFloatingBall,
    quickSaveOnCategoryTap:
      typeof raw.quickSaveOnCategoryTap === 'boolean'
        ? raw.quickSaveOnCategoryTap
        : DEFAULT_UI_PREFS.quickSaveOnCategoryTap,
    ballEdge: raw.ballEdge === 'left' ? 'left' : 'right',
    ballTopRatio: ratio,
    hiddenHosts,
  };
}

export function saveUiPrefs(patch: Partial<UserscriptUiPrefs>): UserscriptUiPrefs {
  const current = loadUiPrefs();
  const next: UserscriptUiPrefs = {
    ...current,
    ...patch,
    ballTopRatio:
      typeof patch.ballTopRatio === 'number' && Number.isFinite(patch.ballTopRatio)
        ? Math.min(0.85, Math.max(0.1, patch.ballTopRatio))
        : current.ballTopRatio,
    hiddenHosts: patch.hiddenHosts
      ? mergeUniqueStrings(patch.hiddenHosts.map((h) => h.trim().toLowerCase()))
      : current.hiddenHosts,
  };
  activeBackend.set(UI_PREFS_KEY, next);
  return next;
}

export function isHostHidden(hostname: string, prefs?: UserscriptUiPrefs): boolean {
  const clean = hostname.trim().toLowerCase();
  if (!clean) return false;
  const active = prefs ?? loadUiPrefs();
  return active.hiddenHosts.includes(clean);
}

export function toggleHostHidden(hostname: string): { hidden: boolean; prefs: UserscriptUiPrefs } {
  const clean = hostname.trim().toLowerCase();
  const current = loadUiPrefs();
  if (!clean) return { hidden: false, prefs: current };
  const exists = current.hiddenHosts.includes(clean);
  const nextHosts = exists
    ? current.hiddenHosts.filter((h) => h !== clean)
    : [...current.hiddenHosts, clean];
  const prefs = saveUiPrefs({ hiddenHosts: nextHosts });
  return { hidden: !exists, prefs };
}
