// URL 规范化、链接抽取与来源平台识别单元测试
import { describe, expect, it } from 'vitest';
import {
  detectPlatform,
  extractFirstUrl,
  inferDefaultClipType,
  normalizeUrl,
  parseDouyinUrl,
  parseXStatusUrl,
  parseXiaohongshuUrl,
} from '../src/index.js';

describe('normalizeUrl', () => {
  it('能将 twitter.com 与 X 分享参数统一清洗为规范链接', () => {
    const shareUrl = 'https://x.com/0xmomonifty/status/2127638310596325747?s=46&t=xyz123';
    const legacyUrl = 'http://mobile.twitter.com/0xmomonifty/status/2127638310596325747/?utm_source=wechat#top';
    const expected = 'https://x.com/0xmomonifty/status/2127638310596325747';

    expect(normalizeUrl(shareUrl)).toBe(expected);
    expect(normalizeUrl(legacyUrl)).toBe(expected);
  });

  it('保留非追踪查询参数并按字母序稳定排序', () => {
    const a = normalizeUrl('https://example.com/article?b=2&utm_medium=social&a=1&fbclid=999');
    const b = normalizeUrl('https://example.com/article/?a=1&b=2&spm=1001');
    expect(a).toBe('https://example.com/article?a=1&b=2');
    expect(b).toBe('https://example.com/article?a=1&b=2');
  });

  it('能将抖音多种链接变体（video/share/modal_id）与小红书链接规范化', () => {
    expect(
      normalizeUrl('https://www.iesdouyin.com/share/video/7456123456789012345/?mid=123&u_code=456')
    ).toBe('https://www.douyin.com/video/7456123456789012345');

    expect(
      normalizeUrl('https://www.douyin.com/discover?modal_id=7456123456789012345&tab=recommend')
    ).toBe('https://www.douyin.com/video/7456123456789012345');

    expect(
      normalizeUrl('https://www.douyin.com/note/7456123456789099999?app_platform=android')
    ).toBe('https://www.douyin.com/note/7456123456789099999');

    expect(
      normalizeUrl(
        'https://www.xiaohongshu.com/discovery/item/674123456789abcdef123456?xsec_token=abc&xsec_source=pc_feed'
      )
    ).toBe('https://www.xiaohongshu.com/explore/674123456789abcdef123456');
  });
});

describe('parseDouyinUrl 与 parseXiaohongshuUrl', () => {
  it('能提取抖音与小红书作品 ID', () => {
    expect(parseDouyinUrl('https://www.douyin.com/video/7456123456789012345')).toEqual({
      kind: 'video',
      itemId: '7456123456789012345',
    });
    expect(parseDouyinUrl('https://www.douyin.com/jingxuan?modal_id=7456123456789012345')).toEqual({
      kind: 'video',
      itemId: '7456123456789012345',
    });
    expect(
      parseXiaohongshuUrl('https://www.xiaohongshu.com/explore/674123456789abcdef123456')
    ).toEqual({
      noteId: '674123456789abcdef123456',
    });
  });
});

describe('extractFirstUrl', () => {
  it('能从小红书/微信/X 混合分享文案中准确抽离链接并去除末尾中文标点', () => {
    const shareText = '快来看看这篇干货！https://x.com/0xmomonifty/status/2127638310596325747?s=46）太强了';
    expect(extractFirstUrl(shareText)).toBe('https://x.com/0xmomonifty/status/2127638310596325747?s=46');
  });

  it('无链接时返回 null', () => {
    expect(extractFirstUrl('一段不含网址的纯文本摘录')).toBeNull();
  });
});

describe('parseXStatusUrl', () => {
  it('正确解析普通 X 推文与 i/web/status 链接', () => {
    expect(parseXStatusUrl('https://x.com/0xmomonifty/status/2127638310596325747?s=20')).toEqual({
      username: '0xmomonifty',
      statusId: '2127638310596325747',
    });

    expect(parseXStatusUrl('https://twitter.com/i/web/status/1234567890')).toEqual({
      username: 'i',
      statusId: '1234567890',
    });

    expect(parseXStatusUrl('https://github.com/openai/openai-node')).toBeNull();
  });
});

describe('detectPlatform 与 inferDefaultClipType', () => {
  it('能准确识别各主流平台（含抖音与各视频源类型推断）', () => {
    expect(detectPlatform('https://x.com/0xmomonifty/status/2127638310596325747')).toBe('X');
    expect(detectPlatform('https://twitter.com/user/status/1')).toBe('X');
    expect(detectPlatform('https://mp.weixin.qq.com/s/abcdef')).toBe('公众号');
    expect(detectPlatform('https://github.com/wxt-dev/wxt')).toBe('GitHub');
    expect(detectPlatform('https://www.xiaohongshu.com/explore/12345')).toBe('小红书');
    expect(detectPlatform('https://v.douyin.com/iRNBxxxx/')).toBe('抖音');
    expect(detectPlatform('https://www.iesdouyin.com/share/video/7456123456')).toBe('抖音');
    expect(detectPlatform('https://ruanyifeng.com/blog/')).toBe('网页');
    expect(detectPlatform('not-a-valid-url')).toBe('其他');

    expect(inferDefaultClipType('https://v.douyin.com/iRNBxxxx/')).toBe('视频');
    expect(inferDefaultClipType('https://www.douyin.com/note/7456123456')).toBe('长文');
    expect(inferDefaultClipType('https://b23.tv/abc123')).toBe('视频');
    expect(inferDefaultClipType('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('视频');
    expect(inferDefaultClipType('https://x.com/user/status/1')).toBe('推文');
  });
});
