// Android HTTP Shortcuts 直连飞书多维表格脚本（零服务器架构，已内嵌于 android-http-shortcuts.json）
// 使用前请在 HTTP Shortcuts 的「Variables」中填写 4 个飞书常量（以及可选的默认分类）：
// feishu_app_id / feishu_app_secret / feishu_app_token / feishu_table_id / feishu_default_category(可选)

const rawShare = (getVariable('shared_text') || '').trim();
const appId = (getVariable('feishu_app_id') || '').trim();
const appSecret = (getVariable('feishu_app_secret') || '').trim();
const appToken = (getVariable('feishu_app_token') || '').trim();
const tableId = (getVariable('feishu_table_id') || '').trim();
const defaultCategory = (getVariable('feishu_default_category') || '').trim();

if (!appId || !appSecret || !appToken || !tableId) {
  showToast('请先在 HTTP Shortcuts 变量中填写飞书 4 项配置');
  abort();
}

// 1. 从系统分享混合文案中抽取首个合法 URL
const urlMatch = rawShare.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i);
if (!urlMatch) {
  showToast('未在分享内容中检测到有效链接');
  abort();
}
const rawUrl = urlMatch[0].replace(/[),.;!?]+$/, '');

// 2. 与浏览器插件保持 100% 一致的 URL 规范化算法
const DROP_PARAMS = new Set([
  's', 't', 'ref', 'ref_src', 'ref_url',
  'fbclid', 'gclid', 'igshid', 'mc_cid', 'mc_eid',
  'spm', 'from', 'isappinstalled', 'scene', 'subscene',
  'share_source', 'share_medium', 'vd_source', 'xsec_token', 'xsec_source',
]);

