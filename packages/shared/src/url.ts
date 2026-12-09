// URL 规范化、链接提取与 X.com 状态 ID 解析工具

/** 需要剥离的常见追踪与分享参数 */
const TRACKING_PARAMS = new Set([
  's',
  't',
  'ref',
  'ref_src',
  'ref_url',
  'fbclid',
  'gclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'spm',
  'from',
  'isappinstalled',
  'scene',
  'subscene',
  'share_source',
  'share_medium',
  'vd_source',
  'xsec_token',
  'xsec_source',
]);

/** X / Twitter 推文链接正则（支持 x.com、twitter.com、mobile 变体与 i/web/status） */
export const X_STATUS_REGEX =
  /^https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/([^/]+)\/(?:status|statuses)\/(\d+)/i;

export const X_WEB_STATUS_REGEX =
  /^https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/i\/web\/status\/(\d+)/i;

export interface ParsedXStatus {
  /** 用户名（若来自 i/web/status 则为 'i'） */
  username: string;
  /** 推文唯一数字 ID */
  statusId: string;
}

/**
 * 将原始 URL 清洗为用于飞书精准查重的「规范链接」
 */
export function normalizeUrl(rawUrl: string): string {
  const url = new URL(rawUrl.trim());

  // 1. 统一 http 为 https
  if (url.protocol === 'http:') {
    url.protocol = 'https:';
  }

  // 2. 统一 X / Twitter 全部域名变体为 x.com
  const host = url.hostname.toLowerCase();
  if (
    host === 'twitter.com' ||
    host === 'www.twitter.com' ||
    host === 'mobile.twitter.com' ||
    host === 'mobile.x.com' ||
    host === 'www.x.com'
  ) {
    url.hostname = 'x.com';
  }

  // 3. 剥离追踪参数与 utm_* 前缀参数
  const keptParams: Array<[string, string]> = [];
  url.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) {
      return;
    }
    keptParams.push([key, value]);
  });

  // 4. 按字母序重排保留查询参数，消除顺序差异
  keptParams.sort(([a], [b]) => a.localeCompare(b));
  url.search = '';
  for (const [k, v] of keptParams) {
    url.searchParams.append(k, v);
  }

  // 5. 移除 hash 片段与非根路径末尾斜杠
  url.hash = '';
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/+$/, '');
  }

  return url.toString();
}

/**
 * 从手机 App 混合分享文案中提取首个有效 HTTP(S) URL
 */
export function extractFirstUrl(text: string): string | null {
  // 仅匹配合法 ASCII URL 字符，遇到中文字符或全角标点自动截断
  const match = text.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i);
  if (!match) return null;
  // 去除末尾可能紧邻的英文标点或右括号
  return match[0].replace(/[),.;!?]+$/, '');
}

/**
 * 解析 X.com / Twitter 推文 URL 中的用户名与 statusId
 */
export function parseXStatusUrl(rawUrl: string): ParsedXStatus | null {
  const webMatch = rawUrl.trim().match(X_WEB_STATUS_REGEX);
  if (webMatch) {
    return { username: 'i', statusId: webMatch[1] };
  }

  const match = rawUrl.trim().match(X_STATUS_REGEX);
  if (!match) return null;
  return {
    username: match[1],
    statusId: match[2],
  };
}
