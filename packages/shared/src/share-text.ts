// 分享口令清洗、短链 302 重定向还原与网页 Meta 尽力抽取引擎（兼容抖音、小红书、B站、X 与通用网页）
import { detectPlatform, inferDefaultClipType } from './platform.js';
import type { ClipInput, MediaItem, Platform } from './schema.js';
import { extractConciseTitle } from './title.js';
import {
  extractFirstUrl,
  isShortShareUrl,
  normalizeUrl,
  parseDouyinUrl,
  parseXiaohongshuUrl,
} from './url.js';

export interface ParsedShareText {
  /** 提取到的首个有效 HTTP(S) 链接 */
  url: string | null;
  /** 初步识别出的来源平台 */
  platform: Platform;
  /** 提炼出的干净标题 */
  title: string;
  /** 从口令中识别出的作者（若有） */
  author?: string;
  /** 提取出的 #话题 标签（不含 #） */
  hashtags: string[];
  /** 去除噪音后缀并保留正文语义的清洗文案 */
  cleanText: string;
  /** 原始输入文本 */
  rawText: string;
}

export interface ResolveShareOptions {
  /** 自定义 fetch 实现（油猴脚本可传入 gmFetch，默认使用全局 fetch） */
  fetchImpl?: typeof fetch;
  /** 短链还原与元信息请求超时（毫秒），默认 6000ms */
  timeoutMs?: number;
}

export interface ResolvedShareResult {
  /** 可直接写入飞书或填入表单的标准 ClipInput */
  clip: ClipInput;
  /** 重定向解析后的最终 URL（若未发生跳转则等于提取到的原始 URL） */
  resolvedUrl: string;
  /** 是否成功通过网络跟随还原了最终落地页元信息 */
  fetchedMeta: boolean;
}

/** 抖音/小红书通用主页占位标题，遇到时说明触发风控或跳转首页，不应覆盖口令标题 */
const GENERIC_SITE_TITLES = [
  '抖音-记录美好生活',
  '抖音短视频',
  '小红书 - 你的生活兴趣社区',
  '小红书',
  '验证',
  '安全验证',
  'captcha',
  'verify',
  'access denied',
  'just a moment',
];

/**
 * 清洗抖音/小红书/B站分享口令，剥离口令口号与乱码校验尾串，提取 URL、作者与干净标题
 */
export function parseShareText(rawText: string): ParsedShareText {
  const raw = rawText.trim();
  const extractedUrl = extractFirstUrl(raw);
  const platform: Platform = extractedUrl ? detectPlatform(extractedUrl) : '其他';

  let author: string | undefined;
  // 提取抖音「看看【xxx的作品】」作者
  const douyinAuthorMatch = raw.match(/看看\s*[【\[]([^】\]\n]{1,40}?)的作品[】\]]/);
  if (douyinAuthorMatch?.[1]) {
    author = douyinAuthorMatch[1].trim();
  } else {
    // 提取小红书「xxx发布了一篇小红书笔记」作者（去除开头随机数字编号如 "65 "）
    const xhsAuthorMatch = raw.match(
      /(?:^|\s)(?:\d{1,3}\s+)?([^\s\n]{1,36}?)发布了一篇小红书笔记/
    );
    if (xhsAuthorMatch?.[1]) {
      author = xhsAuthorMatch[1].trim();
    }
  }

  // 提取 #话题 标签
  const hashtags: string[] = [];
  const tagSeen = new Set<string>();
  const hashMatches = raw.matchAll(/#([^\s#【】\[\]()（）,，。!！?？:：;；/\\]{1,24})/g);
  for (const m of hashMatches) {
    const tag = m[1]?.trim();
    if (tag && !tagSeen.has(tag)) {
      tagSeen.add(tag);
      hashtags.push(tag);
    }
  }

  // 逐段剥离分享口令模板外壳与随机校验码
  let cleaned = raw;
  if (extractedUrl) {
    cleaned = cleaned.replace(extractedUrl, ' ');
  }
  cleaned = cleaned
    // 抖音口令头尾噪声
    .replace(/^\d+(?:\.\d+)?\s*(?=复制|打开|看看|[A-Za-z0-9]@)/gm, '')
    .replace(/复制打开抖音[，,\s]*看看[【\[][^】\]]*?的作品[】\]]\s*/g, ' ')
    .replace(/看看[【\[][^】\]]*?的作品[】\]]\s*/g, ' ')
    .replace(/\d{2}\/\d{2}\s+[A-Za-z0-9@._-]+\s+[A-Za-z0-9]+:\/?/g, ' ')
    .replace(/复制此链接[，,\s]*打开(?:Dou音|抖音)搜索[，,\s]*(?:直接)?观看视频[！!]?/gi, ' ')
    .replace(/长按复制此条消息[，,\s]*打开抖音搜索[，,\s]*查看TA的更多作品[！!]?/gi, ' ')
    // 小红书口令头尾噪声
    .replace(/发布了一篇小红书笔记[，,\s]*快来看吧[！!]?/g, ' ')
    .replace(/(?:^|\s)\d{1,3}\s+([^\s\n]{1,36}?)发布了一篇小红书笔记[^\n]*/g, ' ')
    .replace(/😆\s*[A-Za-z0-9_-]{4,24}\s*😆/g, ' ')
    .replace(/复制本条信息[，,\s]*打开[【\[]?小红书[】\]]?App查看精彩内容[！!]?/gi, ' ')
    // B站 / 通用分享口令尾缀
    .replace(/复制这段内容后打开百度网盘|复制这段话后打开[^\n]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 若剥离外壳后恰好只剩作者名本身，避免作者名被当成唯一正文
  if (author && cleaned === author) {
    cleaned = '';
  } else if (author && cleaned.startsWith(`${author} `)) {
    cleaned = cleaned.slice(author.length).trim();
  }

  const title = extractConciseTitle({
    rawTitle: cleaned || undefined,
    body: cleaned || undefined,
    author,
    fallbackUrl: extractedUrl ?? undefined,
    maxLength: 36,
  });

  return {
    url: extractedUrl,
    platform,
    title,
    author,
    hashtags,
    cleanText: cleaned,
    rawText: raw,
  };
}

