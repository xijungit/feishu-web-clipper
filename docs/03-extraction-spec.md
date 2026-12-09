# 03 - 内容抓取与 X.com 深度解析规范

本文档定义零服务器架构下的**可扩展 Extractor 抓取引擎**、**X.com 深度解析双保险策略（浏览器 DOM 实时提取 + 公开接口三级降级）**、通用网页 Readability 提取、划词选区提取与 URL 规范化算法。

全文均以真实目标推文 **`https://x.com/0xmomonifty/status/2127638310596325747`** 作为基准测试样例设计。

---

## 1. 抓取调度流水线（可扩展架构）

系统采用「**职责链 + 站点注册表**」设计，未来新增微信公众号、小红书、GitHub 专项适配器只需新增单个提取器并注册，不改动调度主干。

```mermaid
flowchart TD
    START["触发抓取\n(Popup / 划词 / 右键)"] --> IS_SEL{"是否有划词选区\n且为划词模式?"}
    IS_SEL -- "是" --> SEL_EXT["SelectionExtractor\n提取选中文本 + 来源元信息"]
    IS_SEL -- "否" --> MATCH{"匹配站点专项适配器\nExtractorRegistry"}
    MATCH -- "匹配 x.com / twitter.com" --> X_EXT["XExtractor (DOM 实时提取)\n推文 / Note Tweet / X Article / 引用 / 串推"]
    MATCH -- "未来扩展: mp.weixin / xhs..." --> OTHER_EXT["站点专项适配器"]
    MATCH -- "未命中专项规则" --> RD_EXT["ReadabilityExtractor\n@mozilla/readability 正文提取"]
    X_EXT -- "DOM 异常/空正文时由 Background 补全" --> X_API["XResolver 公开接口补全\nfxtwitter -> vxtwitter -> Syndication"]
    RD_EXT -- "非文章页降级" --> FALLBACK["MetaFallbackExtractor\ndocument.title + og:description + URL"]
    X_API -- "全部失败" --> FALLBACK
    SEL_EXT --> OUT["输出标准 ClipPayload"]
    X_EXT --> OUT
    X_API --> OUT
    RD_EXT --> OUT
    FALLBACK --> OUT
```

### 1.1 统一 Extractor 接口定义

```typescript
// apps/extension/src/extractors/types.ts
import type { ClipPayload } from '@clipper/shared';

export interface ExtractContext {
  document: Document;
  url: string;
  selectionText?: string;
  preferSelection?: boolean;
}

export interface ContentExtractor {
  /** 适配器唯一标识，例如 'x-com' | 'readability' */
  readonly id: string;
  /** 优先级，数值越大越先匹配 */
  readonly priority: number;
  /** 判断当前页面是否适用本适配器 */
  match(url: URL, doc: Document): boolean;
  /** 执行同步或异步提取（如点击展开 Note Tweet） */
  extract(ctx: ExtractContext): Promise<Partial<ClipPayload> | null>;
}
```

---

## 2. X.com 深度专项解析方案

X.com 包含多种复杂内容形态：普通推文、折叠长推文（Note Tweet）、**X Article 原生长文专栏**、引用推文（Quote Tweet）以及主作者串推（Self-Thread）。

零服务器架构下，我们通过 **「浏览器 DOM 实时提取（主通道）+ 无 CORS 公开解析接口三级降级（手机 App 分享主通道 & 插件兜底通道）」** 实现全场景高成功率抓取。

### 2.1 X.com URL 识别正则

统一匹配 `x.com`、`twitter.com`、`mobile.x.com`、`i/web/status` 全部变体：

```typescript
export const X_STATUS_REGEX =
  /^https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/([^/]+)\/(?:status|statuses)\/(\d+)/i;
```

### 2.2 通道 A：浏览器插件端 DOM 实时提取 (`x-extractor.ts`)

插件直接运行在用户已登录的 X.com 页面中，**无惧私密账号、需登录限制或反爬风控**。提取流程严格分 7 步执行：

1. **精准定位主推文节点**
   - 从当前 URL 提取 `statusId`（如 `2127638310596325747`）。
   - 遍历 `document.querySelectorAll('article[data-testid="tweet"]')`，定位包含 `a[href*="/status/${statusId}"] time` 的 `<article>` 为主推文（防止误抓上方父推文或下方评论区）；若处于 X Article 独立页，则定位 `[data-testid="twitterArticleReadView"]`。
2. **自动展开折叠长推文（Note Tweet）**
   - 在主推文内查找 `button[data-testid="tweet-text-show-more-link"]`。
   - 若存在则触发 `.click()`，并用 `MutationObserver` 等待最多 1000ms 直至完整正文渲染。
