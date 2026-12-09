# Feishu Web Clipper — 零服务器跨端网页抓取与飞书多维表格收藏系统

> 一套**彻底零服务器（Zero-Backend）、免云平台部署、跨桌面与移动端、重点深度适配 X.com（推文/长文/引用/串推）与通用网页**的内容剪藏系统。客户端直接对接 **飞书开放平台（`open.feishu.cn`）** 多维表格，国内直连极速稳定，完全免费。

## 核心能力

- **彻底零服务器、免部署运维**
  - 无需 Cloudflare、无需自购 VPS、无需配置域名或反向代理。
  - 浏览器插件的 Manifest V3 Background Service Worker 原生免受浏览器跨域（CORS）限制，直接携带本地配置请求 `open.feishu.cn`；手机原生 App 分享通过本地无 CORS 限制的快捷工具直连飞书。
- **跨端全覆盖（桌面 + 手机双通道）**
  - **桌面浏览器**：Chrome / Edge / Brave / Arc 原生 Manifest V3 插件。
  - **手机浏览器通道**：同一套插件直接运行于支持扩展的 Android 浏览器（Firefox Android / Edge Canary / Kiwi / Mises）。
  - **手机原生 App 分享通道**：
    - **Android**：开源免费 **HTTP Shortcuts** 一键导入 JSON 规则，直接出现在 X / 微信 / 小红书系统分享菜单，后台直连解析并写入飞书。
    - **iOS**：系统自带 **「快捷指令（Shortcuts）」** 直连编排，无需跳出当前 App，点分享即静默入库并弹顶部通知。
- **深度内容解析**
  - **X.com 深度专项适配**：覆盖普通推文、长推文（Note Tweet）、X Article 专栏长文、引用推文（Quote Tweet）、主作者串推（Self-Thread），以及高清图片/视频原始 URL。
  - **通用网页正文提取**：基于 `@mozilla/readability` 提取干净正文与元信息。
  - **划词选区剪藏**：选中网页任意段落/金句，通过悬浮按钮或右键菜单一键静默保存。
- **智能去重与可扩展性**
  - 图片与视频仅保留原始 URL，极速写入、零存储负担。
  - **智能去重**：整篇推文/长文按规范化 URL 自动查重并更新（合并标签）；划词剪藏允许同一网页多次追加独立记录。
  - **AI 摘要预留**：表格预留 `AI 摘要` 字段，插件后台预留可选 OpenAI 兼容接口钩子（默认关闭；后续既可填 DeepSeek/Gemini API Key，也可直接使用飞书多维表格自带的 AI 字段能力）。

---

## 文档导航

> 🚀 **普通用户 / 新手入门请直接看这里**：
> - 📖 **[完整安装与使用手册（零代码保姆版）](./docs/USER_GUIDE.md)**：从申请飞书接口、多维表格授权、电脑插件一键建表，到跨设备 JSON 同步与手机端（iOS/Android）全渠道教程。
> - 🎬 **[分享视频完整制作脚本（8~12分钟长视频）](./docs/VIDEO_SCRIPT.md)**：含 B站/YouTube/公众号标题封面方案、录前脱敏清单、完整分镜与逐字口播文案。

本仓库 `docs/` 目录另提供 7 份面向开发者的零服务器直连版技术设计文档：

| 序号 | 文档 | 核心内容 | 适用阶段 |
| :---: | :--- | :--- | :--- |
| 01 | [零服务器系统架构与技术选型方案](./docs/01-architecture.md) | 零后端直连架构、CORS 免限制原理、跨端双通道时序、本地凭证安全与多端配置同步 | 架构评审 |
| 02 | [飞书应用配置与多维表格设计规范](./docs/02-feishu-bitable-design.md) | 飞书权限开通、多维表格「添加文档应用」、14 个标准字段 Schema、本地 Token 缓存、一键建表脚本 | 环境初始化 |
| 03 | [内容抓取与 X.com 深度解析规范](./docs/03-extraction-spec.md) | 可扩展 Extractor 架构、X.com DOM 提取与移动端三级公开解析降级、Readability、URL 规范化 | 抓取核心开发 |
| 04 | [内部通信协议、飞书直连 SDK 与 AI 钩子](./docs/04-internal-protocol-and-sdk.md) | Zod 数据契约、插件内消息协议、`FeishuBitableClient` 直连 SDK、错误码体系与 AI 钩子预留 | 核心封装 |
| 05 | [浏览器插件交互与双端手机直连指南](./docs/05-client-ui-and-mobile-guide.md) | Popup 轻量编辑卡片、划词浮标/右键静默直存、Android HTTP Shortcuts 一键模板、iOS 快捷指令编排 | 客户端实现 |
| 06 | [本地构建、多端安装、配置同步与排查手册](./docs/06-build-install-and-ops.md) | 本地编译打包、桌面与手机浏览器安装、JSON 配置导入导出同步、常见故障排查矩阵 | 安装与运维 |
| 07 | [分阶段开发任务拆解与验收标准](./docs/07-development-roadmap.md) | M1~M4 里程碑 Task Checklist、端到端验收样例、可直接复制的 AI 分步开发提示词 | 执行与验收 |