/** 解码常见 HTML 字符实体 */
function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    });
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 从 HTML 字符串中抽取指定 <meta> 标签内容（兼容属性顺序差异） */
function extractMetaContent(html: string, keys: string[]): string | undefined {
  for (const key of keys) {
    const escaped = escapeRegExp(key);
    const p1 = new RegExp(
      `<meta\\b[^>]*\\b(?:property|name)=["']${escaped}["'][^>]*\\bcontent=["']([^"']*)["'][^>]*>`,
      'i'
    );
    const p2 = new RegExp(
      `<meta\\b[^>]*\\bcontent=["']([^"']*)["'][^>]*\\b(?:property|name)=["']${escaped}["'][^>]*>`,
      'i'
    );
    const match = html.match(p1) ?? html.match(p2);
    const value = match?.[1] ? decodeHtmlEntities(match[1]).trim() : '';
    if (value) return value;
  }
  return undefined;
}

function extractHtmlTitle(html: string): string | undefined {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match?.[1]) return undefined;
  return decodeHtmlEntities(match[1].replace(/\s+/g, ' ').trim());
}

function isGenericOrBlockedTitle(title?: string): boolean {
  if (!title) return true;
  const lower = title.trim().toLowerCase();
  if (!lower) return true;
  return GENERIC_SITE_TITLES.some((item) => lower === item.toLowerCase() || lower.includes('验证码'));
}

/** 清洗站点尾缀，例如 "标题 - 抖音" 或 "笔记 - 小红书" */
function stripSiteTitleSuffix(title: string): string {
  return title
    .replace(/\s*[-–|｜]\s*(?:抖音|小红书|哔哩哔哩|bilibili|YouTube|X|Twitter).*$/i, '')
    .trim();
}

/**
 * 解析并还原分享口令/短链：
 * 1. 先本地清洗口令得到兜底标题、作者、平台与 URL
 * 2. 跟随短链/目标链接 302 重定向获取稳定规范网址，尽力读取页面 Meta（标题/描述/封面图）
 * 3. 若遇网络超时或平台反爬验证页，自动平滑降级为本地口令提取结果，绝不阻塞收藏
 */
