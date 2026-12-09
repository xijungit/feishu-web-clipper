# 06 - 本地构建、多端安装、配置同步与排查手册

由于采用彻底零服务器（Zero-Backend）架构，**无需注册或部署任何云服务**。本文档指导你完成本地环境准备、一次性初始化飞书多维表格、打包编译浏览器插件、多端安装、JSON 一键同步配置以及日常故障排查。

---

## 1. 本地构建环境准备

仅需最基础的前端工具链（全部免费、本地运行）：

| 工具 | 最低版本建议 | 说明 |
| :--- | :--- | :--- |
| Node.js | `>= 20.11` | 支持原生 `fetch` 与最新 TypeScript 工具链 |
| pnpm | `>= 9.x` | Monorepo 包管理（`corepack enable` 或 `npm i -g pnpm`） |

---

## 2. 首次初始化飞书多维表格（仅需运行一次）

在项目根目录创建临时 `.env` 文件（务必确认 `.gitignore` 已忽略 `.env*`），或直接在 PowerShell 临时注入环境变量执行初始化脚本：

```powershell
# 1. 安装依赖
pnpm install

# 2. 在当前终端临时设置飞书 4 项凭证（关闭终端即失效，不落盘明文）
$env:FEISHU_APP_ID = "<你的飞书 App ID，例如 cli_xxxxxxxxxxxxxxxx>"
$env:FEISHU_APP_SECRET = "<你的飞书 App Secret>"
$env:FEISHU_APP_TOKEN = "<多维表格 URL 中 /base/ 后的 appToken>"
$env:FEISHU_TABLE_ID = "<多维表格 URL 中 table= 后的 tblxxx>"

# 3. 执行一键建表/校验脚本
npx tsx scripts/init-feishu-table.ts
```

预期输出：14 个标准字段全部显示 `✅ 创建字段成功` 或 `⏭️ 已存在字段`。

---

## 3. 插件编译与多端安装指南

### 3.1 编译产物命令

```powershell
# 1. 本地开发热更新模式（自动拉起 Chrome 调试）
pnpm --filter extension dev

# 2. 构建 Chrome / Edge / Kiwi / Mises 生产包（输出至 apps/extension/.output/chrome-mv3）
pnpm --filter extension build

# 3. 打包 Chrome / Kiwi 压缩包（便于发送到手机浏览器直接加载 .zip）
pnpm --filter extension zip

# 4. 构建 Firefox / Firefox Android 兼容包（输出至 apps/extension/.output/firefox-mv3）
pnpm --filter extension build:firefox
pnpm --filter extension zip:firefox
```

### 3.2 桌面浏览器安装（Chrome / Edge / Brave / Arc）

1. 在地址栏输入 `chrome://extensions`（Edge 输入 `edge://extensions`）。
2. 打开右上角 **「开发者模式」**。
3. 点击 **「加载已解压的扩展程序」**，选择 `apps/extension/.output/chrome-mv3`。
4. 将插件图标固定（Pin）在工具栏，点击齿轮进入「设置页」，填入飞书 4 项配置并点击 **「测试连接并检查表结构」**。

### 3.3 手机浏览器安装（Android）

| 手机浏览器 | 安装步骤 |
| :--- | :--- |
| **Kiwi / Mises / Lemur Browser** | 将 `apps/extension/.output/feishu-web-clipper-*-chrome.zip` 传到手机 -> 打开浏览器「扩展程序」 -> 开启开发者模式 -> 点击 `+(from .zip/.crx)` 选择该压缩包即可加载 |
| **Firefox Android** | 将 `firefox-mv3` 压缩包上传到 Mozilla Add-ons（AMO）选择 **「自行分发 / Unlisted（私有不公开）」**，免费且通常数分钟内自动签名生成 `.xpi`，手机 Firefox 直接打开 `.xpi` 即可长期稳定安装，永不掉签 |
| **Edge Canary (Android)** | 在 `edge://flags` 开启扩展安装支持后加载自定义包 |

### 3.4 跨设备一键配置同步（JSON 导入 / 导出）

在桌面端插件设置页填好飞书配置并测试通过后：
1. 点击设置页的 **「导出配置 JSON」**，复制 JSON 文本（或保存为临时文件）通过私密渠道（如飞书发给自己、微信文件传输助手或局域网剪贴板）发到手机。
2. 在手机浏览器插件设置页点击 **「导入配置 JSON」**，粘贴并确认即可立刻完成全部配置（含飞书 4 项凭证与偏好开关）。
3. **安全提醒**：导入成功后，请立即删除传输记录中的临时配置文本，切勿将其保存在公开云盘或 Git 仓库。

