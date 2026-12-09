# 05 - 浏览器插件交互与双端手机直连指南

本文档详细规范**零服务器直连架构**下的全部三个客户端入口：
1. **浏览器插件（MV3）与油猴脚本**：桌面 Chrome/Edge + 手机浏览器（支持网页提取与「粘贴口令」收抖音/小红书视频源）。
2. **Android 自研原生 App（`apps/android`）**：纯 Kotlin + Jetpack Compose 原生客户端，支持 **系统分享 + 下拉通知栏磁贴 + 打开即读剪贴板**，兼容桌面插件 JSON 一键同步。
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

## 2. 手机原生 App 通道 A：自研 Android「飞书剪藏」客户端 (`apps/android`)

为彻底解决小红书、抖音等国内原生 App 屏蔽 Android 系统原生分享菜单的痛点，并支持视频地址源后期解析二创，项目内置了纯原生 Kotlin + Jetpack Compose 构建的 **「飞书剪藏」Android App**（零后端直连 `open.feishu.cn`）。

### 2.1 三大快捷入口与工作流

1. **下拉通知栏快捷磁贴（`ClipTileService`）**：
   - 在抖音/小红书等不支持系统分享的 App 中点击「复制链接」后，下拉通知栏点击 **「飞书剪藏」** 磁贴。
   - 磁贴拉起透明半屏浮层 `QuickClipActivity`，在窗口获焦（`onWindowFocusChanged`）后安全读取剪贴板，后台跟随短链 302 重定向并清洗口令，识别为 `抖音`/`小红书` + `视频`/`长文`。
   - 若开启「⚡ 极速秒存模式」，自动使用上次选中的内容分类直连写入飞书，弹出成功提示后自动退回原 App。
2. **系统分享接收（`ACTION_SEND` `text/plain`）**：
   - 在支持系统分享面板的 App（X App、Chrome、B站等）中点分享 → 选择 **「飞书剪藏」**，原地弹出半屏卡片确认分类或秒存。
3. **主界面自动剪贴板检测 & 手动粘贴（`MainActivity`）**：
   - 打开 App 自动扫描剪贴板新链接并弹出快捷收藏卡片；支持手粘口令、查看本机收藏历史、一键导入桌面端导出的配置 JSON（与插件 `ExtensionSettingsSchema` v1 100% 互通），以及一键无损补齐飞书字段与选项（`抖音` / `视频`）。

### 2.2 核心模块对照

- `UrlNormalizer.kt` & `ShareTextParser.kt` & `LinkResolver.kt`：与 `@clipper/shared` 对齐的短链还原、抖音 `video/note/modal_id` 与小红书 `explore` 规范化、反爬降级逻辑。
- `FeishuBitableClient.kt`：与桌面端一致的 Token 缓存、按 `规范链接` 精准查重更新，以及向已有旧表无损追加 `抖音` / `视频` 单选枚举的能力。
- `SettingsRepository.kt`：提供 `SettingsCodec.importJson()` / `exportJson()`，实现桌面 Chrome/Edge、手机油猴与 Android App 三端配置一键同步。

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
