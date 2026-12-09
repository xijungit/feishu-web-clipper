// 根据 URL 自动识别内容来源平台与默认收藏类型
import type { ClipType, Platform } from './schema.js';

/** 常见视频页面 / 短链正则（用于自动归类为「视频」地址源） */
const VIDEO_URL_REGEX =
  /^https?:\/\/(?:(?:www|m|v|jingxuan|iesdouyin)\.)?(?:douyin\.com|iesdouyin\.com|b23\.tv|bilibili\.com\/video|youtube\.com\/(?:watch|shorts)|youtu\.be|kuaishou\.com|v\.kuaishou\.com|tiktok\.com\/@[^/]+\/video)/i;

/**
 * 根据链接域名自动推断飞书「来源平台」单选值
 */
export function detectPlatform(rawUrl: string): Platform {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (/(^|\.)(x|twitter)\.com$/.test(host)) return 'X';
    if (host === 'mp.weixin.qq.com') return '公众号';
    if (host === 'github.com' || host.endsWith('.github.com')) return 'GitHub';
    if (host === 'www.xiaohongshu.com' || host === 'xiaohongshu.com' || host === 'xhslink.com') {
      return '小红书';
    }
    if (
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com')
    ) {
      return '抖音';
    }
    return '网页';
  } catch {
    return '其他';
  }
}

/**
 * 根据 URL 与平台自动推断默认「收藏类型」（视频平台或视频链接自动标记为「视频」）
 */
export function inferDefaultClipType(rawUrl: string, platform?: Platform): ClipType {
  const resolvedPlatform = platform ?? detectPlatform(rawUrl);
  if (resolvedPlatform === 'X') {
    return '推文';
  }
  try {
    const parsed = new URL(rawUrl);
    const path = parsed.pathname.toLowerCase();
    if (resolvedPlatform === '抖音') {
      // 抖音图文笔记路径为 /note/，其余默认按视频地址源收藏
      if (path.includes('/note/') && !parsed.searchParams.get('modal_id')) {
        return '长文';
      }
      return '视频';
    }
    if (VIDEO_URL_REGEX.test(rawUrl)) {
      return '视频';
    }
  } catch {
    // 忽略非法 URL，回退默认长文
  }
  return '长文';
}