### 3.5 手机原生 App 收藏通道安装

- **Android（自研原生 App `apps/android`）**：
  - **零本地依赖云端获取**：代码推送后 GitHub Actions 工作流（`.github/workflows/build-android-apk.yml`）会自动运行 Kotlin 单元测试并编译产出 `feishu-clipper-android.apk`，在仓库 **Actions → Build Android APK** 产物或 **Releases** 页面直接下载安装；在 App「设置」页可直接粘贴桌面插件导出的 JSON 一键配置。
  - **本地编译（如已安装 JDK 17 + Android SDK）**：进入 `apps/android` 运行 `gradle testDebugUnitTest assembleDebug` 即可在本地产出测试报告与 APK。
  - **可选永久固定签名**：在仓库 Secrets 添加 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` 后，工作流会自动编译签名一致的 Release APK，后续升级可直接覆盖安装（生成命令参考：`keytool -genkeypair -v -keystore release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias clipper`）。
- **iOS**：无需安装任何第三方 App，按 [文档 05 第 3 节](./05-client-ui-and-mobile-guide.md#3-手机原生-app-分享通道-bios-快捷指令零服务器直连) 在系统自带「快捷指令」App 中编排 5 步动作即可。

---

## 4. 调试方式与故障排查矩阵

### 4.1 浏览器插件日志查看方式

- **查看飞书直连请求日志（Background Service Worker）**：打开 `chrome://extensions` -> 找到本插件 -> 点击 **「检查视图：Service Worker」**，在打开的 DevTools Network / Console 面板即可完整查看直连 `open.feishu.cn` 的请求体与返回 JSON。
- **查看网页 DOM 抓取日志（Content Script）**：在目标网页（如 X.com）按 `F12` 打开页面 Console，过滤 `[FeishuClipper]` 日志前缀。

### 4.2 常见故障排查矩阵

| 现象 / 报错 | 可能原因 | 解决方法 |
| :--- | :--- | :--- |
| 报错 `FEISHU_PERMISSION_DENIED`（飞书 `91402` / `91403`） | 未在目标多维表格授权自建应用，或权限变更后未发布版本 | ① 在多维表格右上角 `... -> 更多 -> 添加文档应用` 勾选自建应用并赋「可编辑/可管理」；② 回到飞书开放平台「版本管理与发布」发布新版本 |
| 报错 `FEISHU_SCHEMA_MISMATCH`（飞书 `1254043`） | 表格缺少标准字段或列名拼写有差异（如空格） | 在设置页点「测试连接」查看缺失字段，重新运行 `scripts/init-feishu-table.ts` |
| 浏览器 Console 报 `CORS` 错误 | 误在 Content Script / Popup 页面里直接 `fetch` 飞书，或 `manifest.json` 漏了 `host_permissions` | 确保所有 `fetch('https://open.feishu.cn/...')` 都在 **Background Service Worker** 中执行，并检查 `wxt.config.ts` 的 `host_permissions` 已包含 `https://open.feishu.cn/*` |
| X.com 页面抓不到折叠长文 | Note Tweet 的「显示更多」按钮尚未展开完成，或 DOM `data-testid` 变更 | 开启设置页的「X.com DOM 失败时使用公开接口补全」开关；同时检查 `x-extractor.ts` 的展开等待时长 |
| 手机 X App 分享时正文为空、只存了链接 | 手机端无法访问 `api.fxtwitter.com`（网络代理未覆盖或接口临时抖动），或该账号为私密保护账号 | 确认手机网络可正常访问 X 及 `api.fxtwitter.com`；私密账号请用已登录的手机/桌面浏览器插件抓取并自动更新原记录 |
| 开启可选 AI 摘要后提示网络错误 | 自定义大模型域名尚未授予插件 `optional_host_permissions` 权限 | 在插件设置页保存 AI `Base URL` 时，务必点击弹窗中的「允许」授予该域名访问权限 |
| 手机浏览器划词时悬浮图标挡住系统复制菜单 | 未隐藏触屏设备浮标 | 在设置页开启「触屏设备自动隐藏划词浮标」，手机浏览器选中文字后直接点扩展图标即可自动识别为「划词剪藏」 |
