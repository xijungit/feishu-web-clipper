// X.com 深度专项内容提取器：支持普通推文、Note Tweet 自动展开、X Article 长文、引用推文、主作者串推与高清原图
import { extractConciseTitle, parseXStatusUrl, type ClipInput, type MediaItem } from '@clipper/shared';
import { elementToMarkdown, normalizeMarkdown } from './markdown.js';
import type { ContentExtractor, ExtractContext } from './types.js';

const MAX_THREAD_TWEETS = 20;
const SHOW_MORE_WAIT_MS = 1000;

/**
 * 将 Twitter/X 媒体图片 URL 的 name 参数统一改写为 orig 以获取无损原图
 */
export function upgradeTwitterImageUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    if (url.hostname.endsWith('twimg.com') && url.pathname.includes('/media/')) {
      url.searchParams.set('name', 'orig');
      return url.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * 从 [data-testid="User-Name"] 节点解析作者显示名与 @handle
 */
function parseUserNameBlock(container: Element | null): { displayName: string; handle: string } {
  if (!container) return { displayName: '', handle: '' };
  const rawText = (container.textContent || '').replace(/\s+/g, ' ').trim();
  const handleMatch = rawText.match(/@([A-Za-z0-9_]+)/);
  const handle = handleMatch ? handleMatch[1] : '';

  // 优先取首个非 @ 开头的 span 文本作为显示名
  const spans = Array.from(container.querySelectorAll('span'))
    .map((s) => (s.textContent || '').trim())
    .filter((t) => t.length > 0 && !t.startsWith('@') && t !== '·');

  let displayName = spans[0] || '';
  if (!displayName && handleMatch) {
    displayName = rawText.slice(0, handleMatch.index).trim();
  }
  return { displayName, handle };
}

/**
 * 将单个 [data-testid="tweetText"] 节点转为保留换行、Emoji 与外链的干净文本
 */
function extractTweetTextNode(node: Element | null): string {
  if (!node) return '';
  const parts: string[] = [];

  const walk = (current: Node) => {
    if (current.nodeType === 3) {
      parts.push(current.textContent || '');
      return;
    }
    if (current.nodeType !== 1) return;

    const el = current as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === 'br') {
      parts.push('\n');
      return;
    }
    if (tag === 'img') {
      // 还原 Twemoji 等表情图片为 Unicode 字符
      const alt = el.getAttribute('alt');
      if (alt) parts.push(alt);
      return;
    }
    if (tag === 'a') {
      const text = (el.textContent || '').trim();
      const href = el.getAttribute('href') || '';
      // 保留完整外链（若是外部 http 链接且文本被省略号截断，则优先使用可读文本并附带链接）
      if (text.endsWith('…') && href.startsWith('http') && !href.includes('t.co/')) {
        parts.push(href);
        return;
      }
      parts.push(text || href);
      return;
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }
  };

  walk(node);
  return normalizeMarkdown(parts.join(''));
}

/**
 * 尝试自动点击折叠长推文的「显示更多」按钮，并等待 DOM 展开完成（最多 1000ms）
 */
async function expandShowMoreIfNeeded(article: Element): Promise<void> {
  const showMoreBtn = article.querySelector<HTMLElement>(
    'button[data-testid="tweet-text-show-more-link"], [data-testid="tweet-text-show-more-link"]'
  );
  if (!showMoreBtn) return;

  const beforeLen = (article.querySelector('[data-testid="tweetText"]')?.textContent || '').length;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      observer?.disconnect();
      clearTimeout(timer);
      resolve();
    };

    const MutationObs = article.ownerDocument.defaultView?.MutationObserver ?? globalThis.MutationObserver;
    const observer = MutationObs
      ? new MutationObs(() => {
          const stillHasBtn = article.querySelector('[data-testid="tweet-text-show-more-link"]');
          const afterLen = (article.querySelector('[data-testid="tweetText"]')?.textContent || '').length;
          if (!stillHasBtn || afterLen > beforeLen + 10) {
            finish();
          }
        })
      : null;

    observer?.observe(article, { childList: true, subtree: true, characterData: true });
    const timer = setTimeout(finish, SHOW_MORE_WAIT_MS);

    try {
      showMoreBtn.click();
    } catch {
      finish();
    }

    // 同步点击回调若已直接更新 DOM（例如测试环境），立即结束等待
    const afterImmediate = (article.querySelector('[data-testid="tweetText"]')?.textContent || '').length;
    if (!article.querySelector('[data-testid="tweet-text-show-more-link"]') || afterImmediate > beforeLen + 10) {
      finish();
    }
  });
}

