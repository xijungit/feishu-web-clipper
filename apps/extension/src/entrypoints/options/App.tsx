// Options 设置页：飞书直连配置、健康检查与一键补列、JSON 跨设备同步、分类与提醒偏好及可选 AI 折叠区
import {
  DEFAULT_CATEGORY_OPTIONS,
  type ExtensionSettings,
  type FeishuHealthResult,
} from '@clipper/shared';
import { useEffect, useState } from 'preact/hooks';
import { sendRuntimeMessage } from '../../lib/messages.js';
import {
  DEFAULT_AI_CONFIG,
  DEFAULT_PREFERENCES,
  addCustomCategory,
  exportSettingsJson,
  importSettingsJson,
  loadCustomCategories,
  loadRawSettings,
  mergeUniqueStrings,
  saveSettings,
} from '../../lib/storage.js';

/**
 * 为自定义域名（如海外 Lark 或自定义 AI 接口）按需向浏览器申请可选主机权限
 */
async function ensureOptionalOriginPermission(urlStr: string): Promise<boolean> {
  try {
    const parsed = new URL(urlStr);
    const originPattern = `${parsed.origin}/*`;
    if (
      parsed.origin === 'https://open.feishu.cn' ||
      parsed.origin === 'https://api.fxtwitter.com' ||
      parsed.origin === 'https://api.vxtwitter.com'
    ) {
      return true;
    }
    if (!browser.permissions?.request) return true;
    const has = await browser.permissions.contains({ origins: [originPattern] });
    if (has) return true;
    return await browser.permissions.request({ origins: [originPattern] });
  } catch {
    return false;
  }
}

/**
 * 从飞书多维表格分享链接中快捷解析 appToken 与 tableId
 */
function parseFeishuBitableUrl(rawUrl: string): { appToken?: string; tableId?: string } | null {
  try {
    const u = new URL(rawUrl.trim());
    const baseMatch = u.pathname.match(/\/base\/([A-Za-z0-9]+)/);
    const tableId = u.searchParams.get('table') || undefined;
    if (!baseMatch && !tableId) return null;
    return {
      appToken: baseMatch?.[1],
      tableId,
    };
  } catch {
    return null;
  }
}

