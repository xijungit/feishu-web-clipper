// URL 规范化、链接提取与主流平台 ID 解析工具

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
  // 抖音与小红书常见分享追踪参数
  'app_platform',
  'app_version',
  'share_from_user_hidden',
  'xhsshare',
  'author_share',
  'apptime',
  'share_id',
  'share_link_id',
  'mid',
  'u_code',
  'did',
  'iid',
  'with_sec_did',
  'timestamp',
  'sec_uid',
  'enter_from',
  'previous_page',
  'extra_params',
  'from_ssr',
  'tt_from',
  'ug_source',
  'u_id',
  'c_id',
  'mstoken',
]);

/** 短链主机名集合（需要通过 HTTP 重定向还原为长链以实现精准去重） */
const SHORT_URL_HOSTS = new Set([
  'v.douyin.com',
  'xhslink.com',
  'b23.tv',
  't.co',
  'youtu.be',
  'v.kuaishou.com',
  'dwz.cn',
  'url.cn',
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

export interface ParsedDouyinItem {
  /** 作品类型：video=视频, note=图文笔记 */
  kind: 'video' | 'note';
  /** 抖音作品数字 ID */
  itemId: string;
}

export interface ParsedXiaohongshuNote {
  /** 小红书笔记 ID */
  noteId: string;
}

/**
 * 解析抖音视频或图文作品链接中的 itemId（支持 /video/{id}、/share/video/{id}、/note/{id} 与 ?modal_id={id}）
 */
export function parseDouyinUrl(rawUrl: string): ParsedDouyinItem | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    const isDouyin =
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com');
    if (!isDouyin) return null;

    const pathMatch = parsed.pathname.match(/\/(?:share\/)?(video|note)\/(\d+)/i);
    if (pathMatch) {
      return {
        kind: pathMatch[1].toLowerCase() as 'video' | 'note',
        itemId: pathMatch[2],
      };
    }

    const modalId = parsed.searchParams.get('modal_id');
    if (modalId && /^\d+$/.test(modalId.trim())) {
      return {
        kind: 'video',
        itemId: modalId.trim(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 解析小红书笔记链接中的 noteId（支持 /explore/{id}、/discovery/item/{id}、/user/profile/{uid}/{id}）
 */
export function parseXiaohongshuUrl(rawUrl: string): ParsedXiaohongshuNote | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== 'xiaohongshu.com' && !host.endsWith('.xiaohongshu.com')) {
      return null;
    }

    const match = parsed.pathname.match(
      /\/(?:explore|discovery\/item|user\/profile\/[A-Za-z0-9]+)\/([A-Za-z0-9]{16,32})/i
    );
    if (!match) return null;
    return { noteId: match[1] };
  } catch {
    return null;
  }
}

/**
 * 判断链接是否属于常见短链域名
 */
export function isShortShareUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    return SHORT_URL_HOSTS.has(host);
  } catch {
    return false;
  }
}

/**
 * 将原始 URL 清洗为用于飞书精准查重的「规范链接」
 */
export function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const douyin = parseDouyinUrl(trimmed);
  if (douyin) {
    return `https://www.douyin.com/${douyin.kind}/${douyin.itemId}`;
  }

  const xhs = parseXiaohongshuUrl(trimmed);
  if (xhs) {
    return `https://www.xiaohongshu.com/explore/${xhs.noteId}`;
  }

  const url = new URL(trimmed);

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
