# 05 - 浏览器插件交互与双端手机直连指南

本文档详细规范**零服务器直连架构**下的全部三个客户端入口：
1. **浏览器插件（MV3）**：桌面 Chrome/Edge + 手机支持扩展的浏览器（Firefox Android / Kiwi / Mises / Edge Canary）。
2. **Android 原生 App 分享通道**：开源免费 **HTTP Shortcuts** 一键导入模板（覆盖 X App / 微信 / 小红书系统分享）。
3. **iOS 原生 App 分享通道**：系统自带 **快捷指令（Shortcuts）** 直连编排（覆盖 X App / Safari / 微信系统分享）。

---

## 1. 浏览器插件交互与权限规范 (`apps/extension`)

### 1.1 Manifest V3 最小权限清单

```json
{
  "permissions": ["activeTab", "scripting", "contextMenus", "storage"],
  "host_permissions": [
    "https://open.feishu.cn/*",
    "https://api.fxtwitter.com/*",
    "https://api.vxtwitter.com/*",
    "https://cdn.syndication.twimg.com/*"
  ],
  "optional_host_permissions": ["https://*/*"]
}
```
- **安全说明**：常规运行仅需放行飞书与 X 公开解析域；如果用户在设置页开启了自定义 AI 接口（如 `https://api.deepseek.com/*`）或海外版 Lark（`https://open.larksuite.com/*`），再通过 `chrome.permissions.request()` 按需动态申请对应域名权限。

### 1.2 三大交互入口（混合模式）

#### 入口 A：工具栏图标 -> 轻量预览编辑卡片（Popup）

点击插件图标（或快捷键 `Alt+Shift+S`）：
1. **自动提取**：向当前标签页发送 `EXTRACT_PAGE`（若处于 X.com 且有折叠长推文，自动展开后返回；如 DOM 抓取异常且开启了兜底开关，Background 自动调 `fxtwitter` 补全）。
2. **轻量预览表单**（桌面宽度 `380px`，手机浏览器自适应 `min(380px, 100vw)`，按钮高度 `>= 44px`）：
   - **顶部状态栏**：平台徽章（`X` / `网页` 等）+ 类型切换胶囊（`推文` / `长文` / `划词剪藏`）+ 「重新抓取」按钮 + 设置齿轮图标。
   - **标题框**：可编辑预填标题。
   - **元信息条**：展示作者、字数、图片/视频 URL 数量（如 `@0xmomonifty · 1,240字 · 3张图`）。
   - **正文折叠预览**：默认显示前 3 行，支持展开检查与微调。
   - **标签多选 Chips**：读取本地缓存的飞书「标签」字段选项点选，支持回车输入新标签。
   - **个人备注框**：随手补充个人思考。
   - **底部操作栏**：主按钮「保存到飞书」（`Ctrl/Cmd+Enter` 提交）+ 可选勾选「强制新建不覆盖」。
3. **保存结果反馈**：展示「✅ 已新增到飞书」或「✅ 已更新已有记录」，并附带 **「打开飞书查看 ↗」** 按钮。

#### 入口 B：划词悬浮按钮（Selection Floating Trigger）— 一键静默直存

- 选中网页文字后，在选区右上方渲染 **Shadow DOM** 样式隔离的极简图标（`z-index: 2147483647`），不污染网页样式。
- 点击后以 `clipType: "划词剪藏"`、`mode: "append"` 直接交给 Background 直连飞书入库，不弹表单打断阅读；完成后右上角弹出 2.5 秒自动消失的非阻塞 Toast：`✅ 已保存摘录到飞书（查看）`。

#### 入口 C：浏览器右键菜单（Context Menus）— 一键静默直存

- 选中文本时右键：**「📌 静默收藏选中内容到飞书」**（`append` 追加入库 + Toast）。
- 页面空白处右键：**「🔖 静默收藏当前页面到飞书」**（整篇抓取 + `upsert` 去重入库 + Toast）。

### 1.3 设置页 (`options`) 与跨设备一键配置同步

