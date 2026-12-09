// 可扩展 ExtractorRegistry 抓取调度中心
import {
  detectPlatform,
  extractConciseTitle,
  inferDefaultClipType,
  normalizeUrl,
  type ClipInput,
} from '@clipper/shared';
import { douyinExtractor } from './douyin-extractor.js';
import { readabilityExtractor } from './readability.js';
import { extractSelectionClip } from './selection.js';
import type { ContentExtractor, ExtractContext } from './types.js';
import { xExtractor } from './x-extractor.js';

/**
 * 终极兜底提取器：当所有专项与 Readability 均无正文时，回退页面标题与 og:description
 */
function buildMetaFallback(ctx: ExtractContext): ClipInput {
  const { document: doc, url } = ctx;
  const rawTitle =
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
    doc.title ||
    url;

  const description =
    doc.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim() ||
    doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ||
    '';

  const platform = detectPlatform(url);
  const title = extractConciseTitle({
    rawTitle,
    body: description,
    fallbackUrl: url,
    isExplicitArticleTitle: platform !== 'X',
    maxLength: platform === 'X' ? 26 : 42,
  });

  const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content')?.trim();
  const author =
    doc.querySelector('meta[name="author"]')?.getAttribute('content')?.trim() ||
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim();

  let canonicalUrl = url;
  try {
    canonicalUrl = normalizeUrl(url);
  } catch {
    canonicalUrl = url;
  }

  return {
    title: title || url,
    url,
    canonicalUrl,
    platform,
    clipType: inferDefaultClipType(url, platform),
    content: description,
    author: author?.slice(0, 150),
    mediaUrls:
      ogImage && /^https?:\/\//i.test(ogImage)
        ? [{ type: 'image', url: ogImage, alt: '页面封面' }]
        : undefined,
    mode: 'auto',
  };
}

export class ExtractorRegistry {
  private extractors: ContentExtractor[] = [];

  register(extractor: ContentExtractor): this {
    this.extractors.push(extractor);
    this.extractors.sort((a, b) => b.priority - a.priority);
    return this;
  }

  async extract(ctx: ExtractContext): Promise<ClipInput> {
    // 1. 若明确要求划词剪藏模式且存在有效选区，优先走划词提取器
    if (ctx.preferSelection) {
      const selectionClip = extractSelectionClip(ctx);
      if (selectionClip) {
        return selectionClip;
      }
    }

    // 2. 按优先级依次尝试已注册站点/通用提取器
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(ctx.url);
    } catch {
      return buildMetaFallback(ctx);
    }

    for (const extractor of this.extractors) {
      try {
        if (!extractor.match(parsedUrl, ctx.document)) continue;
        const partial = await extractor.extract(ctx);
        if (partial && (partial.content?.trim() || partial.title?.trim())) {
          const fallback = buildMetaFallback(ctx);
          const mergedUrl = partial.url || ctx.url;
          let canonicalUrl = partial.canonicalUrl || mergedUrl;
          try {
            canonicalUrl = normalizeUrl(mergedUrl);
          } catch {
            // 保留原始链接
          }
          return {
            ...fallback,
            ...partial,
            url: mergedUrl,
            canonicalUrl,
            platform: partial.platform ?? detectPlatform(mergedUrl),
            mode: partial.mode ?? 'auto',
          };
        }
      } catch (err) {
        console.warn(`[FeishuClipper] 提取器 ${extractor.id} 执行异常，尝试下一级:`, err);
      }
    }

    // 3. 全部未命中则降级为 Meta 兜底
    return buildMetaFallback(ctx);
  }
}

/** 默认全局提取器注册表（未来新增公众号/小红书/GitHub 专项提取器直接在此注册即可） */
export const defaultExtractorRegistry = new ExtractorRegistry()
  .register(xExtractor)
  .register(douyinExtractor)
  .register(readabilityExtractor);
