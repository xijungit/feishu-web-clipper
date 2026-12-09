// Popup 轻量预览编辑卡片（桌面 380px / 手机浏览器自适应，支持简要标题提炼、内容分类单选与顶部醒目成功态）
import {
  DEFAULT_CATEGORY_OPTIONS,
  DEFAULT_CLIP_TYPE_OPTIONS,
  DEFAULT_TAG_OPTIONS,
  detectPlatform,
  extractConciseTitle,
  parseXStatusUrl,
  type ActionResponse,
  type ClipInput,
  type ClipType,
  type Platform,
  type SaveClipResult,
} from '@clipper/shared';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { sendRuntimeMessage } from '../../lib/messages.js';
import {
  DEFAULT_PREFERENCES,
  addCustomCategory,
  loadLastSelectedCategory,
  loadSettings,
  mergeUniqueStrings,
  saveLastSelectedCategory,
} from '../../lib/storage.js';

const PLATFORM_BADGE_STYLE: Record<Platform, string> = {
  X: 'bg-slate-900 text-white',
  网页: 'bg-blue-50 text-blue-700 border border-blue-200',
  公众号: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  GitHub: 'bg-zinc-800 text-white',
  小红书: 'bg-rose-50 text-rose-700 border border-rose-200',
  抖音: 'bg-zinc-900 text-white',
  其他: 'bg-slate-100 text-slate-700',
};