export async function resolveShareInput(
  rawText: string,
  options: ResolveShareOptions = {}
): Promise<ResolvedShareResult> {
  const parsed = parseShareText(rawText);
  if (!parsed.url) {
    throw new Error('未在输入内容中识别到有效的 http/https 链接，请粘贴完整链接或分享口令');
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? 6000;

  let resolvedUrl = parsed.url;
  let fetchedMeta = false;
  let metaTitle: string | undefined;
  let metaDescription: string | undefined;
  let metaAuthor: string | undefined;
  let metaImage: string | undefined;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetchImpl(parsed.url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });

    if (resp.url && /^https?:\/\//i.test(resp.url)) {
      resolvedUrl = resp.url;
    }

    const contentType = resp.headers.get('content-type') || '';
    const canParseHtml = !contentType || contentType.includes('text/html') || contentType.includes('xhtml');
    if (resp.ok && canParseHtml) {
      const fullHtml = await resp.text();
      const headChunk = fullHtml.slice(0, 260_000);
      const rawOgTitle = extractMetaContent(headChunk, ['og:title', 'twitter:title']);
      const rawDocTitle = extractHtmlTitle(headChunk);
      const candidateTitle = stripSiteTitleSuffix(rawOgTitle || rawDocTitle || '');

      if (!isGenericOrBlockedTitle(candidateTitle)) {
        metaTitle = candidateTitle;
        fetchedMeta = true;
      }

      const rawDesc = extractMetaContent(headChunk, [
        'og:description',
        'description',
        'twitter:description',
      ]);
      if (rawDesc && !isGenericOrBlockedTitle(rawDesc)) {
        metaDescription = rawDesc;
        fetchedMeta = true;
      }

      const rawAuthor = extractMetaContent(headChunk, ['author', 'og:article:author']);
      if (rawAuthor && !isGenericOrBlockedTitle(rawAuthor)) {
        metaAuthor = rawAuthor;
      }

      const rawImage = extractMetaContent(headChunk, ['og:image', 'twitter:image']);
      if (rawImage && /^https?:\/\//i.test(rawImage)) {
        metaImage = rawImage;
      }
    }
  } catch {
    // 短链还原或页面抓取失败时静默降级，不阻塞入库
  } finally {
    clearTimeout(timer);
  }

  // 若仍是短链未跳开且网络请求未拿到最终地址，也正常继续
  const douyinResolved = parseDouyinUrl(resolvedUrl);
  // 抖音的 iesdouyin share 中转页在电脑上会引导下载 App，统一改为 www.douyin.com 标准地址作为源地址
  const finalSourceUrl = douyinResolved
    ? `https://www.douyin.com/${douyinResolved.kind}/${douyinResolved.itemId}`
    : resolvedUrl;

  let canonicalUrl = finalSourceUrl;
  try {
    canonicalUrl = normalizeUrl(finalSourceUrl);
  } catch {
    canonicalUrl = finalSourceUrl;
  }

  const finalPlatform = detectPlatform(finalSourceUrl);
  const clipType = inferDefaultClipType(finalSourceUrl, finalPlatform);

  const hasHelpfulCleanText =
    parsed.cleanText.length > 0 &&
    !parsed.cleanText.startsWith('http') &&
    parsed.cleanText !== '未命名收藏';

  const finalTitle = extractConciseTitle({
    rawTitle: metaTitle || (hasHelpfulCleanText ? parsed.cleanText : undefined),
    body: metaDescription || parsed.cleanText,
    author: metaAuthor || parsed.author,
    fallbackUrl: canonicalUrl,
    isExplicitArticleTitle: Boolean(metaTitle),
    maxLength: 38,
  });

  // 组装正文内容：优先保留抓取描述与口令文案，附上规范视频地址源方便后续二创解析
  const contentParts: string[] = [];
  if (metaDescription && metaDescription !== finalTitle) {
    contentParts.push(metaDescription);
  }
  if (hasHelpfulCleanText && parsed.cleanText !== metaDescription) {
    contentParts.push(parsed.cleanText);
  }
  if (isShortShareUrl(parsed.url) && parsed.url !== canonicalUrl) {
    contentParts.push(`原始短链：${parsed.url}`);
  }

  const mediaUrls: MediaItem[] = [];
  if (metaImage) {
    mediaUrls.push({ type: 'image', url: metaImage, alt: '视频封面' });
  }
  if (clipType === '视频') {
    mediaUrls.push({ type: 'video', url: canonicalUrl, alt: `${finalPlatform} 视频源` });
  }

  // 验证小红书 URL 时保留含 xsec_token 的 finalSourceUrl 到原文链接，同时规范链接已剔除参数
  const xhsParsed = parseXiaohongshuUrl(finalSourceUrl);
  const displaySourceUrl = xhsParsed ? finalSourceUrl : finalSourceUrl;

  const clip: ClipInput = {
    title: finalTitle.slice(0, 300),
    url: displaySourceUrl,
    canonicalUrl,
    platform: finalPlatform,
    clipType,
    content: contentParts.join('\n\n'),
    author: (metaAuthor || parsed.author)?.slice(0, 150),
    mediaUrls: mediaUrls.length > 0 ? mediaUrls : undefined,
    mode: 'auto',
  };

  return {
    clip,
    resolvedUrl: finalSourceUrl,
    fetchedMeta,
  };
}
