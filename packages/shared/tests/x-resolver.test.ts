// X.com 三级降级解析器单元测试（fxtwitter -> vxtwitter -> Syndication）
import { describe, expect, it, vi } from 'vitest';
import { computeSyndicationToken, resolveXPost } from '../src/index.js';

const SAMPLE_URL = 'https://x.com/0xmomonifty/status/2127638310596325747?s=46';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('resolveXPost', () => {
  it('L1 优先使用 fxtwitter 解析 X Article 长文、引用推文与高清媒体', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      expect(url).toBe('https://api.fxtwitter.com/0xmomonifty/status/2127638310596325747');
      return jsonResponse({
        code: 200,
        tweet: {
          text: '',
          author: { name: 'MomoNifty', screen_name: '0xmomonifty' },
          created_timestamp: 1735689600,
          article: {
            title: '深度拆解行业周期',
            content: {
              blocks: [{ text: '第一段深度分析。' }, { text: '第二段核心结论。' }],
            },
            cover_media: {
              media_info: { original_img_url: 'https://pbs.twimg.com/media/cover.jpg' },
            },
          },
          quote: {
            author: { screen_name: 'vitalik' },
            text: '被引用推文观点',
          },
          media: {
            photos: [{ url: 'https://pbs.twimg.com/media/p1.jpg' }],
            videos: [{ url: 'https://video.twimg.com/v1.mp4' }],
          },
        },
      });
    });

    const result = await resolveXPost(SAMPLE_URL, { fetchImpl: mockFetch });
    expect(result).not.toBeNull();
    expect(result!.resolveSource).toBe('fxtwitter');
    expect(result!.payload.title).toBe('深度拆解行业周期');
    expect(result!.payload.clipType).toBe('长文');
    expect(result!.payload.author).toBe('MomoNifty (@0xmomonifty)');
    expect(result!.payload.content).toContain('第一段深度分析。');
    expect(result!.payload.content).toContain('引用 @vitalik');
    expect(result!.payload.publishedAt).toBe(1735689600 * 1000);
    expect(result!.payload.mediaUrls).toHaveLength(3);
  });

  it('当 L1 失败时自动降级到 L2 vxtwitter', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('api.fxtwitter.com')) {
        return new Response('Upstream error', { status: 502 });
      }
      if (url.includes('api.vxtwitter.com')) {
        return jsonResponse({
          text: '来自 vxtwitter 的兜底推文正文',
          user_name: 'MomoNifty',
          user_screen_name: '0xmomonifty',
          date_epoch: 1735689600,
          media_extended: [{ type: 'image', url: 'https://pbs.twimg.com/media/vx1.jpg' }],
        });
      }
      throw new Error(`未预期请求: ${url}`);
    });

    const result = await resolveXPost(SAMPLE_URL, { fetchImpl: mockFetch });
    expect(result?.resolveSource).toBe('vxtwitter');
    expect(result?.payload.content).toBe('来自 vxtwitter 的兜底推文正文');
    expect(result?.payload.mediaUrls).toEqual([
      { type: 'image', url: 'https://pbs.twimg.com/media/vx1.jpg' },
    ]);
  });

  it('当 L1 与 L2 均失败时自动降级到 L3 Syndication 并选取最高码率 MP4', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('api.fxtwitter.com') || url.includes('api.vxtwitter.com')) {
        throw new Error('network failed');
      }
      if (url.includes('cdn.syndication.twimg.com')) {
        return jsonResponse({
          text: '来自 Syndication 的正文',
          user: { name: 'MomoNifty', screen_name: '0xmomonifty' },
          created_at: '2026-01-01T00:00:00.000Z',
          video: {
            variants: [
              { type: 'video/mp4', bitrate: 832000, src: 'https://video.twimg.com/low.mp4' },
              { type: 'video/mp4', bitrate: 2176000, src: 'https://video.twimg.com/high.mp4' },
            ],
          },
        });
      }
      throw new Error(`未预期请求: ${url}`);
    });

    expect(computeSyndicationToken('2127638310596325747')).toBeTruthy();
    const result = await resolveXPost(SAMPLE_URL, { fetchImpl: mockFetch });
    expect(result?.resolveSource).toBe('syndication');
    expect(result?.payload.mediaUrls).toEqual([
      { type: 'video', url: 'https://video.twimg.com/high.mp4' },
    ]);
  });
});