/**
 * 识别主推文内部嵌合的引用推文卡片（Quote Tweet）
 */
function findQuoteCard(article: Element): Element | null {
  const candidates = Array.from(article.querySelectorAll('div[role="link"], div[tabindex="0"], [data-testid="quoteTweet"]'));
  for (const card of candidates) {
    // 排除主推文自身，且必须同时包含独立的作者块与正文块
    if (card === article) continue;
    const hasUser = Boolean(card.querySelector('[data-testid="User-Name"]'));
    const hasText = Boolean(card.querySelector('[data-testid="tweetText"]'));
    if (hasUser && hasText) {
      return card;
    }
  }
  return null;
}

/**
 * 提取单个推文节点内的高清原图与视频链接（排除头像与 Emoji）
 */
function extractTweetMedia(root: Element, pageUrl: string): MediaItem[] {
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  const imgNodes = Array.from(
    root.querySelectorAll<HTMLImageElement>(
      '[data-testid="tweetPhoto"] img, [data-testid="twitterArticleReadView"] img'
    )
  );
  for (const img of imgNodes) {
    const src = img.getAttribute('src') || '';
    if (!src || src.startsWith('data:')) continue;
    if (!src.includes('pbs.twimg.com/media/') && !src.includes('pbs.twimg.com/ext_tw_video_thumb/')) {
      continue;
    }
    const upgraded = upgradeTwitterImageUrl(src);
    if (seen.has(upgraded)) continue;
    seen.add(upgraded);
    items.push({
      type: 'image',
      url: upgraded,
      alt: (img.getAttribute('alt') || '').trim().slice(0, 200) || undefined,
    });
  }

  // 检测视频播放器：记录视频封面或推文原链接（后台可通过 fxtwitter 进一步补全 MP4 直链）
  const videoPlayers = Array.from(root.querySelectorAll('[data-testid="videoPlayer"]'));
  for (const player of videoPlayers) {
    const videoEl = player.querySelector<HTMLVideoElement>('video');
    const directSrc = videoEl?.getAttribute('src') || videoEl?.querySelector('source')?.getAttribute('src') || '';
    const poster = videoEl?.getAttribute('poster') || '';

    const candidateUrl =
      directSrc && directSrc.startsWith('http')
        ? directSrc
        : poster && poster.startsWith('http')
          ? poster
          : pageUrl;

    if (candidateUrl && !seen.has(candidateUrl)) {
      seen.add(candidateUrl);
      items.push({
        type: 'video',
        url: candidateUrl,
        alt: 'X 视频',
      });
    }
  }

  return items;
}

/**
 * 精准定位当前 URL 对应的主推文 <article>
 */
function findMainTweetArticle(doc: Document, statusId: string | null): Element | null {
  const articles = Array.from(doc.querySelectorAll('article[data-testid="tweet"]'));
  if (articles.length === 0) return null;

  if (statusId) {
    // 优先命中包含 `/status/${statusId}` 时间链接的主推文
    for (const article of articles) {
      const timeLink = article.querySelector(`a[href*="/status/${statusId}"] time`);
      if (timeLink) return article;
    }
    // 次优先命中任意链接含 statusId 且不在引用卡片内的推文
    for (const article of articles) {
      const quoteCard = findQuoteCard(article);
      const links = Array.from(article.querySelectorAll(`a[href*="/status/${statusId}"]`));
      const matched = links.some((a) => !quoteCard || !quoteCard.contains(a));
      if (matched) return article;
    }
  }

  return articles[0];
}