3. **提取正文（区分 X Article 与普通/长推文）**
   - **X Article 长文**（命中 `[data-testid="twitterArticleReadView"]`）：
     - 大标题：`[data-testid="twitter-article-title"]` 的 `innerText`。
     - 遍历正文容器段落/小标题/列表/代码块转为 Markdown。
     - `clipType` 标记为 `"长文"`。
   - **普通/长推文**：
     - 读取主推文内首个 `[data-testid="tweetText"]`（排除内嵌引用卡片内的 `tweetText`），将 `<img alt="🔥">` 还原为 Unicode Emoji，将外链恢复为完整文本/链接。
     - 若正文超过 500 字标记为 `"长文"`，否则为 `"推文"`。
4. **提取作者与发布时间**
   - 作者：读取 `[data-testid="User-Name"]` 拼装为 `显示名 (@handle)`。
   - 发布时间：读取 `<time datetime="...">` 的 `datetime` 属性并经 `Date.parse()` 转为 13 位毫秒时间戳。
5. **提取内嵌引用推文（Quote Tweet）**
   - 扫描主推文内包含独立 `[data-testid="User-Name"]` 与 `[data-testid="tweetText"]` 的引用卡片容器，以 Markdown 引用块拼接至正文末尾：
     ```markdown
     > **引用 @quoted_user**：
     > 被引用推文的完整内容...
     ```
6. **自动合并主作者串推（Self-Thread）**
   - 向下扫描紧邻主推文的 `<article[data-testid="tweet"]>`：只要下一条推文作者 `@handle` 与主推文一致且中间未穿插他人回复，则用 `---` 分隔符依次拼接正文并汇总媒体链接（上限 20 条防止卡顿）。
7. **提取高清图片与视频原始 URL**
   - **图片**：扫描 `[data-testid="tweetPhoto"] img[src*="pbs.twimg.com/media/"]`，过滤头像与 Emoji 图标，将查询参数 `name=...` 统一改写为 `name=orig` 获取无损原图链接。
   - **视频/GIF**：检测 `[data-testid="videoPlayer"]`；记录封面图或推文直链（如需直接拿 MP4 直链，插件后台可顺带触发一次 `fxtwitter` 补全）。

### 2.3 通道 B：公开接口三级降级解析 (`packages/shared/src/x-resolver.ts`)

适用于两个场景：
1. **手机原生 X App 点分享**（Android HTTP Shortcuts / iOS 快捷指令直接调用，无需任何自建服务器！）；
2. **浏览器插件兜底补全**（当 X.com 前端 DOM 选择器突然改版，或需要获取真实 MP4 视频直链时，由 Background Service Worker 免 CORS 直接调用）。

```mermaid
flowchart LR
    URL["输入 X.com URL\n抽取 user & statusId"] --> L1["L1: FixTweet API\napi.fxtwitter.com/{user}/status/{id}\n(超时 5s)"]
    L1 -- "200 且含正文" --> OK["返回标准 ClipPayload"]
    L1 -- "失败/超时" --> L2["L2: VxTwitter API\napi.vxtwitter.com/{user}/status/{id}\n(超时 5s)"]
    L2 -- "200 且含正文" --> OK
    L2 -- "失败/超时" --> L3["L3: Twitter Syndication\ncdn.syndication.twimg.com/tweet-result\n(超时 5s)"]
    L3 -- "成功" --> OK
    L3 -- "全部失败" --> FALLBACK["降级兜底：保存原始 URL + 分享文本\n备注标注 [建议用浏览器插件打开更新全文]"]
```

#### L1（首选）：`https://api.fxtwitter.com/{user}/status/{statusId}` 字段映射

| `fxtwitter` 响应字段 | 映射到 `ClipPayload` | 说明 |
| :--- | :--- | :--- |
| `tweet.article.title` 或 `${author.name}: ${text前45字}` | `title` | 优先取 X Article 专栏标题 |
| `tweet.article` / `tweet.text` + `tweet.quote` | `content` | 完整长文段落 + 引用推文 Markdown 区块 |
| `${tweet.author.name} (@${tweet.author.screen_name})` | `author` | 作者显示名与 Handle |
| `tweet.created_timestamp * 1000` | `publishedAt` | 转换为 13 位毫秒时间戳 |
| `tweet.media.photos[].url` | `mediaUrls` (`image`) | 高清原图 URL |
| `tweet.media.videos[].url` | `mediaUrls` (`video`) | 真实 MP4 视频直链 |
| 含 `tweet.article` 或正文 > 500 字 | `clipType` | `"长文"` 否则 `"推文"` |

