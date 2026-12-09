// 抓取引擎单元测试（X.com 深度解析 + Readability 通用正文 + 划词剪藏）
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { defaultExtractorRegistry } from '../src/extractors/registry.js';
import { upgradeTwitterImageUrl, xExtractor } from '../src/extractors/x-extractor.js';

function createDom(html: string, url: string) {
  const win = new Window({ url });
  win.document.write(html);
  win.document.close();
  return win.document as unknown as Document;
}

describe('xExtractor 深度 DOM 提取', () => {
  it('精准定位主推文、还原 Emoji、升级高清原图并跳过父推文', async () => {
    const url = 'https://x.com/0xmomonifty/status/2127638310596325747';
    const doc = createDom(
      `<!doctype html><html><head><title>Momo on X</title></head><body>
        <article data-testid="tweet">
          <div data-testid="User-Name"><span>Other</span><span>@someone</span></div>
          <a href="/someone/status/1111111111"><time datetime="2026-01-01T00:00:00.000Z">Jan 1</time></a>
          <div data-testid="tweetText">这是上方父推文，不应被误抓</div>
        </article>
        <article data-testid="tweet">
          <div data-testid="User-Name"><span>Momo Nifty</span><span>@0xmomonifty</span></div>
          <a href="/0xmomonifty/status/2127638310596325747"><time datetime="2026-06-15T12:00:00.000Z">Jun 15</time></a>
          <div data-testid="tweetText">主推文核心观点 <img alt="🔥" src="https://abs.twimg.com/emoji.svg" /> 值得收藏！</div>
          <div data-testid="tweetPhoto">
            <img src="https://pbs.twimg.com/media/Abc123?format=jpg&name=small" alt="配图1" />
          </div>
        </article>
      </body></html>`,
      url
    );

    const result = await xExtractor.extract({ document: doc, url });
    expect(result).not.toBeNull();
    expect(result?.platform).toBe('X');
    expect(result?.clipType).toBe('推文');
    expect(result?.author).toBe('Momo Nifty (@0xmomonifty)');
    expect(result?.content).toContain('主推文核心观点 🔥 值得收藏！');
    expect(result?.content).not.toContain('父推文');
    expect(result?.publishedAt).toBe(Date.parse('2026-06-15T12:00:00.000Z'));
    expect(result?.mediaUrls?.[0]?.url).toBe('https://pbs.twimg.com/media/Abc123?format=jpg&name=orig');
  });

  it('自动点击 Note Tweet 显示更多按钮并提取完整正文', async () => {
    const url = 'https://x.com/0xmomonifty/status/2127638310596325747';
    const doc = createDom(
      `<!doctype html><html><body>
        <article data-testid="tweet">
          <div data-testid="User-Name"><span>Momo</span><span>@0xmomonifty</span></div>
          <a href="/0xmomonifty/status/2127638310596325747"><time datetime="2026-06-15T12:00:00.000Z"></time></a>
          <div data-testid="tweetText">折叠前短文...</div>
          <button data-testid="tweet-text-show-more-link">显示更多</button>
        </article>
      </body></html>`,
      url
    );

    const btn = doc.querySelector<HTMLElement>('[data-testid="tweet-text-show-more-link"]')!;
    const textEl = doc.querySelector('[data-testid="tweetText"]')!;
    btn.addEventListener('click', () => {
      textEl.textContent = '这是自动点击展开之后的完整长推文正文内容，包含完整的商业逻辑分析。';
      btn.remove();
    });

    const result = await xExtractor.extract({ document: doc, url });
    expect(result?.content).toContain('这是自动点击展开之后的完整长推文正文内容');
  });

  it('提取引用推文（Quote Tweet）并自动合并主作者串推（Self-Thread），遇他人回复停止', async () => {
    const url = 'https://x.com/0xmomonifty/status/2127638310596325747';
    const doc = createDom(
      `<!doctype html><html><body>
        <article data-testid="tweet">
          <div data-testid="User-Name"><span>Momo</span><span>@0xmomonifty</span></div>
          <a href="/0xmomonifty/status/2127638310596325747"><time datetime="2026-06-15T12:00:00.000Z"></time></a>
          <div data-testid="tweetText">第一条推文内容 1/2</div>
          <div role="link">
            <div data-testid="User-Name"><span>Quoted Guy</span><span>@quoted_user</span></div>
            <div data-testid="tweetText">被引用的原始观点</div>
          </div>
        </article>
        <article data-testid="tweet">
          <div data-testid="User-Name"><span>Momo</span><span>@0xmomonifty</span></div>
          <div data-testid="tweetText">第二条串推内容 2/2</div>
        </article>
        <article data-testid="tweet">
          <div data-testid="User-Name"><span>Reader</span><span>@random_reply</span></div>
          <div data-testid="tweetText">路人评论，不应被合并</div>
        </article>
      </body></html>`,
      url
    );

    const result = await xExtractor.extract({ document: doc, url });
    expect(result?.content).toContain('第一条推文内容 1/2');
    expect(result?.content).toContain('> **引用 @quoted_user**：');
    expect(result?.content).toContain('> 被引用的原始观点');
    expect(result?.content).toContain('---\n\n第二条串推内容 2/2');
    expect(result?.content).not.toContain('路人评论');
  });

  it('提取 X Article 原生长文专栏视图并标记为长文', async () => {
    const url = 'https://x.com/0xmomonifty/status/2127638310596325747';
    const doc = createDom(
      `<!doctype html><html><body>
        <div data-testid="User-Name"><span>Momo</span><span>@0xmomonifty</span></div>
        <time datetime="2026-06-15T12:00:00.000Z"></time>
        <div data-testid="twitterArticleReadView">
          <h1 data-testid="twitter-article-title">深度拆解零服务器架构实践</h1>
          <div data-testid="longformRichTextComponent">
            <h2>背景介绍</h2>
            <p>第一段完整阐述为何零服务器直连方案更稳定。</p>
            <ul><li>零云端运维成本</li><li>无单点故障</li></ul>
          </div>
        </div>
      </body></html>`,
      url
    );

    const result = await xExtractor.extract({ document: doc, url });
    expect(result?.clipType).toBe('长文');
    expect(result?.title).toBe('深度拆解零服务器架构实践');
    expect(result?.content).toContain('## 背景介绍');
    expect(result?.content).toContain('- 零云端运维成本');
  });

  it('upgradeTwitterImageUrl 正确改写 name 参数为 orig', () => {
    expect(
      upgradeTwitterImageUrl('https://pbs.twimg.com/media/XYZ?format=webp&name=medium')
    ).toBe('https://pbs.twimg.com/media/XYZ?format=webp&name=orig');
  });
});