---

## 推荐落地代码目录结构（极简 Monorepo 蓝图）

取消后端后，整个项目结构大幅精简，不再需要任何云端部署配置文件：

```text
feishu-web-clipper/
├── README.md                          # 项目总览与文档索引
├── package.json                       # pnpm workspace 根配置与统一脚本
├── pnpm-workspace.yaml                # workspace 包声明
├── tsconfig.base.json                 # 共享 TypeScript 编译配置
├── docs/                              # 完整体系化开发文档 (01 ~ 07)
├── packages/
│   └── shared/                        # 共享核心库（浏览器插件与本地脚本复用）
│       ├── package.json
│       └── src/
│           ├── schema.ts              # Zod 数据契约与本地配置 Schema
│           ├── url.ts                 # URL 规范化（去 utm/s/t，统一 x.com）
│           ├── platform.ts            # 来源平台自动识别器
│           ├── feishu-client.ts       # 飞书多维表格直连客户端（鉴权/查重/读写/标签）
│           ├── x-resolver.ts          # X.com 公开接口三级降级解析器（fxtwitter 等）
│           └── index.ts
├── apps/
│   └── extension/                     # 浏览器插件（WXT + Manifest V3 + Preact + Tailwind）
│       ├── wxt.config.ts              # 同时构建 chrome-mv3 与 firefox-mv3
│       └── src/
│           ├── entrypoints/
│           │   ├── background.ts      # 飞书直连入库、Token 本地缓存、右键菜单、Badge
│           │   ├── content.ts         # DOM 抓取监听、Shadow DOM 划词浮标、Toast 通知
│           │   ├── popup/             # 轻量预览编辑卡片（标题/标签/备注/直达链接）
│           │   └── options/           # 设置页（飞书4项配置、测试连接、JSON导入导出、AI预留）
│           ├── extractors/
│           │   ├── registry.ts        # 适配器注册中心
│           │   ├── x-extractor.ts     # X.com 深度专项 DOM 提取器
│           │   ├── readability.ts     # 通用网页 Readability 提取器
│           │   └── selection.ts       # 划词选区提取器
│           └── lib/
│               ├── storage.ts         # chrome.storage.local 封装（配置/Token/标签缓存）
│               └── ai-enricher.ts     # 可选 OpenAI 兼容 API 摘要钩子（默认关闭）
├── mobile-shortcuts/                  # 手机原生 App 系统分享直连配置模板
│   └── android-http-shortcuts.json    # Android HTTP Shortcuts 一键导入模板
└── scripts/
    └── init-feishu-table.ts           # 飞书多维表格 14 字段一键初始化/校验脚本
```

---

## 快速实施路径

1. **飞书准备**：按 [文档 02](./docs/02-feishu-bitable-design.md) 完成应用权限发布与目标多维表格「添加文档应用」授权（若此前泄露过 `App Secret` 建议顺手重置）。
2. **初始化表格**：在本地运行 `scripts/init-feishu-table.ts`，一键自动创建/校验 14 个标准字段。
3. **开发与加载插件**：按 [文档 07](./docs/07-development-roadmap.md) 构建 `apps/extension`，直接加载到桌面 Chrome/Edge 及手机 Firefox/Kiwi，在设置页填入飞书配置即可使用。
4. **配置手机原生 App 分享**：按 [文档 05](./docs/05-client-ui-and-mobile-guide.md) 在 Android 导入 HTTP Shortcuts 模板或在 iPhone 编排 4 步快捷指令，实现 X App / 微信 / 小红书系统分享直连入库。