#### L2（一级备用）：`https://api.vxtwitter.com/{user}/status/{statusId}`
- 提取 `text`、`user_name`、`user_screen_name`、`date_epoch * 1000`、`media_extended[]` 与 `qrt`（引用推文）。

#### L3（二级备用）：`https://cdn.syndication.twimg.com/tweet-result?id={statusId}&lang=zh-cn&token={token}`
- `token` 算法：`((Number(statusId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')`。

---

## 3. 通用网页与划词选区提取规范

### 3.1 通用网页提取 (`readability.ts`)

1. **安全克隆 DOM**：使用 `document.cloneNode(true) as Document`，绝不破坏原页面布局。
2. **Readability 解析**：调用 `new Readability(docClone).parse()` 提取干净的 `title`、`byline`、`content`（HTML）与 `textContent`。
3. **转轻量 Markdown**：保留标题层级、列表、代码块、引用与超链接，确保写入飞书「正文内容」后阅读体验整洁。
4. **元数据补全**：
   - `author`：`article.byline` -> `meta[name="author"]` -> `meta[property="og:site_name"]`。
   - `publishedAt`：`meta[property="article:published_time"]` -> JSON-LD `datePublished` -> `<time datetime>`。
   - `mediaUrls`：提取正文前 20 张有效图片绝对 URL（排除 `data:image/` Base64 与小图标），无图则回退 `og:image`。

### 3.2 手机原生 App 分享非 X.com 普通网页策略

在 Android HTTP Shortcuts / iOS 快捷指令中分享微信公众号、小红书、知乎或普通文章链接时：
- **策略**：先尝试提取分享内容中的 `title`、`url` 和附带摘录文本；对于支持直接拉取的普通网页，可选用正则解析 `<title>` 和 `<meta property="og:description">` 补齐摘要；遇到微信/小红书登录墙时，**直接静默保存链接、标题与分享文案入库**，后续在浏览器打开后点一下插件即可自动按 `规范链接` 覆盖补全全文（`upsert`）！

### 3.3 划词选区提取 (`selection.ts`)

- 监听 `mouseup`，防抖 150ms；忽略 `< 2` 字符及位于 `<input>` / `<textarea>` / `[contenteditable="true"]` 内的选区。
- 固定产出：`clipType = "划词剪藏"`、`mode = "append"`、`excerpt = 选中文本`、`title = "[摘录] " + 页面标题或推文作者`，保证同一网页多次划词全部独立保留。

---

## 4. URL 规范化与平台识别 (`packages/shared`)

所有渠道（桌面插件、手机浏览器插件、Android HTTP Shortcuts、iOS 快捷指令）均遵循完全相同的 URL 规范化规则，确保跨设备去重 100% 命中：

```typescript
// packages/shared/src/url.ts

const TRACKING_PARAMS = new Set([
  's', 't', 'ref', 'ref_src', 'ref_url', // X / Twitter 分享参数
  'fbclid', 'gclid', 'igshid', 'mc_cid', 'mc_eid',
  'spm', 'from', 'isappinstalled', 'scene', 'subscene', // 国内平台分享参数
  'share_source', 'share_medium', 'vd_source', 'xsec_token', 'xsec_source',
]);

/**
 * 清洗原始 URL，生成用于飞书精准查重的「规范链接」
 */
export function normalizeUrl(rawUrl: string): string {
  const url = new URL(rawUrl.trim());

  if (url.protocol === 'http:') {
    url.protocol = 'https:';
  }

  // 统一 X / Twitter 全部域名变体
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

  // 去除追踪参数并按字母序重排保留参数
  const keptParams: Array<[string, string]> = [];
  url.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) return;
    keptParams.push([key, value]);
  });
  keptParams.sort(([a], [b]) => a.localeCompare(b));
  url.search = '';
  for (const [k, v] of keptParams) {
    url.searchParams.append(k, v);
  }

  url.hash = '';
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.slice(0, -1);
  }

  return url.toString();
}

/**
 * 自动识别来源平台
 */
export function detectPlatform(rawUrl: string): 'X' | '网页' | '公众号' | 'GitHub' | '小红书' | '其他' {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (/(^|\.)(x|twitter)\.com$/.test(host)) return 'X';
    if (host === 'mp.weixin.qq.com') return '公众号';
    if (host === 'github.com' || host.endsWith('.github.com')) return 'GitHub';
    if (host === 'www.xiaohongshu.com' || host === 'xhslink.com') return '小红书';
    return '网页';
  } catch {
    return '其他';
  }
}
```