export function PopupApp() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [aiEnabled, setAiEnabled] = useState<boolean>(false);
  const [rememberLastCategory, setRememberLastCategory] = useState<boolean>(
    DEFAULT_PREFERENCES.rememberLastCategory
  );
  const [activeTabId, setActiveTabId] = useState<number | undefined>(undefined);

  const [extracting, setExtracting] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [refiningAi, setRefiningAi] = useState<boolean>(false);
  const [inputMode, setInputMode] = useState<'page' | 'paste'>('page');
  const [pasteInput, setPasteInput] = useState<string>('');
  const [resolvingPaste, setResolvingPaste] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [aiTip, setAiTip] = useState<string>('');
  const [saveResult, setSaveResult] = useState<SaveClipResult | null>(null);

  // 表单字段状态
  const [title, setTitle] = useState<string>('');
  const [url, setUrl] = useState<string>('');
  const [canonicalUrl, setCanonicalUrl] = useState<string | undefined>(undefined);
  const [platform, setPlatform] = useState<Platform>('网页');
  const [clipType, setClipType] = useState<ClipType>('长文');
  const [category, setCategory] = useState<string>('');
  const [content, setContent] = useState<string>('');
  const [excerpt, setExcerpt] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [aiSummary, setAiSummary] = useState<string | undefined>(undefined);
  const [author, setAuthor] = useState<string | undefined>(undefined);
  const [publishedAt, setPublishedAt] = useState<number | undefined>(undefined);
  const [mediaUrls, setMediaUrls] = useState<ClipInput['mediaUrls']>(undefined);
  const [forceAppend, setForceAppend] = useState<boolean>(false);

  // 折叠预览、内容分类与标签状态
  const [expandBody, setExpandBody] = useState<boolean>(false);
  const [availableCategories, setAvailableCategories] = useState<string[]>([
    ...DEFAULT_CATEGORY_OPTIONS,
  ]);
  const [showNewCategoryInput, setShowNewCategoryInput] = useState<boolean>(false);
  const [newCategoryInput, setNewCategoryInput] = useState<string>('');

  const [availableTags, setAvailableTags] = useState<string[]>([...DEFAULT_TAG_OPTIONS]);
  const [selectedTags, setSelectedTags] = useState<string[]>([...DEFAULT_PREFERENCES.defaultTags]);
  const [customTagInput, setCustomTagInput] = useState<string>('');
  const [refreshingMeta, setRefreshingMeta] = useState<boolean>(false);

  const applyClipToForm = (clip: ClipInput) => {
    setTitle(clip.title || clip.url);
    setUrl(clip.url);
    setCanonicalUrl(clip.canonicalUrl);
    setPlatform(clip.platform ?? detectPlatform(clip.url));
    setClipType(clip.clipType ?? '长文');
    setContent(clip.content || '');
    setExcerpt(clip.excerpt || '');
    setAiSummary(clip.aiSummary);
    setAuthor(clip.author);
    setPublishedAt(clip.publishedAt);
    setMediaUrls(clip.mediaUrls);
    setForceAppend(clip.mode === 'append' || clip.clipType === '划词剪藏');
  };

  const runExtraction = async (preferSelection = true) => {
    setExtracting(true);
    setErrorMsg('');
    setAiTip('');
    setSaveResult(null);

    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      const tabUrl = activeTab?.url || '';
      const tabTitle = activeTab?.title || '';
      setActiveTabId(activeTab?.id);

      if (!activeTab?.id || !/^https?:\/\//i.test(tabUrl)) {
        // 非 http 页面（如新标签页）自动切换至「粘贴口令/链接」模式，可直接收藏抖音/小红书链接
        setInputMode('paste');
        setExtracting(false);
        return;
      }

      let extracted: ClipInput | null = null;
      try {
        const res = (await browser.tabs.sendMessage(activeTab.id, {
          type: 'EXTRACT_PAGE',
          payload: { preferSelection },
        })) as ActionResponse<ClipInput> | undefined;
        if (res?.ok && res.data) {
          extracted = res.data;
        }
      } catch {
        // 页面刚安装扩展尚未刷新，Content Script 未注入时自动降级
      }

      // 若是 X.com 页面且 DOM 正文为空，尝试调用后台公开接口三级降级补全
      if ((!extracted || !extracted.content?.trim()) && parseXStatusUrl(tabUrl)) {
        const resolvedResp = await sendRuntimeMessage({
          type: 'RESOLVE_X_POST',
          payload: { url: tabUrl },
        });
        if (resolvedResp.ok && resolvedResp.data) {
          extracted = resolvedResp.data;
        }
      }

      if (!extracted) {
        const detectedPlatform = detectPlatform(tabUrl);
        extracted = {
          title: extractConciseTitle({
            rawTitle: tabTitle,
            fallbackUrl: tabUrl,
            isExplicitArticleTitle: detectedPlatform !== 'X',
            maxLength: detectedPlatform === 'X' ? 26 : 42,
          }),
          url: tabUrl,
          platform: detectedPlatform,
          clipType: detectedPlatform === 'X' ? '推文' : '长文',
          content: '',
          mode: 'auto',
        };
      }

      applyClipToForm(extracted);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '页面内容提取失败');
    } finally {
      setExtracting(false);
    }
  };

  const fetchMetadata = async (forceRefresh = false) => {
    if (forceRefresh) setRefreshingMeta(true);
    try {
      const resp = await sendRuntimeMessage({
        type: 'GET_METADATA',
        payload: { forceRefresh },
      });
      if (resp.ok) {
        setAvailableTags(resp.data.tags);
        setAvailableCategories(resp.data.categories);
      }
    } finally {
      if (forceRefresh) setRefreshingMeta(false);
    }
  };

  useEffect(() => {
    void (async () => {
      const settings = await loadSettings();
      setConfigured(Boolean(settings));
      setAiEnabled(Boolean(settings?.ai.enabled && settings.ai.baseUrl && settings.ai.apiKey));
      const remember =
        settings?.preferences.rememberLastCategory ?? DEFAULT_PREFERENCES.rememberLastCategory;
      setRememberLastCategory(remember);

      if (settings?.preferences.defaultTags) {
        setSelectedTags([...settings.preferences.defaultTags]);
      }

      if (remember) {
        const lastCat = await loadLastSelectedCategory();
        if (lastCat) {
          setCategory(lastCat);
        } else if (settings?.preferences.defaultCategory) {
          setCategory(settings.preferences.defaultCategory);
        }
      } else if (settings?.preferences.defaultCategory) {
        setCategory(settings.preferences.defaultCategory);
      }

      await Promise.all([runExtraction(true), fetchMetadata(false)]);
    })();
  }, []);

  const handleSelectCategory = (cat: string) => {
    // 再次点击已选分类可取消选中（留空）
    const next = category === cat ? '' : cat;
    setCategory(next);
    if (rememberLastCategory) {
      void saveLastSelectedCategory(next);
    }
  };

  const handleCreateCategory = async () => {
    const clean = newCategoryInput.trim().slice(0, 40);
    if (!clean) return;
    await addCustomCategory(clean);
    setAvailableCategories((prev) => mergeUniqueStrings(prev, [clean]));
    setCategory(clean);
    if (rememberLastCategory) {
      void saveLastSelectedCategory(clean);
    }
    setNewCategoryInput('');
    setShowNewCategoryInput(false);
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const addCustomTag = () => {
    const clean = customTagInput.trim().slice(0, 30);
    if (!clean) return;
    if (!availableTags.includes(clean)) {
      setAvailableTags((prev) => [...prev, clean]);
    }
    if (!selectedTags.includes(clean)) {
      setSelectedTags((prev) => [...prev, clean]);
    }
    setCustomTagInput('');
  };

  const handleAiRefine = async () => {
    const sourceText = (clipType === '划词剪藏' ? excerpt || content : content || excerpt).trim();
    if (!sourceText) {
      setErrorMsg('当前正文为空，无法调用 AI 提炼标题');
      return;
    }

    setRefiningAi(true);
    setErrorMsg('');
    setAiTip('');
    try {
      const resp = await sendRuntimeMessage({
        type: 'AI_REFINE',
        payload: { title, content: sourceText },
      });
      if (!resp.ok) {
        setErrorMsg(resp.error.message);
        return;
      }
      const updates: string[] = [];
      if (resp.data.refinedTitle) {
        setTitle(resp.data.refinedTitle);
        updates.push('核心标题');
      }
      if (resp.data.suggestedCategory) {
        setCategory(resp.data.suggestedCategory);
        if (rememberLastCategory) {
          void saveLastSelectedCategory(resp.data.suggestedCategory);
        }
        updates.push(`分类「${resp.data.suggestedCategory}」`);
      }
      if (resp.data.aiSummary) {
        setAiSummary(resp.data.aiSummary);
        updates.push('AI摘要');
      }
      if (resp.data.suggestedTags?.length) {
        setAvailableTags((prev) => mergeUniqueStrings(prev, resp.data.suggestedTags));
        setSelectedTags((prev) => mergeUniqueStrings(prev, resp.data.suggestedTags));
      }
      setAiTip(updates.length > 0 ? `✨ 已提炼：${updates.join('、')}` : 'AI 未返回新建议');
    } finally {
      setRefiningAi(false);
    }
  };

  const handleSave = async () => {
    if (saving || !url) return;
    if (!title.trim()) {
      setErrorMsg('请填写标题后再保存');
      return;
    }

    setSaving(true);
    setErrorMsg('');

    const payload: ClipInput = {
      title: title.trim().slice(0, 300),
      url,
      canonicalUrl,
      platform,
      clipType,
      category: category.trim() || undefined,
      content,
      excerpt: excerpt.trim() || undefined,
      note: note.trim() || undefined,
      aiSummary: aiSummary?.trim() || undefined,
      tags: selectedTags.length > 0 ? selectedTags : undefined,
      author: author?.trim() || undefined,
      mediaUrls: mediaUrls && mediaUrls.length > 0 ? mediaUrls : undefined,
      publishedAt,
      mode: forceAppend || clipType === '划词剪藏' ? 'append' : 'auto',
    };

    try {
      const resp = await sendRuntimeMessage({
        type: 'SAVE_CLIP',
        payload: {
          ...payload,
          sourceTabId: activeTabId,
        },
      });
      if (resp.ok) {
        setSaveResult(resp.data);
        if (rememberLastCategory) {
          void saveLastSelectedCategory(category);
        }
      } else {
        setSaveResult(null);
        setErrorMsg(resp.error.message);
      }
    } finally {
      setSaving(false);
    }
  };

  /** 解析手动粘贴的抖音/小红书口令或任意网页/视频链接 */
  const handleResolvePaste = async () => {
    const raw = pasteInput.trim();
    if (!raw || resolvingPaste) {
      setErrorMsg('请先粘贴包含链接或分享口令的文本');
      return;
    }

    setResolvingPaste(true);
    setErrorMsg('');
    setSaveResult(null);
    setAiTip('');
    try {
      const resp = await sendRuntimeMessage({
        type: 'RESOLVE_SHARE_LINK',
        payload: { rawText: raw },
      });
      if (!resp.ok) {
        setErrorMsg(resp.error.message);
        return;
      }
      applyClipToForm(resp.data);
      setAiTip(
        `已识别为【${resp.data.platform || '网页'} · ${resp.data.clipType || '长文'}】，确认分类后点击保存即可`
      );
    } finally {
      setResolvingPaste(false);
    }
  };

  // 支持 Ctrl/Cmd + Enter 快捷提交
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const bodyCharCount = useMemo(() => {
    const primary = clipType === '划词剪藏' ? excerpt || content : content || excerpt;
    return primary.trim().length;
  }, [clipType, content, excerpt]);

  const mediaSummary = useMemo(() => {
    if (!mediaUrls || mediaUrls.length === 0) return '';
    const imgs = mediaUrls.filter((m) => m.type === 'image').length;
    const vids = mediaUrls.filter((m) => m.type === 'video').length;
    const parts: string[] = [];
    if (imgs > 0) parts.push(`${imgs}图`);
    if (vids > 0) parts.push(`${vids}视频`);
    return parts.join(' ');
  }, [mediaUrls]);

  const openOptionsPage = () => {
    void browser.runtime.openOptionsPage();
  };

  return (
    <div class="w-[min(392px,100vw)] min-h-[340px] bg-slate-50 text-slate-900 flex flex-col">
      {/* 顶部状态栏 */}
      <header class="px-3.5 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 sticky top-0 z-10">
        <div class="flex items-center gap-2 min-w-0">
          <span
            class={`px-2 py-0.5 text-xs font-semibold rounded-md shrink-0 ${PLATFORM_BADGE_STYLE[platform]}`}
          >
            {platform}
          </span>
          <div class="flex items-center bg-slate-100 rounded-lg p-0.5 text-xs">
            {DEFAULT_CLIP_TYPE_OPTIONS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setClipType(t)}
                class={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                  clipType === t
                    ? 'bg-white text-blue-600 font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="切换粘贴口令/链接收藏模式"
            onClick={() => {
              setInputMode((m) => (m === 'page' ? 'paste' : 'page'));
              setErrorMsg('');
            }}
            class={`px-2 py-1 text-[11px] font-medium rounded-lg border transition-colors cursor-pointer ${
              inputMode === 'paste'
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-indigo-50 hover:text-indigo-700'
            }`}
          >
            {inputMode === 'paste' ? '← 返回网页' : '📋 粘贴口令'}
          </button>
          <button
            type="button"
            title="重新抓取当前页面"
            disabled={extracting}
            onClick={() => {
              setInputMode('page');
              void runExtraction(false);
            }}
            class="w-8 h-8 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
          >
            ↻
          </button>
          <button
            type="button"
            title="插件设置"
            onClick={openOptionsPage}
            class="w-8 h-8 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 flex items-center justify-center transition-colors cursor-pointer"
          >
            ⚙
          </button>
        </div>
      </header>

      {/* 顶部醒目收录成功横幅（固定在表单最上方，无需滚动即可清晰确认） */}
      {saveResult && (
        <div class="mx-3.5 mt-3 p-3 rounded-xl bg-emerald-600 text-white shadow-sm flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="text-xs font-bold flex items-center gap-1.5">
              <span>✅ {saveResult.action === 'updated' ? '已更新飞书已有记录' : '已成功收录到飞书'}</span>
              {category && (
                <span class="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-medium">
                  {category}
                </span>
              )}
            </div>
            <div class="text-[11px] text-emerald-100 truncate mt-0.5">{title}</div>
          </div>
          <a
            href={saveResult.feishuRecordUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-white text-emerald-700 hover:bg-emerald-50 shrink-0"
          >
            打开飞书 ↗
          </a>
        </div>
      )}

      {/* 未配置引导横幅 */}
      {configured === false && (
        <div class="mx-3.5 mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2">
          <div class="text-xs text-amber-900 leading-relaxed">
            尚未配置飞书多维表格参数，请先前往设置页填写并测试连接。
          </div>
          <button
            type="button"
            onClick={openOptionsPage}
            class="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 shrink-0 cursor-pointer"
          >
            去配置
          </button>
        </div>
      )}

      {/* 错误提示（顶部可见） */}
      {errorMsg && (
        <div class="mx-3.5 mt-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
          ❌ {errorMsg}
        </div>
      )}

      {/* 主表单区 */}
      <main class="p-3.5 space-y-3 flex-1">
        {/* 粘贴口令/视频链接快速识别面板 */}
        {inputMode === 'paste' && (
          <div class="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2">
            <div class="text-xs font-semibold text-indigo-900">
              📋 粘贴抖音 / 小红书口令或任意视频 / 网页链接
            </div>
            <textarea
              rows={3}
              value={pasteInput}
              onInput={(e) => setPasteInput((e.target as HTMLTextAreaElement).value)}
              placeholder="在此粘贴分享文案或短链（如 https://v.douyin.com/... 或 http://xhslink.com/...），会自动还原规范视频地址源"
              class="w-full p-2 text-xs bg-white border border-indigo-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 resize-none"
            />
            <button
              type="button"
              disabled={resolvingPaste || !pasteInput.trim()}
              onClick={() => void handleResolvePaste()}
              class="w-full py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer disabled:opacity-50"
            >
              {resolvingPaste ? '正在清洗口令与还原短链…' : '🔍 立即解析并填入下方卡片'}
            </button>
          </div>
        )}

        {extracting ? (
          <div class="py-10 text-center text-sm text-slate-500">正在提取页面内容...</div>
        ) : (
          <>
            {/* 简要核心标题输入 */}
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-xs font-medium text-slate-500">
                  核心标题 <span class="text-slate-400">({title.trim().length}字)</span>
                </label>
                {aiEnabled && (
                  <button
                    type="button"
                    disabled={refiningAi}
                    onClick={() => void handleAiRefine()}
                    class="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100 cursor-pointer disabled:opacity-50"
                  >
                    {refiningAi ? 'AI 提炼中...' : '✨ AI 提炼标题与分类'}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={title}
                onInput={(e) => {
                  setTitle((e.target as HTMLInputElement).value);
                  if (saveResult) setSaveResult(null);
                }}
                placeholder="输入简要核心标题"
                class="w-full px-3 py-2 text-sm font-medium bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
              {aiTip && <div class="mt-1 text-[11px] text-violet-700">{aiTip}</div>}
            </div>

            {/* 内容分类单选胶囊区（核心归档类目） */}
            <div>
              <div class="flex items-center justify-between mb-1.5">
                <label class="text-xs font-medium text-slate-500">
                  内容分类{' '}
                  <span class="text-[11px] text-slate-400">
                    {category ? `已选：${category}` : '（单选，可留空）'}
                  </span>
                </label>
                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewCategoryInput((v) => !v)}
                    class="text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                  >
                    {showNewCategoryInput ? '取消' : '+ 新建分类'}
                  </button>
                  <button
                    type="button"
                    disabled={refreshingMeta}
                    onClick={() => void fetchMetadata(true)}
                    class="text-[11px] text-slate-400 hover:text-blue-600 cursor-pointer disabled:opacity-40"
                  >
                    {refreshingMeta ? '同步中...' : '同步飞书'}
                  </button>
                </div>
              </div>

              <div class="flex flex-wrap gap-1.5">
                {availableCategories.map((cat) => {
                  const active = category === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleSelectCategory(cat)}
                      class={`px-2.5 py-1 text-xs rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'bg-indigo-600 text-white border-indigo-600 font-semibold shadow-2xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              {showNewCategoryInput && (
                <div class="flex gap-1.5 mt-2">
                  <input
                    type="text"
                    value={newCategoryInput}
                    onInput={(e) => setNewCategoryInput((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleCreateCategory();
                      }
                    }}
                    placeholder="输入新分类名，如：工具测评类"
                    class="flex-1 px-2.5 py-1.5 text-xs bg-white border border-indigo-300 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateCategory()}
                    class="px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg cursor-pointer"
                  >
                    添加并选用
                  </button>
                </div>
              )}
            </div>

            {/* 元信息条 */}
            <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
              {author && (
                <span class="truncate max-w-[180px] font-medium text-slate-700">{author}</span>
              )}
              <span>{bodyCharCount.toLocaleString()} 字</span>
              {mediaSummary && <span class="text-blue-600">{mediaSummary}</span>}
            </div>

            {/* 正文 / 划词摘录折叠预览区 */}
            <div class="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div class="px-3 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                <span class="text-xs font-medium text-slate-600">
                  {clipType === '划词剪藏' ? '划词摘录内容' : '正文预览（支持微调）'}
                </span>
                <button
                  type="button"
                  onClick={() => setExpandBody((v) => !v)}
                  class="text-xs text-blue-600 hover:underline cursor-pointer"
                >
                  {expandBody ? '收起' : '展开编辑'}
                </button>
              </div>
              {expandBody ? (
                <textarea
                  rows={6}
                  value={clipType === '划词剪藏' ? excerpt : content}
                  onInput={(e) => {
                    const val = (e.target as HTMLTextAreaElement).value;
                    if (clipType === '划词剪藏') setExcerpt(val);
                    else setContent(val);
                  }}
                  class="w-full p-2.5 text-xs leading-relaxed text-slate-800 focus:outline-none resize-y"
                  placeholder="暂无正文内容，可手动补充或直接保存链接"
                />
              ) : (
                <div
                  onClick={() => setExpandBody(true)}
                  class="p-2.5 text-xs leading-relaxed text-slate-600 line-clamp-3 cursor-pointer hover:bg-slate-50/70 whitespace-pre-wrap"
                >
                  {(clipType === '划词剪藏' ? excerpt : content) ||
                    '（无正文，点击展开可手动输入）'}
                </div>
              )}
            </div>

            {/* 标签多选 Chips */}
            <div>
              <div class="flex items-center justify-between mb-1.5">
                <label class="text-xs font-medium text-slate-500">标签（多选）</label>
              </div>
              <div class="flex flex-wrap gap-1.5 mb-2">
                {availableTags.map((tag) => {
                  const active = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      class={`px-2.5 py-1 text-xs rounded-full border transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
              <div class="flex gap-1.5">
                <input
                  type="text"
                  value={customTagInput}
                  onInput={(e) => setCustomTagInput((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomTag();
                    }
                  }}
                  placeholder="输入新标签按回车添加"
                  class="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={addCustomTag}
                  class="px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer"
                >
                  添加
                </button>
              </div>
            </div>

            {/* 个人备注 */}
            <div>
              <label class="block text-xs font-medium text-slate-500 mb-1">个人备注（可选）</label>
              <textarea
                rows={2}
                value={note}
                onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)}
                placeholder="记录灵感、待办或阅读心得..."
                class="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 resize-none"
              />
            </div>
          </>
        )}
      </main>

      {/* 底部操作栏（高度 >= 44px 适配手机触控，保存成功后按钮同步变绿确认） */}
      <footer class="px-3.5 py-3 bg-white border-t border-slate-200 space-y-2 sticky bottom-0 z-10">
        <div class="flex items-center justify-between text-xs text-slate-500">
          <label class="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={forceAppend}
              disabled={clipType === '划词剪藏'}
              onChange={(e) => setForceAppend((e.target as HTMLInputElement).checked)}
              class="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span>强制新建不覆盖</span>
          </label>
          <span class="text-[11px] text-slate-400">Ctrl+Enter 快捷保存</span>
        </div>

        <button
          type="button"
          disabled={extracting || saving || !url}
          onClick={() => void handleSave()}
          class={`w-full min-h-[44px] rounded-xl text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
            saveResult
              ? 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800'
              : 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800'
          }`}
        >
          {saving
            ? '正在直连飞书写入...'
            : saveResult
              ? `✅ 已收录到飞书（点击可再次更新）`
              : '保存到飞书'}
        </button>
      </footer>
    </div>
  );
}