/**
 * 解析推文发布时间（13 位毫秒时间戳）
 */
function extractPublishedAt(root: Element | Document): number | undefined {
  const timeEl = root.querySelector('time[datetime]');
  const dt = timeEl?.getAttribute('datetime');
  if (!dt) return undefined;
  const ms = Date.parse(dt);
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

/**
 * 生成简要核心推文标题（<= 26 字，去作者前缀与 URL 噪声）
 */
function buildTweetTitle(authorDisplay: string, authorHandle: string, body: string, rawDocTitle?: string): string {
  return extractConciseTitle({
    rawTitle: rawDocTitle,
    body,
    author: authorDisplay || (authorHandle ? `@${authorHandle}` : undefined),
    maxLength: 26,
  });
}

export const xExtractor: ContentExtractor = {
  id: 'x-com',
  priority: 100,

  match(url: URL, doc: Document): boolean {
    const host = url.hostname.toLowerCase();
    const isXHost = /(^|\.)(x|twitter)\.com$/.test(host);
    if (!isXHost) return false;
    return (
      Boolean(parseXStatusUrl(url.toString())) ||
      Boolean(doc.querySelector('[data-testid="twitterArticleReadView"]')) ||
      Boolean(doc.querySelector('article[data-testid="tweet"]'))
    );
  },

  async extract(ctx: ExtractContext): Promise<Partial<ClipInput> | null> {
    const { document: doc, url } = ctx;
    const parsedStatus = parseXStatusUrl(url);
    const statusId = parsedStatus?.statusId ?? null;

    // 场景 1：X Article 原生长文专栏视图
    const articleReadView = doc.querySelector('[data-testid="twitterArticleReadView"]');
    if (articleReadView) {
      const titleEl =
        doc.querySelector('[data-testid="twitter-article-title"]') ||
        articleReadView.querySelector('h1');

      const bodyRoot =
        articleReadView.querySelector('[data-testid="longformRichTextComponent"]') || articleReadView;
      const bodyMarkdown = elementToMarkdown(bodyRoot, url);

      const userBlock = doc.querySelector('[data-testid="User-Name"]');
      const { displayName, handle } = parseUserNameBlock(userBlock);
      const finalHandle = handle || (parsedStatus?.username !== 'i' ? parsedStatus?.username : '') || '';
      const author = displayName
        ? finalHandle
          ? `${displayName} (@${finalHandle})`
          : displayName
        : finalHandle
          ? `@${finalHandle}`
          : undefined;

      const mediaUrls = extractTweetMedia(articleReadView, url).slice(0, 30);
      const publishedAt = extractPublishedAt(doc);

      const explicitTitle = (titleEl?.textContent || '').trim();
      const articleTitle = explicitTitle
        ? extractConciseTitle({
            rawTitle: explicitTitle,
            isExplicitArticleTitle: true,
            maxLength: 42,
          })
        : extractConciseTitle({
            rawTitle: doc.title,
            body: bodyMarkdown,
            author: displayName || finalHandle,
            maxLength: 26,
          });

      return {
        title: articleTitle.slice(0, 300),
        url,
        platform: 'X',
        clipType: '长文',
        content: bodyMarkdown,
        author,
        mediaUrls: mediaUrls.length > 0 ? mediaUrls : undefined,
        publishedAt,
      };
    }

    // 场景 2：普通推文 / Note Tweet 长推文 / 引用推文 / 主作者串推
    const mainArticle = findMainTweetArticle(doc, statusId);
    if (!mainArticle) return null;

    // 自动展开折叠长推文
    await expandShowMoreIfNeeded(mainArticle);

    const quoteCard = findQuoteCard(mainArticle);

    // 读取主推文作者（避开引用卡片内的 User-Name）
    const mainUserNodes = Array.from(mainArticle.querySelectorAll('[data-testid="User-Name"]')).filter(
      (n) => !quoteCard || !quoteCard.contains(n)
    );
    const { displayName, handle } = parseUserNameBlock(mainUserNodes[0] || null);
    const finalHandle = handle || (parsedStatus?.username !== 'i' ? parsedStatus?.username : '') || '';
    const author = displayName
      ? finalHandle
        ? `${displayName} (@${finalHandle})`
        : displayName
      : finalHandle
        ? `@${finalHandle}`
        : undefined;

    // 提取主推文首个非引用区的 tweetText
    const mainTextNodes = Array.from(mainArticle.querySelectorAll('[data-testid="tweetText"]')).filter(
      (n) => !quoteCard || !quoteCard.contains(n)
    );
    const mainText = mainTextNodes.map((n) => extractTweetTextNode(n)).filter(Boolean).join('\n\n');

    // 提取内嵌引用推文（Quote Tweet）
    let quoteSection = '';
    if (quoteCard) {
      const qUser = parseUserNameBlock(quoteCard.querySelector('[data-testid="User-Name"]'));
      const qText = extractTweetTextNode(quoteCard.querySelector('[data-testid="tweetText"]'));
      if (qText) {
        const qLabel = qUser.handle ? `@${qUser.handle}` : qUser.displayName || '引用推文';
        const quotedLines = qText
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n');
        quoteSection = `> **引用 ${qLabel}**：\n${quotedLines}`;
      }
    }

    const contentParts: string[] = [];
    if (mainText) contentParts.push(mainText);
    if (quoteSection) contentParts.push(quoteSection);

    const allMedia: MediaItem[] = [...extractTweetMedia(mainArticle, url)];
    const seenMedia = new Set(allMedia.map((m) => m.url));

    // 自动合并紧邻主推文下方的主作者串推（Self-Thread）
    if (finalHandle) {
      const allArticles = Array.from(doc.querySelectorAll('article[data-testid="tweet"]'));
      const mainIndex = allArticles.indexOf(mainArticle);
      if (mainIndex >= 0) {
        let mergedCount = 0;
        for (let i = mainIndex + 1; i < allArticles.length && mergedCount < MAX_THREAD_TWEETS; i++) {
          const nextArticle = allArticles[i];
          const nextQuote = findQuoteCard(nextArticle);
          const nextUserNode = Array.from(nextArticle.querySelectorAll('[data-testid="User-Name"]')).find(
            (n) => !nextQuote || !nextQuote.contains(n)
          );
          const nextUser = parseUserNameBlock(nextUserNode || null);
          if (!nextUser.handle || nextUser.handle.toLowerCase() !== finalHandle.toLowerCase()) {
            // 穿插他人回复即停止串推合并
            break;
          }

          await expandShowMoreIfNeeded(nextArticle);
          const nextTextNodes = Array.from(nextArticle.querySelectorAll('[data-testid="tweetText"]')).filter(
            (n) => !nextQuote || !nextQuote.contains(n)
          );
          const nextText = nextTextNodes.map((n) => extractTweetTextNode(n)).filter(Boolean).join('\n\n');
          if (nextText) {
            contentParts.push(`---\n\n${nextText}`);
          }

          for (const media of extractTweetMedia(nextArticle, url)) {
            if (!seenMedia.has(media.url)) {
              seenMedia.add(media.url);
              allMedia.push(media);
            }
          }
          mergedCount++;
        }
      }
    }

    const fullContent = normalizeMarkdown(contentParts.join('\n\n'));
    const publishedAt = extractPublishedAt(mainArticle);
    const clipType = fullContent.length > 500 ? '长文' : '推文';
    const title = buildTweetTitle(displayName, finalHandle, mainText || fullContent, doc.title);

    return {
      title,
      url,
      platform: 'X',
      clipType,
      content: fullContent,
      author,
      mediaUrls: allMedia.length > 0 ? allMedia.slice(0, 30) : undefined,
      publishedAt,
    };
  },
};