设置页包含 4 个紧凑分区：
1. **飞书多维表格直连配置**：输入 `App ID`、`App Secret`（密码框可切换明文）、`App Token`、`Table ID`（及可选 API 域名，默认 `https://open.feishu.cn`）。
2. **「测试连接并检查表结构」按钮**：直连飞书检验鉴权、文档应用权限及 14 个标准字段是否齐全，逐项绿/红灯反馈。
3. **跨设备配置同步（JSON 导入 / 导出）**：
   - **导出配置 JSON**：一键复制或下载当前配置 JSON，传输到手机浏览器插件设置页点击「导入配置 JSON」，5 秒完成多端同步，无需手动输入长 Token。
   - **安全提示**：界面醒目提醒「导出的配置含 App Secret，仅限本人私密传输，导入后请立即删除临时文件」。
4. **行为偏好与可选 AI 折叠区**：
   - 默认附加标签、启用划词浮标、**触屏手机浏览器自动隐藏划词浮标**（防与手机自带复制菜单冲突）；
   - 折叠区「可选 AI 自动摘要」（默认关闭，填入 `Base URL / API Key / Model` 即可在保存前自动调用）。

---

## 2. 手机原生 App 分享通道 A：Android HTTP Shortcuts（零服务器直连）

由于取消了中间服务器，Android 普通网页 PWA 会被飞书 API 的 CORS 拦截。因此我们采用 Android 生态口碑极佳、**完全免费开源、无广告、支持原生系统分享目标且不受 CORS 限制**的 **HTTP Shortcuts**（可在 Google Play、F-Droid 或 GitHub Release 安装）。

最棒的是：HTTP Shortcuts 内置完整的 JavaScript 前后置脚本引擎，且**支持导出/导入单个 JSON 文件**，配一次即可长期一键使用！

### 2.1 工作原理

1. 你在 Android 的 **X App / 微信 / 小红书 / 今日头条** 点击「分享」 -> 选择 **HTTP Shortcuts -> 收藏到飞书**。
2. HTTP Shortcuts 弹出极简输入框（或直接静默跳过）接收系统分享文本，在本地依次执行：
   - **前置处理**：正则抽出首个 `https?://...` URL 并规范化（去 `?s=...&t=...&utm_*`）；若为 `x.com` / `twitter.com`，直接发请求给 `https://api.fxtwitter.com/{user}/status/{id}` 拿到推文完整正文、长文、作者与高清原图/MP4 视频链接！
   - **请求飞书鉴权**：直连 `POST https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal` 换取临时 Token。
   - **查重与写入飞书多维表格**：按 `规范链接` 查重（命中则 `PUT` 更新，未命中则 `POST` 新增），并直接弹出 Android 系统通知：`✅ 已收藏到飞书`！

### 2.2 一键导入模板结构 (`mobile-shortcuts/android-http-shortcuts.json`)

开发阶段将在 `mobile-shortcuts/android-http-shortcuts.json` 中提供完整可导入的 HTTP Shortcuts 配置文件，包含 4 个集中管理的全局静态变量（导入后只需在 App 的「Variables」里填一次即可）：
- `feishu_app_id`
- `feishu_app_secret`
- `feishu_app_token`
- `feishu_table_id`

以及 1 个开启了 `Accepts shared text`（接收系统分享文本）的快捷方式 **`收藏到飞书`**，核心直连脚本逻辑如下（可直接在 HTTP Shortcuts 的「Scripting」中使用）：

