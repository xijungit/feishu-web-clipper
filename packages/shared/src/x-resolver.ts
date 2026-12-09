// X.com / Twitter 公开接口三级降级解析器（fxtwitter -> vxtwitter -> Syndication）
import type { ClipPayload, MediaItem } from './schema.js';
import { extractConciseTitle } from './title.js';
import { normalizeUrl, parseXStatusUrl } from './url.js';

export type XResolveSource = 'fxtwitter' | 'vxtwitter' | 'syndication';

export interface XResolveResult {
  payload: ClipPayload;
  resolveSource: XResolveSource;
}

export interface XResolverOptions {
  fetchImpl?: typeof fetch;
  /** 单级接口超时时间（毫秒），默认 6000ms */
  timeoutMs?: number;
}

/**
 * 通过公开免 Key 接口三级降级解析 X.com 推文与 X Article 长文
 */
export async function resolveXPost(
  rawUrl: string,
  options: XResolverOptions = {}
): Promise<XResolveResult | null> {
  const parsed = parseXStatusUrl(rawUrl);
  if (!parsed) return null;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? 6000;
  const canonicalUrl = normalizeUrl(rawUrl);

  // L1：优先调用 FixTweet API（对 Note Tweet、X Article 长文、引用与 MP4 视频支持最完整）
  const fxResult = await tryFxTwitter(parsed.username, parsed.statusId, canonicalUrl, fetchImpl, timeoutMs);
  if (fxResult) {
    return { payload: fxResult, resolveSource: 'fxtwitter' };
  }

  // L2：一级备用 VxTwitter API
  const vxResult = await tryVxTwitter(parsed.username, parsed.statusId, canonicalUrl, fetchImpl, timeoutMs);
  if (vxResult) {
    return { payload: vxResult, resolveSource: 'vxtwitter' };
  }

  // L3：二级备用 Twitter 官方 Syndication 嵌入接口
  const synResult = await trySyndication(parsed.statusId, canonicalUrl, fetchImpl, timeoutMs);
  if (synResult) {
    return { payload: synResult, resolveSource: 'syndication' };
  }

  return null;
}

