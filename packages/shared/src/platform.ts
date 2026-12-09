// 根据 URL 自动识别内容来源平台
import type { Platform } from './schema.js';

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
    return '网页';
  } catch {
    return '其他';
  }
}