export function OptionsApp() {
  // 1. 飞书连接参数
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [appToken, setAppToken] = useState('');
  const [tableId, setTableId] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://open.feishu.cn');
  const [quickUrlInput, setQuickUrlInput] = useState('');

  // 2. 分类、提醒与抓取偏好
  const [defaultTagsText, setDefaultTagsText] = useState(DEFAULT_PREFERENCES.defaultTags.join(', '));
  const [defaultCategory, setDefaultCategory] = useState(DEFAULT_PREFERENCES.defaultCategory);
  const [rememberLastCategory, setRememberLastCategory] = useState(
    DEFAULT_PREFERENCES.rememberLastCategory
  );
  const [enableDesktopNotification, setEnableDesktopNotification] = useState(
    DEFAULT_PREFERENCES.enableDesktopNotification
  );
  const [enableFloatingButton, setEnableFloatingButton] = useState(
    DEFAULT_PREFERENCES.enableFloatingButton
  );
  const [hideFloatingOnTouch, setHideFloatingOnTouch] = useState(
    DEFAULT_PREFERENCES.hideFloatingOnTouch
  );
  const [enableXApiFallback, setEnableXApiFallback] = useState(
    DEFAULT_PREFERENCES.enableXApiFallback
  );

  // 自定义分类列表
  const [categories, setCategories] = useState<string[]>([...DEFAULT_CATEGORY_OPTIONS]);
  const [newCategoryInput, setNewCategoryInput] = useState('');

  // 3. 可选 AI 折叠配置
  const [aiExpanded, setAiExpanded] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(DEFAULT_AI_CONFIG.enabled);
  const [aiAutoRefineTitle, setAiAutoRefineTitle] = useState(DEFAULT_AI_CONFIG.autoRefineTitle);
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiApiKey, setAiApiKey] = useState('');
  const [showAiKey, setShowAiKey] = useState(false);
  const [aiModel, setAiModel] = useState(DEFAULT_AI_CONFIG.model);

  // 4. 跨设备同步与反馈状态
  const [importText, setImportText] = useState('');
  const [showImportBox, setShowImportBox] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [testing, setTesting] = useState(false);
  const [syncingFields, setSyncingFields] = useState(false);
  const [health, setHealth] = useState<FeishuHealthResult | null>(null);
  const [saving, setSaving] = useState(false);

  const hydrateForm = (data: Partial<ExtensionSettings> | null) => {
    if (!data) return;
    if (data.feishu) {
      setAppId(data.feishu.appId || '');
      setAppSecret(data.feishu.appSecret || '');
      setAppToken(data.feishu.appToken || '');
      setTableId(data.feishu.tableId || '');
      setBaseUrl(data.feishu.baseUrl || 'https://open.feishu.cn');
    }
    if (data.preferences) {
      setDefaultTagsText((data.preferences.defaultTags || ['待阅读']).join(', '));
      setDefaultCategory(data.preferences.defaultCategory ?? DEFAULT_PREFERENCES.defaultCategory);
      setRememberLastCategory(
        data.preferences.rememberLastCategory ?? DEFAULT_PREFERENCES.rememberLastCategory
      );
      setEnableDesktopNotification(
        data.preferences.enableDesktopNotification ?? DEFAULT_PREFERENCES.enableDesktopNotification
      );
      setEnableFloatingButton(
        data.preferences.enableFloatingButton ?? DEFAULT_PREFERENCES.enableFloatingButton
      );
      setHideFloatingOnTouch(
        data.preferences.hideFloatingOnTouch ?? DEFAULT_PREFERENCES.hideFloatingOnTouch
      );
      setEnableXApiFallback(
        data.preferences.enableXApiFallback ?? DEFAULT_PREFERENCES.enableXApiFallback
      );
    }
    if (data.ai) {
      setAiEnabled(Boolean(data.ai.enabled));
      setAiAutoRefineTitle(Boolean(data.ai.autoRefineTitle));
      setAiBaseUrl(data.ai.baseUrl || '');
      setAiApiKey(data.ai.apiKey || '');
      setAiModel(data.ai.model || 'deepseek-chat');
      if (data.ai.enabled) setAiExpanded(true);
    }
  };

  useEffect(() => {
    void (async () => {
      const [raw, customCats, metaResp] = await Promise.all([
        loadRawSettings(),
        loadCustomCategories(),
        sendRuntimeMessage({ type: 'GET_METADATA', payload: { forceRefresh: false } }),
      ]);
      hydrateForm(raw);
      const remoteCats = metaResp.ok ? metaResp.data.categories : [];
      setCategories(mergeUniqueStrings(remoteCats, customCats, DEFAULT_CATEGORY_OPTIONS));
    })();
  }, []);

  const buildSettingsPayload = (): ExtensionSettings => {
    const defaultTags = defaultTagsText
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);

    return {
      version: 1,
      feishu: {
        appId: appId.trim(),
        appSecret: appSecret.trim(),
        appToken: appToken.trim(),
        tableId: tableId.trim(),
        baseUrl: baseUrl.trim() || 'https://open.feishu.cn',
      },
      ai: {
        enabled: aiEnabled,
        autoRefineTitle: aiAutoRefineTitle,
        baseUrl: aiBaseUrl.trim() || undefined,
        apiKey: aiApiKey.trim() || undefined,
        model: aiModel.trim() || 'deepseek-chat',
      },
      preferences: {
        defaultTags: defaultTags.length > 0 ? defaultTags : ['待阅读'],
        defaultCategory: defaultCategory.trim(),
        rememberLastCategory,
        enableDesktopNotification,
        enableFloatingButton,
        hideFloatingOnTouch,
        enableXApiFallback,
      },
    };
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const candidate = buildSettingsPayload();
      if (candidate.feishu.baseUrl !== 'https://open.feishu.cn') {
        const granted = await ensureOptionalOriginPermission(candidate.feishu.baseUrl);
        if (!granted) {
          throw new Error('未授予自定义飞书 API 域名访问权限，请在浏览器弹窗中点击允许');
        }
      }
      if (candidate.ai.enabled && candidate.ai.baseUrl) {
        const granted = await ensureOptionalOriginPermission(candidate.ai.baseUrl);
        if (!granted) {
          throw new Error('未授予自定义 AI 接口域名访问权限，请在浏览器弹窗中点击允许');
        }
      }

      await saveSettings(candidate);
      setStatusMessage({
        kind: 'success',
        text: '配置已保存到本地浏览器（不会上传至任何第三方服务器）',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : '保存失败，请检查必填字段格式',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setHealth(null);
    setStatusMessage(null);

    try {
      const targetBaseUrl = baseUrl.trim() || 'https://open.feishu.cn';
      if (targetBaseUrl !== 'https://open.feishu.cn') {
        await ensureOptionalOriginPermission(targetBaseUrl);
      }

      const resp = await sendRuntimeMessage({
        type: 'TEST_CONNECTION',
        payload: {
          appId: appId.trim(),
          appSecret: appSecret.trim(),
          appToken: appToken.trim(),
          tableId: tableId.trim(),
          baseUrl: targetBaseUrl,
        },
      });

      if (resp.ok) {
        setHealth(resp.data);
        if (resp.data.missingFields.length === 0 && resp.data.typeMismatches.length === 0) {
          setStatusMessage({
            kind: 'success',
            text: `连接成功！已验证多维表格共 ${resp.data.tableFieldCount} 个字段，15 个标准字段（含「内容分类」）全部就绪。`,
          });
        } else {
          setStatusMessage({
            kind: 'error',
            text: '连接已通，但数据表缺少标准字段，点击下方「一键补齐缺失字段」即可自动无损新增！',
          });
        }
      } else {
        setStatusMessage({ kind: 'error', text: resp.error.message });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleSyncMissingFields = async () => {
    setSyncingFields(true);
    setStatusMessage(null);
    try {
      const resp = await sendRuntimeMessage({
        type: 'SYNC_FIELDS',
        payload: {
          appId: appId.trim(),
          appSecret: appSecret.trim(),
          appToken: appToken.trim(),
          tableId: tableId.trim(),
          baseUrl: baseUrl.trim() || 'https://open.feishu.cn',
        },
      });
      if (!resp.ok) {
        setStatusMessage({ kind: 'error', text: resp.error.message });
        return;
      }

      const createdList = resp.data.created;
      const updatedOpts = resp.data.updatedOptions ?? [];
      // 补列完成后立刻刷新健康体检与分类元数据
      const [healthResp, metaResp] = await Promise.all([
        sendRuntimeMessage({
          type: 'TEST_CONNECTION',
          payload: {
            appId: appId.trim(),
            appSecret: appSecret.trim(),
            appToken: appToken.trim(),
            tableId: tableId.trim(),
            baseUrl: baseUrl.trim() || 'https://open.feishu.cn',
          },
        }),
        sendRuntimeMessage({ type: 'GET_METADATA', payload: { forceRefresh: true } }),
      ]);
      if (healthResp.ok) setHealth(healthResp.data);
      if (metaResp.ok) setCategories(metaResp.data.categories);

      const feedbackParts: string[] = [];
      if (createdList.length > 0) {
        feedbackParts.push(`已补建字段：${createdList.join('、')}`);
      }
      if (updatedOpts.length > 0) {
        const optText = updatedOpts.map((u) => `${u.fieldName}(+${u.added.join('、')})`).join('，');
        feedbackParts.push(`已无损追加单选选项：${optText}`);
      }

      setStatusMessage({
        kind: 'success',
        text:
          feedbackParts.length > 0
            ? `${feedbackParts.join('；')}（不影响已有历史数据）！`
            : '所有 15 个标准字段及「抖音 / 视频」选项均已齐全，无需补建。',
      });
    } finally {
      setSyncingFields(false);
    }
  };

  const handleAddCustomCategory = async () => {
    const clean = newCategoryInput.trim().slice(0, 40);
    if (!clean) return;
    await addCustomCategory(clean);
    setCategories((prev) => mergeUniqueStrings(prev, [clean]));
    setNewCategoryInput('');
    setStatusMessage({
      kind: 'success',
      text: `已新增分类「${clean}」，现在即可在弹窗或默认分类中选用（首次保存该分类时飞书单选列会自动建选项）`,
    });
  };

  const handleCopyJson = async () => {
    try {
      const saved = await saveSettings(buildSettingsPayload());
      const json = exportSettingsJson(saved);
      await navigator.clipboard.writeText(json);
      setStatusMessage({
        kind: 'success',
        text: '已复制完整配置 JSON 到剪贴板（含 App Secret，仅限本人私密设备间传输）',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : '导出失败，请先填全飞书 4 项必填参数',
      });
    }
  };

  const handleDownloadJson = async () => {
    try {
      const saved = await saveSettings(buildSettingsPayload());
      const json = exportSettingsJson(saved);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = 'feishu-clipper-settings.json';
      link.click();
      URL.revokeObjectURL(blobUrl);
      setStatusMessage({
        kind: 'success',
        text: '已下载配置文件，导入目标手机浏览器后请及时删除临时文件',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : '导出失败，请先填全飞书 4 项必填参数',
      });
    }
  };

  const handleImportJson = async () => {
    setStatusMessage(null);
    try {
      const imported = await importSettingsJson(importText);
      hydrateForm(imported);
      setImportText('');
      setShowImportBox(false);
      setStatusMessage({
        kind: 'success',
        text: '配置 JSON 导入成功！建议点击「测试连接并检查表结构」确认本设备网络连通。',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : '导入失败',
      });
    }
  };

  const handleQuickParseUrl = () => {
    const parsed = parseFeishuBitableUrl(quickUrlInput);
    if (!parsed) {
      setStatusMessage({
        kind: 'error',
        text: '未能从该链接解析出 /base/{appToken} 或 ?table={tableId}，请确认是飞书多维表格链接',
      });
      return;
    }
    if (parsed.appToken) setAppToken(parsed.appToken);
    if (parsed.tableId) setTableId(parsed.tableId);
    setQuickUrlInput('');
    setStatusMessage({ kind: 'success', text: '已自动拆分并填入 App Token 与 Table ID' });
  };

  return (
    <div class="min-h-screen bg-slate-50 py-6 px-4">
      <div class="max-w-2xl mx-auto space-y-5">
        {/* 页头 */}
        <header class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h1 class="text-xl font-bold text-slate-900">Feishu Web Clipper 设置</h1>
            <p class="text-xs text-slate-500 mt-0.5">
              零服务器直连架构 · 所有凭证仅保存在本机浏览器 chrome.storage.local，绝不经由第三方中转
            </p>
          </div>
          <span class="self-start sm:self-auto px-2.5 py-1 text-xs font-medium rounded-full bg-blue-50 text-blue-700 border border-blue-200">
            Zero-Backend v0.2
          </span>
        </header>

        {/* 全局状态反馈条 */}
        {statusMessage && (
          <div
            class={`p-3.5 rounded-xl border text-sm leading-relaxed ${
              statusMessage.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {statusMessage.kind === 'success' ? '✅ ' : '❌ '}
            {statusMessage.text}
          </div>
        )}

        {/* 分区 1：飞书多维表格直连配置 */}
        <section class="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
          <div class="flex items-center justify-between">
            <h2 class="text-base font-semibold text-slate-900">1. 飞书多维表格直连配置</h2>
            <span class="text-xs text-slate-400">必填 4 项</span>
          </div>

          <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
            <label class="block text-xs font-medium text-slate-600">
              快捷填充：粘贴飞书多维表格浏览器链接自动提取 App Token 与 Table ID
            </label>
            <div class="flex gap-2">
              <input
                type="url"
                value={quickUrlInput}
                onInput={(e) => setQuickUrlInput((e.target as HTMLInputElement).value)}
                placeholder="https://xxx.feishu.cn/base/BascnXXXX?table=tblXXXX"
                class="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={handleQuickParseUrl}
                class="px-3 py-2 text-xs font-medium rounded-lg bg-slate-800 text-white hover:bg-slate-900 shrink-0 cursor-pointer"
              >
                解析填充
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">App ID</label>
              <input
                type="text"
                value={appId}
                onInput={(e) => setAppId((e.target as HTMLInputElement).value)}
                placeholder="cli_xxxxxxxxxxxxxxxx"
                class="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">App Secret</label>
              <div class="relative">
                <input
                  type={showSecret ? 'text' : 'password'}
                  value={appSecret}
                  onInput={(e) => setAppSecret((e.target as HTMLInputElement).value)}
                  placeholder="请输入自建应用 App Secret"
                  class="w-full px-3 py-2.5 pr-14 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  class="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  {showSecret ? '隐藏' : '显示'}
                </button>
              </div>
            </div>

            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">多维表格 App Token</label>
              <input
                type="text"
                value={appToken}
                onInput={(e) => setAppToken((e.target as HTMLInputElement).value)}
                placeholder="例如 Bascnxxxxxxxx"
                class="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">数据表 Table ID</label>
              <input
                type="text"
                value={tableId}
                onInput={(e) => setTableId((e.target as HTMLInputElement).value)}
                placeholder="例如 tblxxxxxxxx"
                class="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label class="block text-xs font-medium text-slate-600 mb-1">
              飞书 API 域名（国内版默认无需修改）
            </label>
            <input
              type="url"
              value={baseUrl}
              onInput={(e) => setBaseUrl((e.target as HTMLInputElement).value)}
              placeholder="https://open.feishu.cn"
              class="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
            />
          </div>

          <div class="pt-1 flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTestConnection()}
              class="min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {testing ? '正在校验连通性与 15 个字段...' : '测试连接并检查表结构'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              class="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {saving ? '保存中...' : '保存全部设置'}
            </button>
          </div>

          {health && (
            <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
              <div class="flex items-center gap-2 font-semibold text-slate-800">
                <span>{health.connected ? '🟢' : '🔴'} 飞书接口鉴权与表格读写权限正常</span>
                <span class="text-slate-400">（当前表共 {health.tableFieldCount} 列）</span>
              </div>
              {health.missingFields.length === 0 ? (
                <div class="text-emerald-700">🟢 15 个标准字段（含「内容分类」）全部齐全</div>
              ) : (
                <div class="space-y-2">
                  <div class="text-red-700">
                    🔴 缺少以下字段：{health.missingFields.join('、')}
                  </div>
                  <button
                    type="button"
                    disabled={syncingFields}
                    onClick={() => void handleSyncMissingFields()}
                    class="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {syncingFields
                      ? '正在向飞书表格补齐字段...'
                      : '⚡ 一键补齐缺失字段到飞书（无损新增）'}
                  </button>
                </div>
              )}
              {health.typeMismatches.length > 0 && (
                <div class="text-amber-700">
                  🟠 字段类型不一致：
                  {health.typeMismatches
                    .map((m) => `${m.fieldName}(当前type=${m.actualType}, 预期type=${m.expectedType})`)
                    .join('；')}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 分区 2：自定义内容分类与提醒交互偏好 */}
        <section class="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-4">
          <h2 class="text-base font-semibold text-slate-900">2. 内容分类、提醒与抓取偏好</h2>

          {/* 自定义内容分类展示与快捷新建 */}
          <div class="p-3.5 rounded-xl bg-indigo-50/50 border border-indigo-100 space-y-2.5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-indigo-950">当前可用「内容分类」类目</span>
              <span class="text-[11px] text-indigo-600">预置 5 类 · 与飞书表格自动同步</span>
            </div>
            <div class="flex flex-wrap gap-1.5">
              {categories.map((cat) => (
                <span
                  key={cat}
                  class="px-2.5 py-1 text-xs font-medium rounded-lg bg-white text-indigo-800 border border-indigo-200"
                >
                  {cat}
                </span>
              ))}
            </div>
            <div class="flex gap-2 pt-1">
              <input
                type="text"
                value={newCategoryInput}
                onInput={(e) => setNewCategoryInput((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddCustomCategory();
                  }
                }}
                placeholder="新增自定义分类，例如：出海变现案例"
                class="flex-1 px-3 py-1.5 text-xs bg-white border border-indigo-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => void handleAddCustomCategory()}
                class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer shrink-0"
              >
                + 新增分类
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">
                静默收藏默认内容分类（右键/划词生效）
              </label>
              <select
                value={defaultCategory}
                onChange={(e) => setDefaultCategory((e.target as HTMLSelectElement).value)}
                class="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="">不自动填（留空）</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">
                默认附加标签（多个用逗号分隔）
              </label>
              <input
                type="text"
                value={defaultTagsText}
                onInput={(e) => setDefaultTagsText((e.target as HTMLInputElement).value)}
                placeholder="待阅读"
                class="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div class="space-y-3 text-sm text-slate-700 pt-1">
            <label class="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberLastCategory}
                onChange={(e) => setRememberLastCategory((e.target as HTMLInputElement).checked)}
                class="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                <strong class="font-medium text-slate-900">弹窗记住上次选中的「内容分类」</strong>
                <span class="block text-xs text-slate-500">
                  连续批量整理同类资料时无需每次重复点选分类，也可随时一键取消或改选
                </span>
              </span>
            </label>

            <label class="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableDesktopNotification}
                onChange={(e) =>
                  setEnableDesktopNotification((e.target as HTMLInputElement).checked)
                }
                class="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                <strong class="font-medium text-slate-900">开启浏览器系统桌面通知兜底提醒（推荐）</strong>
                <span class="block text-xs text-slate-500">
                  除了 Popup 顶部成功横幅与网页右上角高亮 Toast 外，当页面未刷新或静默收藏时弹出桌面通知，点击可直达飞书
                </span>
              </span>
            </label>

            <label class="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableFloatingButton}
                onChange={(e) => setEnableFloatingButton((e.target as HTMLInputElement).checked)}
                class="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                <strong class="font-medium text-slate-900">启用网页划词悬浮按钮</strong>
                <span class="block text-xs text-slate-500">
                  选中网页文本后弹出极简按钮，点击后一键静默追加保存到飞书
                </span>
              </span>
            </label>

            <label class="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={hideFloatingOnTouch}
                onChange={(e) => setHideFloatingOnTouch((e.target as HTMLInputElement).checked)}
                class="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                <strong class="font-medium text-slate-900">触屏手机浏览器自动隐藏划词浮标（推荐）</strong>
                <span class="block text-xs text-slate-500">
                  避免遮挡手机系统自带复制菜单；手机选中文本后可直接点插件图标自动进入「划词剪藏」
                </span>
              </span>
            </label>

            <label class="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableXApiFallback}
                onChange={(e) => setEnableXApiFallback((e.target as HTMLInputElement).checked)}
                class="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                <strong class="font-medium text-slate-900">X.com 公开接口兜底补全（fxtwitter / vxtwitter）</strong>
                <span class="block text-xs text-slate-500">
                  当 X.com DOM 结构改版或需提取真实 MP4 视频直链时，后台自动调用公开接口补全
                </span>
              </span>
            </label>
          </div>
        </section>

        {/* 分区 3：跨设备配置同步（JSON 导入 / 导出） */}
        <section class="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 space-y-3.5">
          <h2 class="text-base font-semibold text-slate-900">3. 跨设备配置同步（桌面 ↔ 手机浏览器）</h2>
          <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
            ⚠️ <strong>安全提醒</strong>：导出的配置 JSON 包含明文飞书 <code>App Secret</code>
            ，仅限本人在私密渠道临时传输，目标手机导入成功后请立即删除临时消息与文件！
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopyJson()}
              class="min-h-[40px] px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              复制配置 JSON
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadJson()}
              class="min-h-[40px] px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              下载 JSON 文件
            </button>
            <button
              type="button"
              onClick={() => setShowImportBox((v) => !v)}
              class="min-h-[40px] px-3.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-blue-700 cursor-pointer"
            >
              {showImportBox ? '收起导入框' : '导入配置 JSON'}
            </button>
          </div>

          {showImportBox && (
            <div class="space-y-2 pt-1">
              <textarea
                rows={6}
                value={importText}
                onInput={(e) => setImportText((e.target as HTMLTextAreaElement).value)}
                placeholder="在此粘贴从其他设备导出的完整 JSON 文本..."
                class="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() => void handleImportJson()}
                class="min-h-[40px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                校验并覆盖导入
              </button>
            </div>
          )}
        </section>

        {/* 分区 4：可选 AI 精简标题、摘要与智能分类折叠区 */}
        <section class="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <button
            type="button"
            onClick={() => setAiExpanded((v) => !v)}
            class="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <div>
              <h2 class="text-base font-semibold text-slate-900">
                4. 可选 AI 核心标题、摘要与智能分类（默认关闭）
              </h2>
              <p class="text-xs text-slate-500 mt-0.5">
                开启后弹窗将出现「✨ AI 提炼标题与分类」按钮；支持 DeepSeek / Gemini OpenAI 兼容接口
              </p>
            </div>
            <span class="text-xs font-medium text-blue-600 shrink-0">
              {aiExpanded ? '收起 ▲' : '展开 ▼'}
            </span>
          </button>

          {aiExpanded && (
            <div class="px-5 pb-5 pt-2 border-t border-slate-100 space-y-3.5">
              <label class="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiEnabled}
                  onChange={(e) => setAiEnabled((e.target as HTMLInputElement).checked)}
                  class="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>启用 AI 增强能力（失败时静默降级，绝不阻断保存）</span>
              </label>

              <label class="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer pl-6">
                <input
                  type="checkbox"
                  checked={aiAutoRefineTitle}
                  disabled={!aiEnabled}
                  onChange={(e) => setAiAutoRefineTitle((e.target as HTMLInputElement).checked)}
                  class="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>保存前自动用 AI 替换为 15~22 字精炼核心标题（不勾选则仅在弹窗手动点 ✨ 按钮时提炼标题）</span>
              </label>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div class="sm:col-span-2">
                  <label class="block text-xs font-medium text-slate-600 mb-1">
                    OpenAI 兼容接口 Base URL
                  </label>
                  <input
                    type="url"
                    value={aiBaseUrl}
                    onInput={(e) => setAiBaseUrl((e.target as HTMLInputElement).value)}
                    placeholder="例如 https://api.deepseek.com/v1"
                    class="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label class="block text-xs font-medium text-slate-600 mb-1">API Key</label>
                  <div class="relative">
                    <input
                      type={showAiKey ? 'text' : 'password'}
                      value={aiApiKey}
                      onInput={(e) => setAiApiKey((e.target as HTMLInputElement).value)}
                      placeholder="sk-..."
                      class="w-full px-3 py-2 pr-14 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAiKey((v) => !v)}
                      class="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showAiKey ? '隐藏' : '显示'}
                    </button>
                  </div>
                </div>

                <div>
                  <label class="block text-xs font-medium text-slate-600 mb-1">模型名称 (Model)</label>
                  <input
                    type="text"
                    value={aiModel}
                    onInput={(e) => setAiModel((e.target as HTMLInputElement).value)}
                    placeholder="deepseek-chat"
                    class="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 底部保存按钮 */}
        <div class="flex justify-end pb-8">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            class="min-h-[44px] px-6 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs cursor-pointer disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存全部设置'}
          </button>
        </div>
      </div>
    </div>
  );
}