function normalizeUrl(input) {
  const clean = input
    .trim()
    .replace(/^http:\/\//i, 'https://')
    .replace(/^https:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com/i, 'https://x.com')
    .split('#')[0];
  const parts = clean.split('?');
  const base = parts[0].replace(/\/+$/, '');
  const query = parts[1];
  if (!query) return base;
  const kept = query
    .split('&')
    .filter((kv) => {
      const k = (kv.split('=')[0] || '').toLowerCase();
      return k && !k.startsWith('utm_') && !DROP_PARAMS.has(k);
    })
    .sort();
  return kept.length > 0 ? `${base}?${kept.join('&')}` : base;
}

function detectPlatform(urlStr) {
  if (/^https?:\/\/([^/]*\.)?(x|twitter)\.com\//i.test(urlStr)) return 'X';
  if (/^https?:\/\/mp\.weixin\.qq\.com\//i.test(urlStr)) return '公众号';
  if (/^https?:\/\/([^/]*\.)?github\.com\//i.test(urlStr)) return 'GitHub';
  if (/^https?:\/\/(www\.xiaohongshu\.com|xhslink\.com)\//i.test(urlStr)) return '小红书';
  return '网页';
}

function computeSyndicationToken(statusId) {
  return ((Number(statusId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

// 本地简要核心标题提炼（<= 26 字，去网址/标签噪声与 X 外壳）
function buildConciseTitle(text, fallback, maxLen) {
  const limit = maxLen || 26;
  const lines = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('>'));
  const cleaned = (lines[0] || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/^(?:@[A-Za-z0-9_]+\s*)+/g, '')
    .replace(/(?:^|\s)#[^\s#]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!cleaned) return String(fallback || '未命名收藏').slice(0, limit);
  const topicMatch = cleaned.match(/[【\[《「]([^】\]》」]{4,28})[】\]》」]/);
  const target = (topicMatch && topicMatch[1]) || cleaned.split(/[。！？!?；;]+/)[0] || cleaned;
  const trimmed = target.trim();
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit)}…`;
}

const canonicalUrl = normalizeUrl(rawUrl);
const platform = detectPlatform(canonicalUrl);

let title = buildConciseTitle(rawShare.replace(urlMatch[0], ''), canonicalUrl, 26);
let clipType = platform === 'X' ? '推文' : '长文';
let content = rawShare;
let author = '';
let mediaLines = [];
let publishedAt = null;
let note = '';

// 3. 若为 X.com 推文链接，三级降级直连公开接口解析全文与媒体原链
const xMatch = canonicalUrl.match(/^https:\/\/x\.com\/([^/]+)\/(?:status|statuses)\/(\d+)/i);
if (xMatch) {
  const user = xMatch[1];
  const statusId = xMatch[2];
  let resolved = false;

  // L1: api.fxtwitter.com
  try {
    const fxRes = sendHttpRequest(`https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${statusId}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const fxData = JSON.parse(fxRes.body);
    const t = fxData && fxData.tweet;
    if (t) {
      const screenName = (t.author && t.author.screen_name) || user;
      const authorName = (t.author && t.author.name) || screenName;
      author = `${authorName} (@${screenName})`;
      const blocks = t.article && t.article.content && t.article.content.blocks;
      const bodyText = Array.isArray(blocks)
        ? blocks.map((b) => b.text).filter(Boolean).join('\n\n')
        : (t.text || '');
      const quoteText = t.quote
        ? `\n\n> **引用 @${(t.quote.author && t.quote.author.screen_name) || 'unknown'}**：\n> ${(t.quote.text || '').replace(/\n/g, '\n> ')}`
        : '';
      content = `${bodyText}${quoteText}`.trim();
      title = (t.article && t.article.title)
        ? buildConciseTitle(t.article.title, canonicalUrl, 42)
        : buildConciseTitle(bodyText, `${authorName} 的分享`, 26);
      clipType = t.article || content.length > 500 ? '长文' : '推文';
      if (t.created_timestamp) publishedAt = t.created_timestamp * 1000;
      ((t.media && t.media.photos) || []).forEach((p) => {
        if (p && p.url) mediaLines.push(`[IMG] ${p.url}`);
      });
      ((t.media && t.media.videos) || []).forEach((v) => {
        if (v && v.url) mediaLines.push(`[VIDEO] ${v.url}`);
      });
      resolved = Boolean(content || mediaLines.length > 0);
    }
  } catch (e) {
    // 降级尝试 L2
  }

  // L2: api.vxtwitter.com
  if (!resolved) {
    try {
      const vxRes = sendHttpRequest(`https://api.vxtwitter.com/${encodeURIComponent(user)}/status/${statusId}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      const v = JSON.parse(vxRes.body);
      if (v && (v.text || (v.media_extended && v.media_extended.length))) {
        const screenName = v.user_screen_name || user;
        const authorName = v.user_name || screenName;
        author = `${authorName} (@${screenName})`;
        const quoteText = v.qrt
          ? `\n\n> **引用 @${v.qrt.user_screen_name || 'unknown'}**：\n> ${(v.qrt.text || '').replace(/\n/g, '\n> ')}`
          : '';
        content = `${v.text || ''}${quoteText}`.trim();
        title = buildConciseTitle(v.text || '', `${authorName} 的分享`, 26);
        clipType = content.length > 500 ? '长文' : '推文';
        if (v.date_epoch) publishedAt = v.date_epoch * 1000;
        (v.media_extended || []).forEach((m) => {
          if (m && m.url) mediaLines.push(`${m.type === 'video' ? '[VIDEO]' : '[IMG]'} ${m.url}`);
        });
        resolved = true;
      }
    } catch (e) {
      // 降级尝试 L3
    }
  }

  // L3: Twitter Syndication
  if (!resolved) {
    try {
      const token = computeSyndicationToken(statusId);
      const synRes = sendHttpRequest(
        `https://cdn.syndication.twimg.com/tweet-result?id=${statusId}&lang=zh-cn&token=${token}`,
        { method: 'GET', headers: { Accept: 'application/json' } }
      );
      const s = JSON.parse(synRes.body);
      if (s && s.text) {
        const screenName = (s.user && s.user.screen_name) || user;
        const authorName = (s.user && s.user.name) || screenName;
        author = `${authorName} (@${screenName})`;
        content = s.text.trim();
        title = buildConciseTitle(content, `${authorName} 的分享`, 26);
        clipType = content.length > 500 ? '长文' : '推文';
        if (s.created_at) {
          const ms = Date.parse(s.created_at);
          if (!isNaN(ms)) publishedAt = ms;
        }
        (s.photos || []).forEach((p) => {
          if (p && p.url) mediaLines.push(`[IMG] ${p.url}`);
        });
        resolved = true;
      }
    } catch (e) {
      // 全部降级失败
    }
  }

  if (!resolved) {
    note = '[手机端公开解析失败，建议用已登录浏览器插件打开链接一键覆盖补全全文]';
  }
} else if (platform === '网页' || platform === 'GitHub') {
  try {
    const htmlRes = sendHttpRequest(rawUrl, { method: 'GET' });
    const html = htmlRes.body || '';
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch && titleMatch[1].trim()) {
      title = buildConciseTitle(titleMatch[1], canonicalUrl, 42);
    }
    const descMatch = html.match(/<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]+content=["']([^"']+)["']/i);
    if (descMatch && descMatch[1].trim()) {
      content = `${descMatch[1].trim()}\n\n${rawUrl}`;
    }
  } catch (e) {
    // 遇反爬或登录墙静默保留原始分享内容
  }
}

// 4. 直连飞书换取 tenant_access_token
const tokenRes = sendHttpRequest('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
});
const tokenJson = JSON.parse(tokenRes.body || '{}');
if (tokenJson.code !== 0 || !tokenJson.tenant_access_token) {
  showToast(`飞书鉴权失败 [${tokenJson.code}]: ${tokenJson.msg || '请检查 App ID/Secret'}`);
  abort();
}
const bearer = `Bearer ${tokenJson.tenant_access_token}`;

// 5. 按规范链接查重（整篇收藏命中则更新并合并标签、保留原分类）
const searchRes = sendHttpRequest(
  `https://open.feishu.cn/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records/search`,
  {
    method: 'POST',
    headers: { Authorization: bearer, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      page_size: 1,
      filter: {
        conjunction: 'and',
        conditions: [
          { field_name: '规范链接', operator: 'is', value: [canonicalUrl] },
          { field_name: '收藏类型', operator: 'isNot', value: ['划词剪藏'] },
        ],
      },
    }),
  }
);
const searchJson = JSON.parse(searchRes.body || '{}');
const existingItem = searchJson.data && searchJson.data.items && searchJson.data.items[0];
const existingId = existingItem && existingItem.record_id;
const existingTags = (existingItem && existingItem.fields && Array.isArray(existingItem.fields['标签']))
  ? existingItem.fields['标签']
  : [];
const existingCategory = (existingItem && existingItem.fields && typeof existingItem.fields['内容分类'] === 'string')
  ? existingItem.fields['内容分类']
  : '';
const mergedTags = Array.from(new Set([...existingTags, '待阅读']));

const safeContent = content.length > 48000
  ? `${content.slice(0, 48000)}\n\n[正文超长已截断，完整内容请查看原文链接]`
  : content;

const fields = {
  '标题': title.slice(0, 300),
  '来源平台': platform,
  '收藏类型': clipType,
  '正文内容': safeContent,
  '标签': mergedTags,
  '作者': author.slice(0, 150),
  '原文链接': { text: '打开原文', link: rawUrl },
  '规范链接': canonicalUrl,
  '媒体链接': mediaLines.join('\n'),
  '收藏时间': Date.now(),
};
if (defaultCategory || existingCategory) {
  fields['内容分类'] = defaultCategory || existingCategory;
}
if (publishedAt) fields['原文发布时间'] = publishedAt;
if (note) fields['个人备注'] = note;

// 6. 写入或更新飞书多维表格记录
const writeUrl = existingId
  ? `https://open.feishu.cn/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records/${encodeURIComponent(existingId)}`
  : `https://open.feishu.cn/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records`;

const writeRes = sendHttpRequest(writeUrl, {
  method: existingId ? 'PUT' : 'POST',
  headers: { Authorization: bearer, 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ fields }),
});
const writeJson = JSON.parse(writeRes.body || '{}');
if (writeJson.code === 0) {
  showToast(
    existingId
      ? `✅ 已更新飞书记录：${title.slice(0, 22)}`
      : `✅ 已成功收录到飞书：${title.slice(0, 22)}`
  );
} else {
  showToast(`❌ 写入飞书失败 [${writeJson.code}] ${writeJson.msg || ''}`);
}
