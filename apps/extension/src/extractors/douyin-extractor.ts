// 抖音网页版专项提取器：识别视频/图文 ID（含 modal_id），自动归类为「抖音 + 视频」地址源
import { extractConciseTitle, parseDouyinUrl, type ClipInput, type MediaItem } from '@clipper/shared';
import type { ContentExtractor, ExtractContext } from './types.js';

function cleanDouyinDocTitle(raw: string): string {
  return raw
    .replace(/\s*[-–|｜]\s*(?:抖音|抖音短视频|记录美好生活).*$/i, '')
    .trim();
}

export const douyinExtractor: ContentExtractor = {
  id: 'douyin',
  priority: 95,

  match(url: URL): boolean {
    const host = url.hostname.toLowerCase();
    return (
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com')
    );
  },

  async extract(ctx: ExtractContext): Promise<Partial<ClipInput> | null> {
    const { document: doc, url } = ctx;
    const parsed = parseDouyinUrl(url);

    // 若当前网址包含视频 ID 或 modal_id，规范化为标准视频源网址
    const canonicalSourceUrl = parsed
      ? `https://www.douyin.com/${parsed.kind}/${parsed.itemId}`
      : url;

    const clipType = parsed?.kind === 'note' ? '长文' : '视频';

    const videoDesc =
      doc.querySelector('[data-e2e="video-desc"]')?.textContent?.trim() ||
      doc.querySelector('h1')?.textContent?.trim() ||
      doc.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim() ||
      '';

    const rawTitle =
      doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
      cleanDouyinDocTitle(doc.title || '') ||
      videoDesc;

    const author =
      doc.querySelector('[data-e2e="video-author-name"]')?.textContent?.trim() ||
      doc.querySelector('meta[name="author"]')?.getAttribute('content')?.trim() ||
      undefined;

    const title = extractConciseTitle({
      rawTitle: cleanDouyinDocTitle(rawTitle || ''),
      body: videoDesc,
      author,
      fallbackUrl: canonicalSourceUrl,
      isExplicitArticleTitle: Boolean(rawTitle),
      maxLength: 38,
    });

    const mediaUrls: MediaItem[] = [];
    const coverImg =
      doc.querySelector('meta[property="og:image"]')?.getAttribute('content')?.trim() ||
      doc.querySelector('video')?.getAttribute('poster')?.trim();
    if (coverImg && /^https?:\/\//i.test(coverImg)) {
      mediaUrls.push({ type: 'image', url: coverImg, alt: '抖音封面' });
    }
    if (clipType === '视频') {
      mediaUrls.push({ type: 'video', url: canonicalSourceUrl, alt: '抖音视频源' });
    }

    return {
      title: title || canonicalSourceUrl,
      url: canonicalSourceUrl,
      canonicalUrl: canonicalSourceUrl,
      platform: '抖音',
      clipType,
      content: videoDesc || rawTitle || '',
      author: author?.slice(0, 150),
      mediaUrls: mediaUrls.length > 0 ? mediaUrls : undefined,
      mode: 'auto',
    };
  },
};
