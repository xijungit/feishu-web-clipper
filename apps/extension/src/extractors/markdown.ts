// 轻量级 HTML -> Markdown 转换器（无重型外部依赖，适配 Readability 与 X Article 正文）

/**
 * 清理连续多余空行与首尾空白
 */
export function normalizeMarkdown(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 将相对 URL 安全转换为绝对 URL
 */
export function resolveAbsoluteUrl(href: string | null | undefined, baseUrl: string): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('data:')) {
    return null;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return null;
  }
}

function serializeInline(node: Node, baseUrl: string): string {
  if (node.nodeType === 3) {
    return (node.textContent || '').replace(/\s+/g, ' ');
  }
  if (node.nodeType !== 1) return '';

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (tag === 'script' || tag === 'style' || tag === 'noscript') return '';
  if (tag === 'br') return '\n';
  if (tag === 'img') {
    const alt = (el.getAttribute('alt') || '').trim();
    // 还原 Emoji 图片（如 X.com 的 twemoji）
    if (alt && alt.length <= 4 && !/^(image|img|photo|picture)$/i.test(alt)) {
      return alt;
    }
    return '';
  }

  const childrenText = Array.from(el.childNodes)
    .map((child) => serializeInline(child, baseUrl))
    .join('');

  if (tag === 'code') {
    const clean = childrenText.trim();
    return clean ? `\`${clean}\`` : '';
  }
  if (tag === 'strong' || tag === 'b') {
    const clean = childrenText.trim();
    return clean ? `**${clean}**` : '';
  }
  if (tag === 'em' || tag === 'i') {
    const clean = childrenText.trim();
    return clean ? `*${clean}*` : '';
  }
  if (tag === 'a') {
    const href = resolveAbsoluteUrl(el.getAttribute('href'), baseUrl);
    const label = childrenText.trim();
    if (!href) return label;
    if (!label || label === href) return href;
    return `[${label}](${href})`;
  }

  return childrenText;
}

function serializeBlock(node: Node, baseUrl: string, listDepth = 0): string {
  if (node.nodeType === 3) {
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    return text;
  }
  if (node.nodeType !== 1) return '';

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg' || tag === 'button') {
    return '';
  }

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const text = serializeInline(el, baseUrl).trim();
    return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : '';
  }

  if (tag === 'pre') {
    const codeText = (el.textContent || '').replace(/\r\n/g, '\n').trim();
    return codeText ? `\n\n\`\`\`\n${codeText}\n\`\`\`\n\n` : '';
  }

  if (tag === 'blockquote') {
    const inner = Array.from(el.childNodes)
      .map((child) => serializeBlock(child, baseUrl, listDepth))
      .join('\n')
      .trim();
    if (!inner) return '';
    const quoted = inner
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    return `\n\n${quoted}\n\n`;
  }

  if (tag === 'ul' || tag === 'ol') {
    const isOrdered = tag === 'ol';
    const items = Array.from(el.children)
      .filter((child) => child.tagName.toLowerCase() === 'li')
      .map((li, index) => {
        const prefix = `${'  '.repeat(listDepth)}${isOrdered ? `${index + 1}. ` : '- '}`;
        const text = serializeInline(li, baseUrl).trim();
        return text ? `${prefix}${text}` : '';
      })
      .filter(Boolean);
    return items.length > 0 ? `\n\n${items.join('\n')}\n\n` : '';
  }

  if (tag === 'hr') {
    return '\n\n---\n\n';
  }

  if (tag === 'p' || tag === 'figcaption') {
    const text = serializeInline(el, baseUrl).trim();
    return text ? `\n\n${text}\n\n` : '';
  }

  if (tag === 'section' || tag === 'article' || tag === 'div' || tag === 'main') {
    const hasBlockChild = Array.from(el.children).some((child) =>
      /^(p|div|section|article|h[1-6]|ul|ol|pre|blockquote|hr|figure|table)$/i.test(child.tagName)
    );
    if (!hasBlockChild) {
      const text = serializeInline(el, baseUrl).trim();
      return text ? `\n\n${text}\n\n` : '';
    }
    return Array.from(el.childNodes)
      .map((child) => serializeBlock(child, baseUrl, listDepth))
      .join('\n');
  }

  return serializeInline(el, baseUrl);
}

/**
 * 将给定 HTML 节点或 HTML 字符串转换为整洁 Markdown 文本
 */
export function elementToMarkdown(root: Element, baseUrl: string): string {
  const raw = Array.from(root.childNodes)
    .map((child) => serializeBlock(child, baseUrl))
    .join('\n');
  return normalizeMarkdown(raw);
}

/**
 * 将 HTML 字符串解析并转换为 Markdown 文本
 */
export function htmlToMarkdown(html: string, baseUrl: string, doc: Document): string {
  const container = doc.createElement('div');
  container.innerHTML = html;
  return elementToMarkdown(container, baseUrl);
}