describe('ExtractorRegistry 通用网页与划词提取', () => {
  it('通用技术博客文章经 Readability 提取正文、作者、发布时间与配图', async () => {
    const url = 'https://example.com/posts/zero-backend?utm_source=twitter';
    const doc = createDom(
      `<!doctype html><html><head>
        <title>零服务器插件设计指南</title>
        <meta name="author" content="Alice" />
        <meta property="article:published_time" content="2026-05-01T08:30:00.000Z" />
      </head><body>
        <article>
          <h1>零服务器插件设计指南</h1>
          <p>浏览器扩展在 Manifest V3 的 Background Service Worker 中具备强大的跨域访问能力，可以直接请求目标开放平台接口而无需额外部署代理服务。</p>
          <p>通过合理的 Token 缓存、限流退避重试与规范化查重逻辑，即可构建高可靠的个人知识库采集工具。</p>
          <img src="/images/arch.png" alt="架构图" width="800" height="450" />
        </article>
      </body></html>`,
      url
    );

    const clip = await defaultExtractorRegistry.extract({ document: doc, url });
    expect(clip.platform).toBe('网页');
    expect(clip.clipType).toBe('长文');
    expect(clip.canonicalUrl).toBe('https://example.com/posts/zero-backend');
    expect(clip.author).toBe('Alice');
    expect(clip.publishedAt).toBe(Date.parse('2026-05-01T08:30:00.000Z'));
    expect(clip.content).toContain('Background Service Worker');
    expect(clip.mediaUrls?.[0]?.url).toBe('https://example.com/images/arch.png');
  });

  it('划词剪藏模式产出 append 模式的独立摘录记录', async () => {
    const url = 'https://example.com/docs/guide';
    const doc = createDom('<!doctype html><html><head><title>架构手册</title></head><body></body></html>', url);

    const clip = await defaultExtractorRegistry.extract({
      document: doc,
      url,
      selectionText: '这是一段需要重点摘录的核心句子。',
      preferSelection: true,
    });

    expect(clip.clipType).toBe('划词剪藏');
    expect(clip.mode).toBe('append');
    expect(clip.title).toBe('[摘录] 架构手册');
    expect(clip.excerpt).toBe('这是一段需要重点摘录的核心句子。');
  });

  it('抖音网页版专项提取器识别 modal_id 与 /video/ 为抖音视频地址源', async () => {
    const url = 'https://www.douyin.com/discover?modal_id=7456123456789012345';
    const doc = createDom(
      `<!doctype html><html><head>
        <title>超级提示词工作流拆解 - 抖音</title>
        <meta property="og:image" content="https://p3-sign.douyinpic.com/thumb.jpg" />
      </head><body>
        <div data-e2e="video-author-name">AI创作者</div>
        <div data-e2e="video-desc">一套可复用的爆款视频脚本生成思路</div>
      </body></html>`,
      url
    );

    const clip = await defaultExtractorRegistry.extract({ document: doc, url });
    expect(clip.platform).toBe('抖音');
    expect(clip.clipType).toBe('视频');
    expect(clip.url).toBe('https://www.douyin.com/video/7456123456789012345');
    expect(clip.canonicalUrl).toBe('https://www.douyin.com/video/7456123456789012345');
    expect(clip.author).toBe('AI创作者');
    expect(clip.mediaUrls).toEqual(
      expect.arrayContaining([
        { type: 'image', url: 'https://p3-sign.douyinpic.com/thumb.jpg', alt: '抖音封面' },
        { type: 'video', url: 'https://www.douyin.com/video/7456123456789012345', alt: '抖音视频源' },
      ])
    );
  });
});