```javascript
// HTTP Shortcuts（Android）直连脚本核心逻辑参考
// 变量 shared_text 由 Android 系统分享面板自动注入

const rawShare = getVariable('shared_text') || '';
const appId = getVariable('feishu_app_id');
const appSecret = getVariable('feishu_app_secret');
const appToken = getVariable('feishu_app_token');
const tableId = getVariable('feishu_table_id');

// 1. 从混合分享文案中提取首个 URL
const urlMatch = rawShare.match(/https?:\/\/[^\s]+/i);
if (!urlMatch) {
  showToast('未在分享内容中检测到有效链接');
  abort();
}
const rawUrl = urlMatch[0];

// 2. URL 规范化（去除常见追踪参数，统一 x.com）
function normalizeUrl(input) {
  const clean = input.replace(/^http:\/\//i, 'https://')
    .replace(/^https:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com/i, 'https://x.com')
    .split('#')[0];
  const [base, query] = clean.split('?');
  if (!query) return base.replace(/\/+$/, '');
  const drop = new Set(['s', 't', 'ref', 'fbclid', 'spm', 'from', 'xsec_token', 'xsec_source']);
  const kept = query.split('&').filter((kv) => {
    const k = (kv.split('=')[0] || '').toLowerCase();
    return k && !k.startsWith('utm_') && !drop.has(k);
  }).sort();
  return kept.length ? `${base.replace(/\/+$/, '')}?${kept.join('&')}` : base.replace(/\/+$/, '');
}

const canonicalUrl = normalizeUrl(rawUrl);

// 3. 默认元信息，若是 X.com 则直连 api.fxtwitter.com 解析正文与媒体
let title = rawShare.replace(rawUrl, '').trim() || canonicalUrl;
let platform = '网页';
let clipType = '长文';
let content = rawShare;
let author = '';
let mediaLines = [];
let publishedAt = null;

const xMatch = canonicalUrl.match(/^https:\/\/x\.com\/([^/]+)\/status\/(\d+)/i);
if (xMatch) {
  platform = 'X';
  clipType = '推文';
  try {
    const fxRes = sendHttpRequest(`https://api.fxtwitter.com/${xMatch[1]}/status/${xMatch[2]}`, { method: 'GET' });
    const fxData = JSON.parse(fxRes.body);
    const t = fxData.tweet;
    if (t) {
      author = `${t.author?.name || ''} (@${t.author?.screen_name || xMatch[1]})`.trim();
      const bodyText = t.article?.content?.blocks
        ? t.article.content.blocks.map((b) => b.text).filter(Boolean).join('\n\n')
        : (t.text || '');
      const quoteText = t.quote
        ? `\n\n> **引用 @${t.quote.author?.screen_name}**：\n> ${t.quote.text || ''}`
        : '';
      content = `${bodyText}${quoteText}`.trim();
      title = t.article?.title || `${t.author?.name || xMatch[1]}: ${bodyText.slice(0, 45)}`;
      if (t.article || content.length > 500) clipType = '长文';
      if (t.created_timestamp) publishedAt = t.created_timestamp * 1000;
      (t.media?.photos || []).forEach((p) => mediaLines.push(`[IMG] ${p.url}`));
      (t.media?.videos || []).forEach((v) => mediaLines.push(`[VIDEO] ${v.url}`));
    }
  } catch (e) {
    // 解析失败降级保留原始链接
  }
}

// 4. 直连飞书换取 tenant_access_token
const tokenRes = sendHttpRequest('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
});
const tokenJson = JSON.parse(tokenRes.body);
if (tokenJson.code !== 0) {
  showToast(`飞书鉴权失败: ${tokenJson.msg}`);
  abort();
}
const bearer = `Bearer ${tokenJson.tenant_access_token}`;

// 5. 按规范链接查重（存在则更新，不存在则新增）
const searchRes = sendHttpRequest(
  `https://open.feishu.cn/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/records/search`,
  {
    method: 'POST',
    headers: { Authorization: bearer, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      page_size: 1,
      filter: {
        conjunction: 'and',
        conditions: [
          { field_name: '规范链接', operator: 'is', value: [canonicalUrl] },
          { field_name: '收藏类型', operator: 'isNot', value: ['划词剪藏'] },
        ],
      },
    }),
  }
);
const searchJson = JSON.parse(searchRes.body);
const existingId = searchJson.data?.items?.[0]?.record_id;

const fields = {
  '标题': title.slice(0, 300),
  '来源平台': platform,
  '收藏类型': clipType,
  '正文内容': content.slice(0, 48000),
  '作者': author,
  '原文链接': { text: '打开原文', link: rawUrl },
  '规范链接': canonicalUrl,
  '媒体链接': mediaLines.join('\n'),
  '收藏时间': Date.now(),
};
if (publishedAt) fields['原文发布时间'] = publishedAt;

// 6. 执行写入或更新
const writeUrl = existingId
  ? `https://open.feishu.cn/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/records/${existingId}`
  : `https://open.feishu.cn/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/records`;