/** L1: FixTweet API 解析 */
async function tryFxTwitter(
  username: string,
  statusId: string,
  canonicalUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<ClipPayload | null> {
  try {
    const resp = await fetchWithTimeout(
      fetchImpl,
      `https://api.fxtwitter.com/${username}/status/${statusId}`,
      timeoutMs
    );
    if (!resp.ok) return null;

    const json = (await resp.json()) as any;
    const tweet = json?.tweet;
    if (!tweet) return null;

    const authorName: string = tweet.author?.name || username;
    const screenName: string = tweet.author?.screen_name || username;
    const author = formatAuthor(authorName, screenName);

    // 优先提取 X Article 原生长文，否则取普通/长推文正文
    let bodyText = '';
    const articleBlocks = tweet.article?.content?.blocks;
    if (Array.isArray(articleBlocks) && articleBlocks.length > 0) {
      bodyText = articleBlocks
        .map((block: any) => (typeof block?.text === 'string' ? block.text.trim() : ''))
        .filter(Boolean)
        .join('\n\n');
    } else if (typeof tweet.article?.preview_text === 'string' && !tweet.text) {
      bodyText = tweet.article.preview_text;
    } else {
      bodyText = typeof tweet.text === 'string' ? tweet.text.trim() : '';
    }

    // 拼接内嵌引用推文
    if (tweet.quote?.text) {
      const qHandle = tweet.quote.author?.screen_name || 'unknown';
      const qLines = String(tweet.quote.text)
        .trim()
        .split('\n')
        .map((line: string) => `> ${line}`)
        .join('\n');
      bodyText = `${bodyText}\n\n> **引用 @${qHandle}**：\n${qLines}`.trim();
    }

    if (!bodyText && !tweet.article?.title) return null;

    const mediaUrls: MediaItem[] = [];
    for (const photo of tweet.media?.photos ?? []) {
      if (photo?.url) mediaUrls.push({ type: 'image', url: photo.url });
    }
    for (const video of tweet.media?.videos ?? []) {
      if (video?.url) mediaUrls.push({ type: 'video', url: video.url });
    }
    // 兼容 X Article 封面图
    if (tweet.article?.cover_media?.media_info?.original_img_url) {
      mediaUrls.unshift({
        type: 'image',
        url: tweet.article.cover_media.media_info.original_img_url,
      });
    }

    const isArticle = Boolean(tweet.article?.title) || bodyText.length > 500;
    const title = tweet.article?.title
      ? String(tweet.article.title).trim()
      : buildTweetTitle(authorName, bodyText, canonicalUrl);

    const publishedAt =
      typeof tweet.created_timestamp === 'number'
        ? tweet.created_timestamp * 1000
        : parseDateMs(tweet.created_at);

    return {
      title,
      url: canonicalUrl,
      canonicalUrl,
      platform: 'X',
      clipType: isArticle ? '长文' : '推文',
      content: bodyText,
      author,
      mediaUrls: deduplicateMedia(mediaUrls),
      publishedAt,
      mode: 'auto',
    };
  } catch {
    return null;
  }
}

/** L2: VxTwitter API 解析 */
async function tryVxTwitter(
  username: string,
  statusId: string,
  canonicalUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<ClipPayload | null> {
  try {
    const resp = await fetchWithTimeout(
      fetchImpl,
      `https://api.vxtwitter.com/${username}/status/${statusId}`,
      timeoutMs
    );
    if (!resp.ok) return null;

    const data = (await resp.json()) as any;
    if (!data || (!data.text && !data.qrt?.text)) return null;

    const authorName: string = data.user_name || username;
    const screenName: string = data.user_screen_name || username;
    let bodyText = String(data.text || '').trim();

    if (data.qrt?.text) {
      const qHandle = data.qrt.user_screen_name || 'unknown';
      const qLines = String(data.qrt.text)
        .trim()
        .split('\n')
        .map((line: string) => `> ${line}`)
        .join('\n');
      bodyText = `${bodyText}\n\n> **引用 @${qHandle}**：\n${qLines}`.trim();
    }

    const mediaUrls: MediaItem[] = [];
    for (const item of data.media_extended ?? []) {
      if (!item?.url) continue;
      mediaUrls.push({
        type: item.type === 'video' || item.type === 'gif' ? 'video' : 'image',
        url: item.url,
      });
    }

    const publishedAt =
      typeof data.date_epoch === 'number' ? data.date_epoch * 1000 : parseDateMs(data.date);

    return {
      title: buildTweetTitle(authorName, bodyText, canonicalUrl),
      url: canonicalUrl,
      canonicalUrl,
      platform: 'X',
      clipType: bodyText.length > 500 ? '长文' : '推文',
      content: bodyText,
      author: formatAuthor(authorName, screenName),
      mediaUrls: deduplicateMedia(mediaUrls),
      publishedAt,
      mode: 'auto',
    };
  } catch {
    return null;
  }
}

/** L3: Twitter 官方 Syndication 接口解析 */
async function trySyndication(
  statusId: string,
  canonicalUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<ClipPayload | null> {
  try {
    const token = computeSyndicationToken(statusId);
    const resp = await fetchWithTimeout(
      fetchImpl,
      `https://cdn.syndication.twimg.com/tweet-result?id=${statusId}&lang=zh-cn&token=${token}`,
      timeoutMs
    );
    if (!resp.ok) return null;

    const data = (await resp.json()) as any;
    const bodyText = String(data?.text || '').trim();
    if (!bodyText) return null;

    const authorName: string = data.user?.name || 'X 用户';
    const screenName: string = data.user?.screen_name || '';

    const mediaUrls: MediaItem[] = [];
    for (const photo of data.photos ?? []) {
      if (photo?.url) mediaUrls.push({ type: 'image', url: photo.url });
    }
    if (Array.isArray(data.video?.variants)) {
      const mp4s = data.video.variants
        .filter((v: any) => v?.type === 'video/mp4' && v?.src)
        .sort((a: any, b: any) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
      if (mp4s[0]?.src) {
        mediaUrls.push({ type: 'video', url: mp4s[0].src });
      }
    }

    return {
      title: buildTweetTitle(authorName, bodyText, canonicalUrl),
      url: canonicalUrl,
      canonicalUrl,
      platform: 'X',
      clipType: bodyText.length > 500 ? '长文' : '推文',
      content: bodyText,
      author: formatAuthor(authorName, screenName),
      mediaUrls: deduplicateMedia(mediaUrls),
      publishedAt: parseDateMs(data.created_at),
      mode: 'auto',
    };
  } catch {
    return null;
  }
}

/** 计算 Twitter Syndication 接口所需 token */
export function computeSyndicationToken(statusId: string): string {
  return ((Number(statusId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function formatAuthor(name: string, screenName: string): string {
  if (!screenName) return name;
  return `${name} (@${screenName.replace(/^@/, '')})`;
}

function buildTweetTitle(authorName: string, bodyText: string, fallbackUrl: string): string {
  return extractConciseTitle({
    body: bodyText,
    author: authorName,
    fallbackUrl,
    maxLength: 26,
  });
}

function parseDateMs(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) && ts > 0 ? ts : undefined;
}

function deduplicateMedia(items: MediaItem[]): MediaItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}
