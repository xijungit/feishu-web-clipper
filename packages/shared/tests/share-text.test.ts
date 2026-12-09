// 分享口令清洗、短链 302 还原与反爬降级单元测试
import { describe, expect, it, vi } from 'vitest';
import { parseShareText, resolveShareInput } from '../src/index.js';

describe('parseShareText 口令与链接解析', () => {
  it('能清洗抖音 App 分享口令并提取作者、话题、干净标题与短链', () => {
    const share =
      '8.74 复制打开抖音，看看【AI架构师老张的作品】如何用本地模型跑通工作流全流程拆解 #AI工具 #效率神器 https://v.douyin.com/iRNBxxxx/ 01/25 g@b.At Rkp:/';

    const parsed = parseShareText(share);
    expect(parsed.url).toBe('https://v.douyin.com/iRNBxxxx/');
    expect(parsed.platform).toBe('抖音');
    expect(parsed.author).toBe('AI架构师老张');
    expect(parsed.hashtags).toEqual(['AI工具', '效率神器']);
    expect(parsed.title).toContain('如何用本地模型跑通工作流全流程拆解');
    expect(parsed.title).not.toContain('复制打开抖音');
  });

  it('能清洗小红书 App 复制链接口令并提取作者、标题与 xhslink 短链', () => {
    const share =
      '65 英英发布了一篇小红书笔记，快来看吧！ 😆 abc123 😆 你越日更越没流量，因为账号权重太低 http://xhslink.com/a/xyz987 复制本条信息，打开【小红书】App查看精彩内容！';

    const parsed = parseShareText(share);
    expect(parsed.url).toBe('http://xhslink.com/a/xyz987');
    expect(parsed.platform).toBe('小红书');
    expect(parsed.author).toBe('英英');
    expect(parsed.title).toContain('你越日更越没流量');
    expect(parsed.title).not.toContain('复制本条信息');
  });
});

describe('resolveShareInput 短链 302 还原与反爬降级', () => {
  it('能跟随抖音短链 302 还原规范视频地址，并抽取页面标题与封面图', async () => {
    const mockFetch = vi.fn<typeof fetch>(async () => {
      const resp = new Response(
        `<!doctype html><html><head>
          <meta property="og:title" content="三分钟看懂智能体编排底层逻辑 - 抖音" />
          <meta property="og:description" content="完整拆解多智能体编排与状态持久化。" />
          <meta property="og:image" content="https://p3-sign.douyinpic.com/cover.jpg" />
        </head><body></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
      Object.defineProperty(resp, 'url', {
        value: 'https://www.iesdouyin.com/share/video/7456123456789012345/?mid=999&u_code=abc',
      });
      return resp;
    });

    const result = await resolveShareInput(
      '4.89 复制打开抖音，看看【阿哲的作品】 https://v.douyin.com/iRNBxxxx/ 01/25 g@b.At Rkp:/',
      { fetchImpl: mockFetch }
    );

    expect(result.fetchedMeta).toBe(true);
    expect(result.clip.platform).toBe('抖音');
    expect(result.clip.clipType).toBe('视频');
    expect(result.clip.url).toBe('https://www.douyin.com/video/7456123456789012345');
    expect(result.clip.canonicalUrl).toBe('https://www.douyin.com/video/7456123456789012345');
    expect(result.clip.title).toBe('三分钟看懂智能体编排底层逻辑');
    expect(result.clip.author).toBe('阿哲');
    expect(result.clip.mediaUrls).toEqual(
      expect.arrayContaining([
        { type: 'image', url: 'https://p3-sign.douyinpic.com/cover.jpg', alt: '视频封面' },
        {
          type: 'video',
          url: 'https://www.douyin.com/video/7456123456789012345',
          alt: '抖音 视频源',
        },
      ])
    );
  });

  it('小红书短链还原后，原文链接保留 xsec_token 以便直达，规范链接剔除 token 稳定去重', async () => {
    const fullUrl =
      'https://www.xiaohongshu.com/discovery/item/674123456789abcdef123456?xsec_token=TOKEN_123&xsec_source=app';
    const mockFetch = vi.fn<typeof fetch>(async () => {
      const resp = new Response(
        `<!doctype html><html><head><title>安全验证</title></head><body>请完成安全验证</body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
      Object.defineProperty(resp, 'url', { value: fullUrl });
      return resp;
    });

    const result = await resolveShareInput(
      '65 英英发布了一篇小红书笔记，快来看吧！ 😆 abc 😆 账号权重起号指南 http://xhslink.com/a/xyz987 复制本条信息，打开【小红书】App查看精彩内容！',
      { fetchImpl: mockFetch }
    );

    // 遇到「安全验证」占位标题时，不被覆盖，优雅降级使用口令里的真实标题
    expect(result.clip.platform).toBe('小红书');
    expect(result.clip.title).toContain('账号权重起号指南');
    expect(result.clip.url).toBe(fullUrl);
    expect(result.clip.canonicalUrl).toBe(
      'https://www.xiaohongshu.com/explore/674123456789abcdef123456'
    );
  });

  it('短链请求超时或网络异常时，依然降级返回可用 ClipInput 不阻塞收藏', async () => {
    const mockFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('Network timeout');
    });

    const result = await resolveShareInput(
      '8.74 复制打开抖音，看看【测试作者的作品】离线也能存下视频地址 https://v.douyin.com/offline123/',
      { fetchImpl: mockFetch }
    );

    expect(result.fetchedMeta).toBe(false);
    expect(result.clip.platform).toBe('抖音');
    expect(result.clip.clipType).toBe('视频');
    expect(result.clip.url).toBe('https://v.douyin.com/offline123/');
    expect(result.clip.title).toContain('离线也能存下视频地址');
  });
});
