// 划词选区提取器：产出独立追加（append）的划词剪藏载荷
import { detectPlatform, normalizeUrl, type ClipInput } from '@clipper/shared';
import type { ExtractContext } from './types.js';

/**
 * 读取当前页面有效划词文本
 */
export function getActiveSelectionText(doc: Document): string {
  const win = doc.defaultView;
  const sel = win?.getSelection?.();
  return (sel?.toString() || '').trim();
}

/**
 * 判断当前选区是否位于输入框或富文本编辑器内（避免干扰打字）
 */
export function isSelectionInEditable(doc: Document): boolean {
  const active = doc.activeElement as HTMLElement | null;
  if (active) {
    const tag = active.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || active.isContentEditable) {
      return true;
    }
  }
  const sel = doc.defaultView?.getSelection?.();
  const anchorNode = sel?.anchorNode;
  const anchorEl = anchorNode?.nodeType === 1 ? (anchorNode as HTMLElement) : anchorNode?.parentElement;
  if (anchorEl?.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) {
    return true;
  }
  return false;
}

/**
 * 构造划词剪藏标准 ClipInput（固定 clipType = '划词剪藏', mode = 'append'）
 */
export function extractSelectionClip(ctx: ExtractContext): ClipInput | null {
  const excerpt = (ctx.selectionText ?? getActiveSelectionText(ctx.document)).trim();
  if (excerpt.length < 2) return null;

  const pageTitle = (ctx.document.title || ctx.url).replace(/\s*\/\s*X$/i, '').trim();
  const title = `[摘录] ${pageTitle}`.slice(0, 300);

  let canonicalUrl = ctx.url;
  try {
    canonicalUrl = normalizeUrl(ctx.url);
  } catch {
    canonicalUrl = ctx.url;
  }

  const authorMeta =
    ctx.document.querySelector('meta[name="author"]')?.getAttribute('content')?.trim() ||
    ctx.document.querySelector('[data-testid="User-Name"]')?.textContent?.trim()?.slice(0, 80);

  return {
    title,
    url: ctx.url,
    canonicalUrl,
    platform: detectPlatform(ctx.url),
    clipType: '划词剪藏',
    content: '',
    excerpt: excerpt.slice(0, 20_000),
    author: authorMeta?.slice(0, 150),
    mode: 'append',
  };
}
