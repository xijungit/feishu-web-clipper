// 浏览器本地持久化存储：插件配置、飞书 Token 缓存、标签/分类缓存与最近选中分类记忆
import {
  DEFAULT_CATEGORY_OPTIONS,
  DEFAULT_TAG_OPTIONS,
  ExtensionSettingsSchema,
  type CachedToken,
  type ExtensionSettings,
  type TokenStore,
} from '@clipper/shared';

export const SETTINGS_STORAGE_KEY = 'feishu_clipper_settings_v1';
const TOKEN_STORAGE_PREFIX = 'feishu_clipper_token_v1:';
export const METADATA_CACHE_KEY = 'feishu_clipper_metadata_cache_v2';
const LAST_CATEGORY_KEY = 'feishu_clipper_last_category_v1';
export const CUSTOM_CATEGORIES_KEY = 'feishu_clipper_custom_categories_v1';

/** 标签与分类缓存有效期：10 分钟 */
const METADATA_CACHE_TTL_MS = 10 * 60 * 1000;

export interface MetadataCacheEntry {
  tags: string[];
  categories: string[];
  cachedAt: number;
  scopeKey: string;
}

/** 尚未配置飞书凭证时的默认偏好设置 */
export const DEFAULT_PREFERENCES: ExtensionSettings['preferences'] = {
  defaultTags: ['待阅读'],
  defaultCategory: '',
  rememberLastCategory: true,
  enableFloatingButton: true,
  hideFloatingOnTouch: true,
  enableXApiFallback: true,
  enableDesktopNotification: true,
};

export const DEFAULT_AI_CONFIG: ExtensionSettings['ai'] = {
  enabled: false,
  model: 'deepseek-chat',
  autoRefineTitle: false,
};

/**
 * 合并并去重列表（保持顺序，剔除空字符串）
 */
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

/**
 * 读取已保存且通过校验的完整配置；未配置或格式损坏时返回 null
 */
export async function loadSettings(): Promise<ExtensionSettings | null> {
  const raw = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
  const candidate = raw[SETTINGS_STORAGE_KEY];
  if (!candidate) return null;

  const parsed = ExtensionSettingsSchema.safeParse(candidate);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}

/**
 * 读取原始配置（允许飞书凭证尚未填写完整，供设置页回显）
 */
export async function loadRawSettings(): Promise<Partial<ExtensionSettings> | null> {
  const raw = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
  const candidate = raw[SETTINGS_STORAGE_KEY];
  if (!candidate || typeof candidate !== 'object') return null;
  return candidate as Partial<ExtensionSettings>;
}

/**
 * 校验并保存完整插件配置至 chrome.storage.local
 */
export async function saveSettings(input: unknown): Promise<ExtensionSettings> {
  const parsed = ExtensionSettingsSchema.parse(input);
  await browser.storage.local.set({ [SETTINGS_STORAGE_KEY]: parsed });
  // 配置更新后主动清理元数据缓存，避免切换表格后沿用旧表选项
  await clearMetadataCache();
  return parsed;
}

/**
 * 导出格式化配置 JSON 字符串（供跨设备复制/导入同步）
 */
export function exportSettingsJson(settings: ExtensionSettings): string {
  return JSON.stringify(settings, null, 2);
}

/**
 * 校验并导入配置 JSON 字符串
 */
export async function importSettingsJson(jsonText: string): Promise<ExtensionSettings> {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 格式无效，请确认完整复制了导出的配置内容');
  }
  const parsed = ExtensionSettingsSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new Error(
      `配置校验失败（${firstIssue?.path.join('.') || 'root'}）：${firstIssue?.message || '字段不完整'}`
    );
  }
  return saveSettings(parsed.data);
}

/**
 * 基于 chrome.storage.local 的飞书 tenant_access_token 存储实现
 * 按 baseUrl + appId 隔离 Key，避免切换应用时误用旧 Token
 */
export class ChromeTokenStore implements TokenStore {
  private readonly storageKey: string;

  constructor(appId: string, baseUrl = 'https://open.feishu.cn') {
    const cleanBase = baseUrl.replace(/\/+$/, '').toLowerCase();
    this.storageKey = `${TOKEN_STORAGE_PREFIX}${cleanBase}:${appId.trim()}`;
  }

