# 01 - 零服务器系统架构与技术选型方案

本文档阐述 **Feishu Web Clipper（零服务器直连版）** 的总体架构、取消中间云端代理后的运行机制、跨端双通道数据流、本地凭证安全策略与技术选型依据。

---

## 1. 为什么可以彻底取消云端中转层？

在传统 Web 应用中，需要后端服务器中转有两个原因：① 浏览器网页存在 **CORS（跨域资源共享）限制**；② 多用户产品不能向公众暴露 `App Secret`。

而在**个人自用跨端剪藏工具**场景下，这两个限制全部不存在：
1. **插件后台无 CORS 限制**：Manifest V3 浏览器插件的 `Background Service Worker` 只要在 `manifest.json` 的 `host_permissions` 中声明 `https://open.feishu.cn/*`，就可以直接发起任意 `GET/POST/PUT` 请求，完全绕过浏览器跨域限制。
2. **手机本地自动化工具无 CORS 限制**：iOS 系统自带的 **「快捷指令（Shortcuts）」** 与 Android 开源工具 **「HTTP Shortcuts」** 均为原生网络请求客户端，同样不受 CORS 限制，且直接注册为系统级「分享目标」。
3. **国内直连更快更稳**：省去绕道海外边缘节点的跳转与云账号认证故障，客户端直接请求国内 `open.feishu.cn`，延迟更低、架构链路缩短一半、永久 **0 服务器费用与 0 运维成本**。

---

## 2. 系统总体架构

```mermaid
flowchart TD
    subgraph ChannelA ["通道 A：桌面 & 手机浏览器插件 (MV3 · 直连飞书)"]
        UI["交互层\nPopup 轻量编辑卡片 / 划词浮标 / 右键静默"]
        DOM["Content Script 抓取层\nX.com DOM 适配器 / Readability / 划词选区"]
        BG["Background Service Worker\n(无 CORS 限制)"]
        SDK["FeishuBitableClient\n鉴权 / 查重 / 写入 / 更新 / 标签"]
        STORAGE[("chrome.storage.local\n飞书配置 / Token 缓存 / 标签缓存")]
        AI["可选 AI 增强钩子 (默认关闭)\nOpenAI 兼容 API"]

        UI --> DOM --> BG
        BG --> AI --> SDK
        BG <--> STORAGE
    end

    subgraph ChannelB ["通道 B：手机原生 App 分享 (X / 微信 / 小红书 / Safari)"]
        ANDROID["Android: HTTP Shortcuts\n系统分享菜单 -> 本地脚本直连"]
        IOS["iOS: 系统快捷指令 Shortcuts\n系统分享表单 -> 原生 HTTP 串联"]
    end

    subgraph PublicParsers ["X.com 公开解析源 (仅手机 App 分享无 DOM 时调用)"]
        FX["L1: api.fxtwitter.com\nL2: api.vxtwitter.com\nL3: cdn.syndication.twimg.com"]
    end

    subgraph FeishuOpen ["飞书开放平台 (open.feishu.cn · 国内直连)"]
        AUTH["POST /auth/v3/tenant_access_token/internal"]
        BITABLE[("飞书多维表格 Bitable\n14 字段内容收藏库")]
    end

    SDK -- "直连 HTTPS" --> AUTH
    SDK -- "直连 HTTPS" --> BITABLE

    ANDROID -- "仅 X.com 链接先解析" --> FX
    IOS -- "仅 X.com 链接先解析" --> FX
    ANDROID -- "直连鉴权 + 查重写入" --> AUTH
    ANDROID -- "直连写入" --> BITABLE
    IOS -- "直连鉴权 + 写入" --> AUTH
    IOS -- "直连写入" --> BITABLE
```

### 通道 A（浏览器插件）写入时序

```mermaid
sequenceDiagram
    participant U as 用户 (桌面/手机浏览器)
    participant CS as Content Script (当前网页)
    participant UI as Popup / Background
    participant LS as chrome.storage.local
    participant F as 飞书开放平台 (open.feishu.cn)

    U->>UI: 点击插件图标 / 划词浮标 / 右键收藏
    UI->>CS: 发送 EXTRACT_PAGE 消息
    CS->>CS: X.com DOM 提取 / Readability / 划词提取
    CS-->>UI: 返回标准 ClipPayload
    opt Popup 预览模式
        U->>UI: 编辑标题、选标签、写备注并点保存
    end
    UI->>LS: 读取本地配置与缓存的 tenant_access_token
    alt Token 不存在或即将过期 (<10分钟)
        UI->>F: POST /auth/v3/tenant_access_token/internal
        F-->>UI: 返回新 Token (有效 2 小时)
        UI->>LS: 写入本地 Token 缓存
    end
    alt 整篇收藏 (推文 / 长文)
        UI->>F: POST /records/search (按规范链接查重)
        alt 已存在记录
            UI->>F: PUT /records/:record_id (更新正文与合并标签)
        else 不存在记录
            UI->>F: POST /records (新增记录)
        end
    else 划词剪藏 (highlight)
        UI->>F: POST /records (直接追加新行)
    end
    F-->>UI: 返回 record_id
    UI-->>U: 弹窗/Toast 提示成功 + 飞书记录直达链接
```

---

## 3. 跨端支持矩阵

