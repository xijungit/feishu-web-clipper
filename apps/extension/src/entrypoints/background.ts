// Background Service Worker：所有对外网络请求（飞书 API、X 公开解析补全、可选 AI）与三重联动提醒的统一执行中心
import {
  DEFAULT_CATEGORY_OPTIONS,
  DEFAULT_TAG_OPTIONS,
  FeishuApiError,
  FeishuBitableClient,
  FeishuConfigSchema,
  detectPlatform,
  extractConciseTitle,
  normalizeUrl,
  parseXStatusUrl,
  resolveShareInput,
  resolveXPost,
  type ActionResponse,
  type ClipInput,
  type EnsureFieldsReport,
  type ErrorCode,
  type ExtensionSettings,
  type FeishuConfigInput,
  type FeishuHealthResult,
  type SaveClipResult,
} from '@clipper/shared';
import { enrichContentWithAi, type EnrichResult } from '../lib/ai-enricher.js';
import { buildContextMenuSpecs, parseContextMenuAction } from '../lib/context-menu.js';
import type {
  MetadataOptionsResult,
  RuntimeMessage,
  ShowToastMessage,
  TagsResult,
} from '../lib/messages.js';
import {
  CUSTOM_CATEGORIES_KEY,
  ChromeTokenStore,
  METADATA_CACHE_KEY,
  clearMetadataCache,
  loadCachedMetadata,
  loadCustomCategories,
  loadLocalCategoriesSnapshot,
  loadSettings,
  mergeUniqueStrings,
  saveCachedMetadata,
  saveLastSelectedCategory,
} from '../lib/storage.js';

/** 记录系统桌面通知 ID -> 对应飞书记录 URL，支持点击通知直接打开飞书 */
const notificationLinkMap = new Map<string, string>();

/** 串行化右键菜单重建任务，避免并发 removeAll + create 产生重复 ID 冲突 */
let menuRebuildQueue: Promise<void> = Promise.resolve();

function toErrorResponse<T>(error: unknown): ActionResponse<T> {
  if (error instanceof FeishuApiError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        rawCode: error.rawCode,
      },
    };
  }
  const message = error instanceof Error ? error.message : '未知错误，请检查网络或配置后重试';
  const code: ErrorCode =
    message.includes('fetch') || message.includes('网络') ? 'NETWORK_ERROR' : 'INTERNAL_ERROR';
  return {
    ok: false,
    error: { code, message },
  };
}

/**
 * 短暂展示浏览器工具栏图标 Badge 状态（✓ 成功 / ! 失败）
 */
async function flashBadge(ok: boolean, tabId?: number): Promise<void> {
  try {
    const actionApi =
      browser.action ??
      (browser as unknown as { browserAction?: typeof browser.action }).browserAction;
    if (!actionApi) return;

    await actionApi.setBadgeText({ text: ok ? '✓' : '!', tabId });
    await actionApi.setBadgeBackgroundColor({
      color: ok ? '#16a34a' : '#dc2626',
      tabId,
    });
    setTimeout(() => {
      void actionApi.setBadgeText({ text: '', tabId }).catch(() => {});
    }, 3200);
  } catch {
    // 部分手机浏览器不支持 Badge API，静默忽略
  }
}

/**
 * 向指定标签页发送非阻塞高亮 Toast 提示，返回是否成功送达
 */
async function pushToastToTab(
  tabId: number | undefined,
  payload: ShowToastMessage['payload']
): Promise<boolean> {
  if (typeof tabId !== 'number') return false;
  try {
    await browser.tabs.sendMessage(tabId, {
      type: 'SHOW_TOAST',
      payload,
    } satisfies ShowToastMessage);
    return true;
  } catch {
    return false;
  }
}

/**
 * 发送浏览器原生系统桌面通知（兜底提醒，点击通知可直接打开飞书记录）
 */