  async get(): Promise<CachedToken | null> {
    const data = await browser.storage.local.get(this.storageKey);
    const entry = data[this.storageKey] as CachedToken | undefined;
    if (!entry || typeof entry.token !== 'string' || typeof entry.expiresAt !== 'number') {
      return null;
    }
    return entry;
  }

  async set(token: CachedToken): Promise<void> {
    await browser.storage.local.set({ [this.storageKey]: token });
  }

  async clear(): Promise<void> {
    await browser.storage.local.remove(this.storageKey);
  }
}

/**
 * 读取本地缓存的标签与内容分类列表（默认 10 分钟有效）
 */
export async function loadCachedMetadata(
  scopeKey: string
): Promise<{ tags: string[]; categories: string[] } | null> {
  const data = await browser.storage.local.get(METADATA_CACHE_KEY);
  const entry = data[METADATA_CACHE_KEY] as MetadataCacheEntry | undefined;
  if (!entry || entry.scopeKey !== scopeKey || !Array.isArray(entry.tags)) {
    return null;
  }
  if (Date.now() - entry.cachedAt > METADATA_CACHE_TTL_MS) {
    return null;
  }
  const customCategories = await loadCustomCategories();
  return {
    tags: entry.tags,
    categories: mergeUniqueStrings(entry.categories, customCategories, DEFAULT_CATEGORY_OPTIONS),
  };
}

/**
 * 写入标签与内容分类本地缓存
 */
export async function saveCachedMetadata(
  scopeKey: string,
  meta: { tags: string[]; categories: string[] }
): Promise<void> {
  const customCategories = await loadCustomCategories();
  const entry: MetadataCacheEntry = {
    tags: meta.tags.length > 0 ? meta.tags : [...DEFAULT_TAG_OPTIONS],
    categories: mergeUniqueStrings(meta.categories, customCategories, DEFAULT_CATEGORY_OPTIONS),
    cachedAt: Date.now(),
    scopeKey,
  };
  await browser.storage.local.set({ [METADATA_CACHE_KEY]: entry });
}

/**
 * 清空元数据缓存
 */
export async function clearMetadataCache(): Promise<void> {
  await browser.storage.local.remove(METADATA_CACHE_KEY);
}

/**
 * 读取用户本地新建的自定义分类（与飞书远端选项并集展示）
 */
export async function loadCustomCategories(): Promise<string[]> {
  const data = await browser.storage.local.get(CUSTOM_CATEGORIES_KEY);
  const list = data[CUSTOM_CATEGORIES_KEY];
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

/**
 * 新增一个本地自定义分类（下次保存选中该分类时飞书单选列会自动建选项）
 */
export async function addCustomCategory(name: string): Promise<string[]> {
  const clean = name.trim().slice(0, 40);
  const current = await loadCustomCategories();
  if (!clean) return current;
  const next = mergeUniqueStrings(current, [clean]);
  await browser.storage.local.set({ [CUSTOM_CATEGORIES_KEY]: next });
  await clearMetadataCache();
  return next;
}

/**
 * 读取与保存上次在 Popup 中手动选中的「内容分类」
 */
export async function loadLastSelectedCategory(): Promise<string> {
  const data = await browser.storage.local.get(LAST_CATEGORY_KEY);
  const val = data[LAST_CATEGORY_KEY];
  return typeof val === 'string' ? val : '';
}

export async function saveLastSelectedCategory(category: string): Promise<void> {
  await browser.storage.local.set({ [LAST_CATEGORY_KEY]: category.trim() });
}

/**
 * 零网络延迟读取当前可用的内容分类快照（用于构建右键二级菜单）
 * 合并顺序：本地缓存的飞书远端分类（忽略 TTL 过期） + 本地自定义分类 + 预置 5 类
 */
export async function loadLocalCategoriesSnapshot(): Promise<string[]> {
  const data = await browser.storage.local.get([METADATA_CACHE_KEY, CUSTOM_CATEGORIES_KEY]);
  const entry = data[METADATA_CACHE_KEY] as MetadataCacheEntry | undefined;
  const cachedCategories = Array.isArray(entry?.categories) ? entry.categories : [];
  const customRaw = data[CUSTOM_CATEGORIES_KEY];
  const customCategories = Array.isArray(customRaw)
    ? customRaw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  return mergeUniqueStrings(cachedCategories, customCategories, DEFAULT_CATEGORY_OPTIONS);
}