| 使用端 | 宿主环境 | 接入方式 | 抓取方式 | 交互体验 |
| :--- | :--- | :--- | :--- | :--- |
| **Windows / macOS 桌面** | Chrome / Edge / Brave / Arc | 安装 MV3 插件 | 页面 DOM 实时提取（自带登录态） | Popup 预览编辑 + 划词浮标/右键静默直存 |
| **Android 手机浏览器** | Firefox Android / Edge Canary / Kiwi / Mises | 安装同一套 MV3 插件 | 页面 DOM 实时提取（自带登录态） | 响应式 Popup 编辑 + 选中文字点插件图标收藏 |
| **Android 原生 App** | X App / 微信 / 小红书 / 知乎等 | 免费开源 **HTTP Shortcuts**（一键导入 JSON） | X.com 直连 `fxtwitter` 降级解析；其他网页保存链接与分享文案 | 系统分享菜单直达 -> 后台静默/快捷弹窗入库 -> 系统通知 |
| **iOS (iPhone / iPad)** | X App / Safari / 微信 / 任意 App | 系统自带 **快捷指令 (Shortcuts)** | X.com 直连 `fxtwitter` 解析；其他网页保存链接与标题 | 系统分享表单直达 -> 不跳出 App 静默入库 -> 顶部通知 |

---

## 4. 核心技术栈选型

| 模块 | 推荐技术栈 | 选型理由 |
| :--- | :--- | :--- |
| **工程管理** | `pnpm workspace` + `TypeScript 5.x` | 共享 `packages/shared`，插件与初始化脚本共用一套飞书字段定义与 URL 规范化逻辑 |
| **浏览器插件** | **WXT** (`wxt.dev`) + **Preact** + **Tailwind CSS** | 一套代码同时打包 `chrome-mv3` 与 `firefox-mv3`（完美覆盖桌面与手机 Firefox/Kiwi）；Preact 体积极小，Popup 秒开 |
| **正文提取** | 自定义 **X.com 适配器** + **`@mozilla/readability`** + 轻量 Markdown 转换器 | X.com 走定制 DOM 提取避免 Readability 误判时间线；通用文章由 Mozilla 官方库保障高准确率 |
| **数据校验** | **Zod** | 运行时校验配置、抓取结果与飞书 API 响应，防止字段异常写入失败 |
| **本地脚本** | `tsx` + Node.js 20+ 原生 `fetch` | 运行 `scripts/init-feishu-table.ts` 一键初始化飞书多维表格，零额外 HTTP 依赖 |
| **Android 原生分享** | **HTTP Shortcuts** (开源免费 App) | 支持原生系统分享目标、内置 JS 脚本串联请求、支持导入单个 JSON 文件完成全部配置，免写原生 Android App |
| **iOS 原生分享** | **Apple 快捷指令 (Shortcuts)** | 系统内置、无安装门槛、后台静默执行不跳出当前 App |

---

## 5. 本地凭证安全与多设备同步策略

因为取消了云端中转，飞书配置（`App ID`、`App Secret`、`App Token`、`Table ID`）直接保存在你自己的终端设备本地，请遵循以下安全守则：

1. **源码零硬编码原则**
   - 任何代码文件、构建产物（`.output/`）以及 Git 提交历史中，**严禁硬编码真实 `App Secret`**。
   - 所有配置均在安装插件后通过「设置页」手动输入或导入，仅保存在浏览器私有的 `chrome.storage.local` 沙箱中。
2. **最小化权限控制**
   - 飞书自建应用只开通必要的多维表格权限，且仅在你指定的这**一张**目标多维表格中「添加文档应用」，即便凭证意外泄露，影响面也严格限制在单张收藏表内，且可随时在飞书开放平台一键重置 `App Secret`。
3. **多设备便捷同步（JSON 导入/导出）**
   - 插件设置页提供「导出配置 JSON」与「导入配置 JSON」按钮（以及手机快捷工具配置参数复制区），避免在电脑、手机浏览器之间重复手敲长字符串。
   - 导出文件仅用于设备间临时局域网/私密传输，导入完成后建议删除临时文件，切勿上传到公开仓库。

---

## 6. 未来演进预留点

1. **AI 自动摘要与标签推荐（两条无服务器路径）**：
   - **路径 1（插件端直连）**：表格保留 `AI 摘要` 列，插件设置页预留可选的 OpenAI 兼容接口配置（`Base URL` / `API Key` / `Model`，如 DeepSeek、Gemini、OpenAI），开启后在 Background Service Worker 中直连生成摘要（同样无 CORS 限制）。
   - **路径 2（飞书原生能力）**：不填任何外部 AI Key，直接在飞书多维表格内给 `AI 摘要` 列配置飞书自带的「AI 字段捷径 / 自动化总结」，零代码消耗。
2. **图片持久化转存（可选扩展）**：首期仅存图片/视频原始 URL，速度最快。若未来需要防删图，可在 `FeishuBitableClient` 中扩展飞书素材上传方法（`POST /open-apis/drive/v1/medias/upload_all`），插件后台同样可以直接拉取图片 Blob 并上传到飞书附件列，依然无需任何中间服务器！
3. **更多站点适配器**：微信公众号、小红书、GitHub、知乎等只需在 `apps/extension/src/extractors/` 下新增适配器并注册即可。