const writeRes = sendHttpRequest(writeUrl, {
  method: existingId ? 'PUT' : 'POST',
  headers: { Authorization: bearer, 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ fields }),
});
const writeJson = JSON.parse(writeRes.body);
if (writeJson.code === 0) {
  showToast(existingId ? `✅ 已更新飞书记录：${title.slice(0, 20)}` : `✅ 已收藏到飞书：${title.slice(0, 20)}`);
} else {
  showToast(`❌ 写入失败 [${writeJson.code}] ${writeJson.msg}`);
}
```

---

## 3. 手机原生 App 分享通道 B：iOS 快捷指令（零服务器直连）

iOS 系统自带「快捷指令（Shortcuts）」完全支持连续调用外部 HTTPS 接口，无需任何中转服务器，且执行全程停留在当前 App（例如 X App / Safari）不跳屏。

### 3.1 快捷指令编排步骤（约 3 分钟配完）

打开 iPhone「快捷指令」App -> 右上角 `+` 新建，命名为 **`收藏到飞书`**：

1. **开启共享表单接收**
   - 点底部 `ⓘ` -> 打开 **「在共享表单中显示」**。
   - 顶部「接收来自共享表单的输入」勾选：**`URL`**、**`Safari 浏览器网页`**、**`文本`**。
2. **准备本地配置与 URL 提取**
   - 添加「词典（Dictionary）」动作（命名为 `飞书配置`），填入 4 个键值对：`app_id`、`app_secret`、`app_token`、`table_id`。
   - 添加「从输入中获取 URL」（输入源选「快捷指令输入」），并用「替换文本（正则表达式）」将 `https?://(www\.|mobile\.)?(twitter|x)\.com` 替换为 `https://x.com`，并去掉 `?.*` 参数（对 X 链接即可得到干净的 `规范链接`）。
3. **判断是否为 X.com 并直连解析（条件分支）**
   - 添加「如果（If）」：`规范链接` 包含 `x.com/` 且包含 `/status/`：
     - 将 `https://x.com/` 替换为 `https://api.fxtwitter.com/`，使用「获取 URL 内容（GET）」拉取 JSON。
     - 从返回词典提取：`tweet.text`（正文）、`tweet.author.name`（作者）、`tweet.media.photos.1.url`（图片原链，可循环拼接多张）、`tweet.created_timestamp`（发布时间）。
     - 设定变量 `来源平台 = X`、`收藏类型 = 推文`。
   - **否则**（普通网页/微信/小红书）：
     - 设定变量 `来源平台 = 网页`、`收藏类型 = 长文`、`正文内容 = 快捷指令输入`。
4. **直连飞书获取 `tenant_access_token`**
   - 添加「获取 URL 内容」：
     - URL：`https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal`
     - 方法：`POST`，请求体（JSON）：`app_id`、`app_secret`。
   - 用「获取词典值」取出 `tenant_access_token`。
5. **直连飞书写入多维表格并弹系统通知**
   - 添加「获取 URL 内容」：
     - URL：`https://open.feishu.cn/open-apis/bitable/v1/apps/{app_token}/tables/{table_id}/records`
     - 方法：`POST`
     - 请求头：`Authorization: Bearer {tenant_access_token}`、`Content-Type: application/json`
     - 请求体（JSON）：按标准字段组装 `fields`（`标题`、`来源平台`、`收藏类型`、`正文内容`、`作者`、`原文链接` 对象、`规范链接`、`媒体链接`、`收藏时间` 毫秒时间戳）。
     - *(进阶可选)* 在写入前可加一步 `POST .../records/search` 按 `规范链接` 查重实现与插件一致的去重更新。
   - 检查返回词典中 `code` 是否等于 `0`：
     - 等于 `0` -> 「显示通知」：`✅ 已收藏到飞书`（正文显示标题）；
     - 否则 -> 「显示通知」：`❌ 飞书收藏失败`（正文显示 `msg`）。

### 3.2 实测体验（以 X App 为例）
在 iPhone X App 打开 `https://x.com/0xmomonifty/status/2127638310596325747` -> 点右下角分享 -> 选「收藏到飞书」-> 原地不动 1~2 秒后顶部弹出 `✅ 已收藏到飞书`，无需任何中间服务器即可在飞书多维表格看到完整推文与媒体原链。