async function showDesktopNotification(params: {
  title: string;
  message: string;
  linkUrl?: string;
}): Promise<void> {
  try {
    if (!browser.notifications?.create) return;
    const id = `feishu-clip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const iconUrl = browser.runtime.getURL('/icon/128.png');
    await browser.notifications.create(id, {
      type: 'basic',
      iconUrl,
      title: params.title,
      message: params.message,
    });
    if (params.linkUrl) {
      notificationLinkMap.set(id, params.linkUrl);
      // 最多保留最近 30 条映射避免内存堆积
      if (notificationLinkMap.size > 30) {
        const oldestKey = notificationLinkMap.keys().next().value;
        if (oldestKey) notificationLinkMap.delete(oldestKey);
      }
    }
  } catch (err) {
    console.warn('[FeishuClipper] 系统桌面通知发送失败（可能浏览器不支持或被关闭）:', err);
  }
}

function createFeishuClient(config: ExtensionSettings['feishu']): FeishuBitableClient {
  const tokenStore = new ChromeTokenStore(config.appId, config.baseUrl);
  return new FeishuBitableClient(config, { tokenStore });
}

/**
 * 若当前是 X.com 推文且 DOM 抓取正文缺失（或仅含非直链视频占位）且开启了兜底开关，
 * 自动调用公开解析接口三级降级补全正文与真实 MP4 直链
 */
async function enrichXPostIfNeeded(
  clip: ClipInput,
  settings: ExtensionSettings
): Promise<ClipInput> {
  if (!settings.preferences.enableXApiFallback) return clip;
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
    const resolvedResult = await resolveXPost(clip.url);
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
    console.warn('[FeishuClipper] X 公开接口补全失败，保留 DOM 提取结果:', err);
  }
  return clip;
}

/**
 * 读取飞书多维表格「标签」与「内容分类」选项（带 10 分钟缓存并合并本地自定义分类）
 */
async function handleGetMetadata(forceRefresh = false): Promise<ActionResponse<MetadataOptionsResult>> {
  const customCategories = await loadCustomCategories();
  const fallbackCategories = mergeUniqueStrings(DEFAULT_CATEGORY_OPTIONS, customCategories);

  const settings = await loadSettings();
  if (!settings) {
    return {
      ok: true,
      data: {
        tags: [...DEFAULT_TAG_OPTIONS],
        categories: fallbackCategories,
        fromCache: true,
      },
    };
  }

  const scopeKey = `${settings.feishu.appToken}:${settings.feishu.tableId}`;
  if (!forceRefresh) {
    const cached = await loadCachedMetadata(scopeKey);
    if (cached) {
      return { ok: true, data: { ...cached, fromCache: true } };
    }
  }

  try {
    const client = createFeishuClient(settings.feishu);
    const remote = await client.listMetadataOptions();
    const finalTags = remote.tags.length > 0 ? remote.tags : [...DEFAULT_TAG_OPTIONS];
    const finalCategories = mergeUniqueStrings(
      remote.categories,
      customCategories,
      DEFAULT_CATEGORY_OPTIONS
    );
    await saveCachedMetadata(scopeKey, { tags: finalTags, categories: finalCategories });
    return {
      ok: true,
      data: { tags: finalTags, categories: finalCategories, fromCache: false },
    };
  } catch (err) {
    console.warn('[FeishuClipper] 拉取飞书标签/分类失败，降级使用预置选项:', err);
    return {
      ok: true,
      data: {
        tags: [...DEFAULT_TAG_OPTIONS],
        categories: fallbackCategories,
        fromCache: true,
      },
    };
  }
}

/**
 * 主动调用 AI 提炼简要核心标题、摘要与推荐内容分类（供 Popup 点击「✨ AI 提炼」）
 */
async function handleAiRefine(payload: {
  title: string;
  content: string;
}): Promise<ActionResponse<EnrichResult>> {
  const settings = await loadSettings();
  if (!settings?.ai.enabled || !settings.ai.baseUrl || !settings.ai.apiKey) {
    return {
      ok: false,
      error: {
        code: 'NOT_CONFIGURED',
        message: '尚未在设置页开启并配置 AI 接口（Base URL 与 API Key）',
      },
    };
  }

  const metaResp = await handleGetMetadata(false);
  const existingTags = metaResp.ok ? metaResp.data.tags : [...DEFAULT_TAG_OPTIONS];
  const existingCategories = metaResp.ok ? metaResp.data.categories : [...DEFAULT_CATEGORY_OPTIONS];

  const enriched = await enrichContentWithAi(
    {
      title: payload.title,
      content: payload.content,
      existingTags,
      existingCategories,
    },
    settings.ai
  );

  if (
    !enriched.refinedTitle &&
    !enriched.aiSummary &&
    !enriched.suggestedCategory &&
    !enriched.suggestedTags?.length
  ) {
    return {
      ok: false,
      error: {
        code: 'NETWORK_ERROR',
        message: 'AI 提炼未返回结果，请检查 API Key、模型名或接口域名权限',
      },
    };
  }

  return { ok: true, data: enriched };
}

/**
 * 核心保存收藏流程：读配置 -> X 补全 -> 可选 AI 增强 -> 直连飞书入库 -> 三重联动提醒
 */
async function handleSaveClip(
  payload: ClipInput & { silent?: boolean; sourceTabId?: number },
  senderTabId?: number
): Promise<ActionResponse<SaveClipResult>> {
  const targetTabId = payload.sourceTabId ?? senderTabId;
  const settings = await loadSettings();
  if (!settings) {
    const resp: ActionResponse<SaveClipResult> = {
      ok: false,
      error: {
        code: 'NOT_CONFIGURED',
        message: '尚未配置飞书连接参数，请先打开插件设置页填写并测试连接',
      },
    };
    await flashBadge(false, targetTabId);
    const toastDelivered = await pushToastToTab(targetTabId, {
      kind: 'error',
      text: '收藏失败：未配置飞书',
      detail: resp.error.message,
    });
    if (!toastDelivered) {
      await showDesktopNotification({
        title: 'Feishu Web Clipper 收藏失败',
        message: resp.error.message,
      });
    }
    return resp;
  }

  try {
    const { silent, sourceTabId: _ignoredTabId, ...rawClip } = payload;
    let clip: ClipInput = await enrichXPostIfNeeded(rawClip, settings);

    // 合并默认标签（用户未显式传标签时使用设置页默认标签）
    const baseTags =
      clip.tags && clip.tags.length > 0
        ? [...clip.tags]
        : [...settings.preferences.defaultTags];

    // 静默收藏未指定分类时，自动填入设置页配置的「默认内容分类」（可留空）
    let selectedCategory = clip.category?.trim() || '';
    if (!selectedCategory && silent && settings.preferences.defaultCategory) {
      selectedCategory = settings.preferences.defaultCategory.trim();
    }

    // 可选 AI 自动增强（默认关闭，任何异常均静默降级不阻断保存）
    if (settings.ai.enabled) {
      const textForAi = (clip.content || clip.excerpt || '').trim();
      const shouldCallAi =
        textForAi.length >= 20 && (!clip.aiSummary?.trim() || settings.ai.autoRefineTitle);
      if (shouldCallAi) {
        const metaResp = await handleGetMetadata(false);
        const existingTags = metaResp.ok ? metaResp.data.tags : [...DEFAULT_TAG_OPTIONS];
        const existingCategories = metaResp.ok
          ? metaResp.data.categories
          : [...DEFAULT_CATEGORY_OPTIONS];
        const enriched = await enrichContentWithAi(
          { title: clip.title, content: textForAi, existingTags, existingCategories },
          settings.ai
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

    const client = createFeishuClient(settings.feishu);
    const result = await client.saveClip({
      ...clip,
      category: selectedCategory || undefined,
      tags: baseTags.length > 0 ? baseTags.slice(0, 20) : undefined,
    });

    // 若本次写入了新分类，顺手清理缓存以便下次同步最新飞书单选选项
    if (selectedCategory) {
      void clearMetadataCache();
    }

    // 三重联动收录成功提醒：1) Badge 闪烁  2) 当前网页右上角高亮大 Toast  3) 系统桌面通知兜底
    await flashBadge(true, targetTabId);

    const isExcerpt = clip.clipType === '划词剪藏';
    const actionLabel = isExcerpt
      ? '已保存摘录到飞书'
      : result.action === 'updated'
        ? '已更新飞书已有记录'
        : '已成功收录到飞书';

    const toastDelivered = await pushToastToTab(targetTabId, {
      kind: 'success',
      text: actionLabel,
      detail: clip.title,
      category: selectedCategory || undefined,
      linkUrl: result.feishuRecordUrl,
      linkLabel: '查看飞书',
    });

    // 当网页未注入 Content Script（Toast 无法展示）或开启系统通知兜底时弹出桌面通知
    if (settings.preferences.enableDesktopNotification && (!toastDelivered || silent)) {
      const catPrefix = selectedCategory ? `[${selectedCategory}] ` : '';
      await showDesktopNotification({
        title: `✅ ${actionLabel}`,
        message: `${catPrefix}${clip.title}`,
        linkUrl: result.feishuRecordUrl,
      });
    }

    return { ok: true, data: result };
  } catch (err) {
    const resp = toErrorResponse<SaveClipResult>(err);
    await flashBadge(false, targetTabId);
    if (!resp.ok) {
      const toastDelivered = await pushToastToTab(targetTabId, {
        kind: 'error',
        text: '飞书收录失败',
        detail: resp.error.message,
      });
      if (settings.preferences.enableDesktopNotification && (!toastDelivered || payload.silent)) {
        await showDesktopNotification({
          title: '❌ 飞书收录失败',
          message: resp.error.message,
        });
      }
    }
    return resp;
  }
}

/**
 * 测试连接与 15 个标准字段完整性
 */
async function handleTestConnection(
  input: FeishuConfigInput
): Promise<ActionResponse<FeishuHealthResult>> {
  const parsed = FeishuConfigSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: first?.message || '请完整填写飞书 4 项配置',
      },
    };
  }

  try {
    const tokenStore = new ChromeTokenStore(parsed.data.appId, parsed.data.baseUrl);
    await tokenStore.clear();
    const client = new FeishuBitableClient(parsed.data, { tokenStore });
    const health = await client.checkHealth();
    return { ok: true, data: health };
  } catch (err) {
    return toErrorResponse<FeishuHealthResult>(err);
  }
}

/**
 * 一键幂等补齐缺失的标准字段（如无损补建第 15 列「内容分类」及 5 个预置选项）
 */
async function handleSyncFields(
  input: FeishuConfigInput
): Promise<ActionResponse<EnsureFieldsReport>> {
  const parsed = FeishuConfigSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: first?.message || '请完整填写飞书 4 项配置',
      },
    };
  }

  try {
    const tokenStore = new ChromeTokenStore(parsed.data.appId, parsed.data.baseUrl);
    const client = new FeishuBitableClient(parsed.data, { tokenStore });
    const report = await client.ensureRequiredFields();
    await clearMetadataCache();
    return { ok: true, data: report };
  } catch (err) {
    return toErrorResponse<EnsureFieldsReport>(err);
  }
}

/**
 * 同步/重建浏览器右键二级分类菜单（串行化执行防止重复 ID 冲突）
 */
function setupContextMenus(categoriesOverride?: readonly string[]): Promise<void> {
  menuRebuildQueue = menuRebuildQueue
    .catch(() => {})
    .then(async () => {
      if (!browser.contextMenus?.removeAll || !browser.contextMenus?.create) {
        return;
      }
      try {
        const categories =
          categoriesOverride && categoriesOverride.length > 0
            ? [...categoriesOverride]
            : await loadLocalCategoriesSnapshot();
        const specs = buildContextMenuSpecs(categories);

        await browser.contextMenus.removeAll();
        for (const item of specs) {
          browser.contextMenus.create({
            id: item.id,
            parentId: item.parentId,
            title: item.title,
            type: item.type ?? 'normal',
            contexts: item.contexts,
          });
        }
      } catch (err) {
        console.warn('[FeishuClipper] 注册右键二级分类菜单失败（部分手机浏览器不支持）:', err);
      }
    });

  return menuRebuildQueue;
}

/**
 * 在支持 action.openPopup 的浏览器中直接唤起插件编辑弹窗
 */
async function tryOpenExtensionPopup(tabId?: number): Promise<void> {
  try {
    const actionApi =
      browser.action ??
      (browser as unknown as { browserAction?: typeof browser.action }).browserAction;
    if (actionApi && typeof actionApi.openPopup === 'function') {
      await actionApi.openPopup();
      return;
    }
  } catch (err) {
    console.warn('[FeishuClipper] 调用 action.openPopup 失败，降级提示用户手动打开:', err);
  }

  await pushToastToTab(tabId, {
    kind: 'info',
    text: '请点击右上角插件图标打开编辑弹窗',
    detail: '也可按快捷键 Alt + Shift + S 直接打开',
  });
}

/**
 * 响应右键二级分类菜单点击：支持按分类一键收藏当前页/划词摘录，或唤起编辑弹窗
 */
async function handleContextMenuClick(
  info: Browser.contextMenus.OnClickData,
  tab?: Browser.tabs.Tab
): Promise<void> {
  const tabId = tab?.id;
  const action = parseContextMenuAction(info.menuItemId);

  if (action.kind === 'unknown') {
    return;
  }

  if (action.kind === 'open_popup') {
    await tryOpenExtensionPopup(tabId);
    return;
  }

  const pageUrl = info.pageUrl || tab?.url || '';
  if (!pageUrl || !/^https?:\/\//i.test(pageUrl)) {
    await pushToastToTab(tabId, {
      kind: 'error',
      text: '当前页面不支持剪藏',
      detail: '仅支持 http/https 网页',
    });
    return;
  }

  // 若用户通过右键二级菜单显式选择了某个分类，同时记忆为上次选中分类，保持弹窗体验一致
  if (action.category) {
    const settings = await loadSettings();
    if (!settings || settings.preferences.rememberLastCategory) {
      void saveLastSelectedCategory(action.category);
    }
  }

  if (action.kind === 'clip_selection') {
    const selectedText = (info.selectionText || '').trim();
    if (!selectedText) return;

    void pushToastToTab(tabId, {
      kind: 'info',
      text: action.category ? `正在保存到「${action.category}」…` : '正在保存摘录到飞书…',
    });

    const cleanTitle = extractConciseTitle({
      rawTitle: tab?.title,
      body: selectedText,
      fallbackUrl: pageUrl,
      maxLength: 26,
    });
    let canonicalUrl = pageUrl;
    try {
      canonicalUrl = normalizeUrl(pageUrl);
    } catch {
      // 保留原链接
    }

    await handleSaveClip(
      {
        title: `[摘录] ${cleanTitle}`.slice(0, 300),
        url: pageUrl,
        canonicalUrl,
        platform: detectPlatform(pageUrl),
        clipType: '划词剪藏',
        category: action.category,
        content: '',
        excerpt: selectedText.slice(0, 20_000),
        mode: 'append',
        silent: true,
        sourceTabId: tabId,
      },
      tabId
    );
    return;
  }

  if (action.kind === 'clip_page') {
    void pushToastToTab(tabId, {
      kind: 'info',
      text: action.category ? `正在收藏到「${action.category}」…` : '正在收藏当前页面到飞书…',
    });

    let extracted: ClipInput | null = null;
    if (typeof tabId === 'number') {
      try {
        const res = (await browser.tabs.sendMessage(tabId, {
          type: 'EXTRACT_PAGE',
          payload: { preferSelection: false },
        })) as ActionResponse<ClipInput> | undefined;
        if (res?.ok && res.data) {
          extracted = res.data;
        }
      } catch {
        // Content Script 不可用时走降级逻辑
      }
    }

    const fallbackUrl =
      info.linkUrl && /^https?:\/\//i.test(info.linkUrl) ? info.linkUrl : pageUrl;
    const platform = detectPlatform(fallbackUrl);
    const clipPayload: ClipInput = extracted ?? {
      title: extractConciseTitle({
        rawTitle: tab?.title,
        fallbackUrl,
        isExplicitArticleTitle: platform !== 'X',
        maxLength: platform === 'X' ? 26 : 42,
      }),
      url: fallbackUrl,
      platform,
      clipType: platform === 'X' ? '推文' : '长文',
      content: '',
      mode: 'auto',
    };

    await handleSaveClip(
      {
        ...clipPayload,
        category: action.category ?? clipPayload.category,
        silent: true,
        sourceTabId: tabId,
      },
      tabId
    );
  }
}

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void setupContextMenus();
  });

  void setupContextMenus();

  // 当本地自定义分类或飞书元数据缓存更新时，自动同步刷新右键二级分类菜单
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[CUSTOM_CATEGORIES_KEY] || changes[METADATA_CACHE_KEY]) {
      void setupContextMenus();
    }
  });

  browser.contextMenus?.onClicked.addListener((info, tab) => {
    void handleContextMenuClick(info, tab);
  });

  // 点击系统桌面通知直接跳转打开对应的飞书多维表格记录
  browser.notifications?.onClicked.addListener((notificationId) => {
    const linkUrl = notificationLinkMap.get(notificationId);
    if (linkUrl) {
      notificationLinkMap.delete(notificationId);
      void browser.tabs.create({ url: linkUrl });
    }
    void browser.notifications.clear(notificationId);
  });

  browser.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
    const senderTabId = sender.tab?.id;

    const run = async (): Promise<unknown> => {
      switch (message.type) {
        case 'SAVE_CLIP':
          return handleSaveClip(message.payload, senderTabId);
        case 'GET_METADATA':
          return handleGetMetadata(Boolean(message.payload?.forceRefresh));
        case 'GET_TAGS': {
          const metaResp = await handleGetMetadata(Boolean(message.payload?.forceRefresh));
          if (!metaResp.ok) return metaResp;
          return {
            ok: true,
            data: {
              tags: metaResp.data.tags,
              fromCache: metaResp.data.fromCache,
            } satisfies TagsResult,
          };
        }
        case 'TEST_CONNECTION':
          return handleTestConnection(message.payload);
        case 'SYNC_FIELDS':
          return handleSyncFields(message.payload);
        case 'AI_REFINE':
          return handleAiRefine(message.payload);
        case 'RESOLVE_X_POST': {
          try {
            const resolved = await resolveXPost(message.payload.url);
            return { ok: true, data: resolved?.payload ?? null };
          } catch (err) {
            return toErrorResponse(err);
          }
        }
        case 'RESOLVE_SHARE_LINK': {
          try {
            const resolved = await resolveShareInput(message.payload.rawText);
            return { ok: true, data: resolved.clip };
          } catch (err) {
            return toErrorResponse(err);
          }
        }
        default:
          return {
            ok: false,
            error: { code: 'INVALID_PAYLOAD', message: '未知消息类型' },
          };
      }
    };

    void run().then(sendResponse);
    return true;
  });
});
