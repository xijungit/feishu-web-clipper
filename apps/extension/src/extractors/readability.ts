// 通用网页文章正文提取器（基于 @mozilla/readability + 元数据补全）
import { Readability } from '@mozilla/readability';
import { detectPlatform, type ClipInput, type MediaItem } from '@clipper/shared';
import { htmlToMarkdown, resolveAbsoluteUrl } from './markdown.js';
import type { ContentExtractor, ExtractContext } from './types.js';

const MAX_IMAGES = 20;

function getMetaContent(doc: Document, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const el = doc.querySelector(selector);
    const content = el?.getAttribute('content')?.trim();
    if (content) return content;
  }
  return undefined;
}

/**
 * 从页面 Meta 与 JSON-LD 中提取发布时间（13 位毫秒时间戳）
 */
function extractPagePublishedAt(doc: Document): number | undefined {
  const metaDate = getMetaContent(doc, [
    'meta[property="article:published_time"]',
    'meta[name="publishdate"]',
    'meta[name="pubdate"]',
    'meta[itemprop="datePublished"]',
  ]);
  if (metaDate) {
    const ms = Date.parse(metaDate);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }

  // 检查 JSON-LD 结构化数据
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  for (const script of scripts) {
    try {
      const json = JSON.parse(script.textContent || '');
      const candidates = Array.isArray(json) ? json : [json];
      for (const item of candidates) {
        const dateStr = item?.datePublished || item?.dateCreated;
        if (typeof dateStr === 'string') {
          const ms = Date.parse(dateStr);
          if (Number.isFinite(ms) && ms > 0) return ms;
        }
      }
    } catch {
      // 忽略格式不规范的 JSON-LD
    }
  }

  const timeEl = doc.querySelector('time[datetime]');
  const dt = timeEl?.getAttribute('datetime');
  if (dt) {
    const ms = Date.parse(dt);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }

  return undefined;
}

/**
 * 从正文 HTML 提取前 20 张有效图片 URL（过滤 Base64 与极小装饰图标）
 */
function extractArticleImages(articleHtml: string, baseUrl: string, doc: Document): MediaItem[] {
  const container = doc.createElement('div');
  container.innerHTML = articleHtml;
  const items: MediaItem[] = [];
  const seen = new Set<string>();

  for (const img of Array.from(container.querySelectorAll('img'))) {
    if (items.length >= MAX_IMAGES) break;
    const rawSrc =
      img.getAttribute('data-src') ||
      img.getAttribute('data-original') ||
      img.getAttribute('src') ||
      '';
    const absUrl = resolveAbsoluteUrl(rawSrc, baseUrl);
    if (!absUrl || seen.has(absUrl)) continue;

    // 过滤明确标注的小图标/像素跟踪图
    const widthAttr = Number(img.getAttribute('width') || 0);
    const heightAttr = Number(img.getAttribute('height') || 0);
    if ((widthAttr > 0 && widthAttr < 40) || (heightAttr > 0 && heightAttr < 40)) {
      continue;
    }

    seen.add(absUrl);
    items.push({
      type: 'image',
      url: absUrl,
      alt: (img.getAttribute('alt') || '').trim().slice(0, 200) || undefined,
    });
  }

  if (items.length === 0) {
    const ogImage = getMetaContent(doc, [
      'meta[property="og:image"]',
      'meta[name="twitter:image"]',
    ]);
    const absOg = resolveAbsoluteUrl(ogImage, baseUrl);
    if (absOg) {
      items.push({ type: 'image', url: absOg, alt: '文章封面' });
    }
  }

  return items;
}

export const readabilityExtractor: ContentExtractor = {
  id: 'readability',
  priority: 10,

  match(): boolean {
    return true;
  },

  async extract(ctx: ExtractContext): Promise<Partial<ClipInput> | null> {
    const { document: doc, url } = ctx;
    // 安全克隆 DOM，绝不修改或破坏原网页视图
    const clonedDoc = doc.cloneNode(true) as Document;
    let parsed: ReturnType<Readability['parse']> = null;

    try {
      parsed = new Readability(clonedDoc).parse();
    } catch {
      return null;
    }

    if (!parsed || (!parsed.content && !parsed.textContent?.trim())) {
      return null;
    }

    const markdown = parsed.content
      ? htmlToMarkdown(parsed.content, url, doc)
      : (parsed.textContent || '').trim();

    if (!markdown) return null;

    const title = (parsed.title || doc.title || url).trim().slice(0, 300);
    const author =
      parsed.byline?.trim() ||
      getMetaContent(doc, [
        'meta[name="author"]',
        'meta[property="article:author"]',
        'meta[property="og:site_name"]',
      ]);

    const publishedAt = extractPagePublishedAt(doc);
    const mediaUrls = parsed.content ? extractArticleImages(parsed.content, url, doc) : [];

    return {
      title,
      url,
      platform: detectPlatform(url),
      clipType: '长文',
      content: markdown,
      author: author?.slice(0, 150),
      mediaUrls: mediaUrls.length > 0 ? mediaUrls : undefined,
      publishedAt,
    };
  },
};
