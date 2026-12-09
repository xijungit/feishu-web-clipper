# 07 - 分阶段开发任务拆解与验收标准 (Roadmap)

取消中间云端服务器后，整体开发周期大幅缩短、调试链路完全本地化。以下将项目拆解为 **4 个清晰可交付的里程碑（M1 ~ M4）**，每个阶段附带具体验收标准与可直接复制的 AI 分步开发提示词。

---

## 里程碑总览

```mermaid
flowchart LR
    M1["M1: 底座与飞书直连 SDK\nMonorepo + Shared + 建表脚本 + 直连单测"] --> M2["M2: 浏览器插件核心\nWXT + X.com/Readability + Popup + 设置页"]
    M2 --> M3["M3: 极速静默交互与手机浏览器\n划词浮标 + 右键静默 + Firefox/Kiwi 适配"]
    M3 --> M4["M4: 手机原生分享与可选 AI\nAndroid HTTP Shortcuts + iOS 快捷指令 + AI 钩子"]
```

---

## M1：Monorepo 底座、飞书多维表格与直连 SDK

**目标**：先在纯 TypeScript / Node 环境下跑通「飞书 14 字段一键建表 -> X.com 链接解析 -> `FeishuBitableClient` 智能去重直连写入飞书多维表格」完整闭环。

### 任务清单 (Checklist)
- [ ] 初始化 `pnpm workspace`（`package.json`、`pnpm-workspace.yaml`、`tsconfig.base.json`、`.gitignore` 确保忽略 `.env*`）
- [ ] 创建 `packages/shared`：
  - [ ] `schema.ts`：定义 `ClipPayloadSchema`、`FeishuConfigSchema`、`AiConfigSchema`、`ExtensionSettingsSchema`
  - [ ] `url.ts` & `platform.ts`：实现 `normalizeUrl`、`detectPlatform` 并编写 Vitest 单元测试
  - [ ] `feishu-client.ts`：实现 `FeishuBitableClient`（`TokenStore` 注入、Token 过期自动重试、限流重试、`checkHealth`、`listTagOptions`、`saveClip` 智能查重与标签合并）
  - [ ] `x-resolver.ts`：实现 `fxtwitter -> vxtwitter -> Syndication` 三级公开接口降级解析器
- [ ] 创建 `scripts/init-feishu-table.ts` 并在真实飞书多维表格中运行，完成 14 个标准字段创建与校验
- [ ] 编写本地集成验证脚本，对 `https://x.com/0xmomonifty/status/2127638310596325747` 执行真实写入与去重更新自测

### M1 验收标准
1. `packages/shared` 全部单元测试通过（覆盖 `twitter.com`、`?s=46&t=xxx`、`utm_*` 清洗与平台识别）。
2. `FeishuBitableClient.checkHealth()` 返回 `connected: true` 且 `missingFields: []`。
3. 连续两次调用 `saveClip()` 写入 `https://x.com/0xmomonifty/status/2127638310596325747`（第二次带 `?s=20&t=abc` 和新标签）：
   - 第一次返回 `action: "created"`，飞书多维表格成功写入作者、正文、原始图片/视频链接与超链接；
   - 第二次返回 `action: "updated"`，飞书无重复行且标签正确取并集。
4. 以 `clipType: "划词剪藏"` 写入同一链接时返回 `action: "created"`，追加为独立行不覆盖整篇记录。

---

## M2：浏览器插件核心（WXT + X.com 深度适配器 + Popup + 设置页）

**目标**：在桌面 Chrome / Edge 加载插件后，直接填入飞书配置即可对 X.com 与任意网页进行预览编辑并直连写入飞书。

### 任务清单 (Checklist)
- [ ] 使用 WXT + Preact + Tailwind CSS 初始化 `apps/extension`（`wxt.config.ts` 精确配置 `host_permissions` 与 `optional_host_permissions`，支持 `chrome-mv3` 与 `firefox-mv3` 构建）
- [ ] 实现 `lib/storage.ts`：基于 `chrome.storage.local` 封装配置读写、`ChromeTokenStore`（Token 持久化缓存）与 10 分钟标签缓存
- [ ] 实现 `extractors/`：
  - [ ] `registry.ts`：职责链调度中心
  - [ ] `x-extractor.ts`：精准主推文定位、Note Tweet 自动展开、X Article 长文、Quote Tweet 引用、Self-Thread 主作者串推、`name=orig` 高清原图与视频链接提取
  - [ ] `readability.ts`：DOM 克隆 + `@mozilla/readability` + 轻量 Markdown 转换 + 元数据提取
  - [ ] `selection.ts`：划词选区提取
- [ ] 实现 `entrypoints/background.ts`：统一处理 `SAVE_CLIP`、`GET_TAGS`、`TEST_CONNECTION`（含 X.com DOM 异常时 `x-resolver` 自动补全）
- [ ] 实现 `entrypoints/options/`：飞书 4 项配置表单、「测试连接并检查表结构」按钮、**一键导出/导入配置 JSON**、偏好开关与可选 AI 折叠配置区
- [ ] 实现 `entrypoints/popup/`：轻量预览编辑卡片（平台徽章、类型切换、标题/正文预览、飞书标签 Chips 点选+新建、备注框、保存与直达飞书链接）

### M2 验收标准
1. 在 Chrome/Edge 打开设置页填入飞书配置 -> 点击「测试连接」显示绿色 `14/14 字段校验通过`。
2. 打开 `https://x.com/0xmomonifty/status/2127638310596325747` 点插件图标 -> 500ms 内准确预览作者、正文与图片数 -> 点击保存后直连写入飞书，点击直达链接能打开对应记录。
3. 在任意技术文章页点插件图标 -> 干净提取正文（无导航/广告噪声）并成功入库。
4. 导出配置 JSON -> 清空配置 -> 重新导入配置 JSON -> 所有设置瞬间还原。

---

## M3：极速静默交互与手机浏览器适配

**目标**：补齐高频阅读场景下的「零弹窗一键静默保存」，并验证在手机浏览器上的流畅体验。

### 任务清单 (Checklist)
- [ ] 在 `entrypoints/content.ts` 实现 Shadow DOM 隔离的 **划词悬浮按钮**（150ms 防抖、输入框排除、`pointer: coarse` 触屏设备自动隐藏开关）
- [ ] 在 `entrypoints/content.ts` 实现页面右上角非阻塞 **Toast 通知组件**（支持点击查看飞书记录）
- [ ] 在 `entrypoints/background.ts` 注册右键菜单（「静默收藏选中内容到飞书」、「静默收藏当前页面到飞书」）与图标 Badge 短暂状态反馈（`✓` / `!`）
- [ ] 完善 Popup 手机响应式排版（`min(380px, 100vw)`、触控按钮 `>= 44px`；打开 Popup 时若页面存在选中文本自动切换为「划词剪藏」模式）
- [ ] 构建 `chrome-mv3`（`.zip`）与 `firefox-mv3` 产物，并在 Android 手机浏览器（Kiwi / Firefox Android）加载实测

### M3 验收标准
1. 桌面划词 -> 点悬浮图标 -> 无弹窗打断，2 秒内右上角弹 Toast 成功提示，飞书新增一条 `划词剪藏` 记录；同页面第二次划词追加独立行。
2. 右键空白处选「静默收藏当前页面到飞书」-> 后台完成抓取与去重更新并弹 Toast。
3. 手机浏览器导入桌面导出的配置 JSON 后，打开 X.com 推文点击插件图标可单手流畅完成收藏。

---

## M4：手机原生 App 分享直连与可选 AI 增强

**目标**：打通 X App / 微信 / 小红书 / Safari 的系统级分享直连，并落地可选 AI 摘要钩子。

### 任务清单 (Checklist)
- [ ] 编写并测试 `mobile-shortcuts/android-http-shortcuts.json` 一键导入模板（内置 4 个飞书全局变量 + 接收系统分享的 `收藏到飞书` 直连脚本，支持 `fxtwitter` 解析与飞书查重更新）
- [ ] 在 iPhone 上按 [文档 05](./05-client-ui-and-mobile-guide.md) 完成「收藏到飞书」快捷指令编排并实测
- [ ] 实现 `apps/extension/src/lib/ai-enricher.ts`（默认关闭；在设置页开启并授权自定义大模型域名后，自动生成中文摘要写入「AI 摘要」列，失败静默降级不阻断保存）

### M4 验收标准
1. Android 手机在 X App 打开 `https://x.com/0xmomonifty/status/2127638310596325747` -> 点分享 -> 选 HTTP Shortcuts「收藏到飞书」-> 飞书多维表格出现完整推文、作者与高清原图/视频链接，且与插件收藏同一链接时能命中去重更新。
2. iOS 手机在 X App 或 Safari 点分享 -> 选「收藏到飞书」-> 停留在原 App 不跳转，顶部弹出成功通知。
3. 开启可选 AI 摘要（或在飞书多维表格开启原生 AI 字段）后，`AI 摘要` 列正确产出简洁中文总结。

---

## 附：分阶段交给 AI 编程助手的推荐提示词

后续进入写代码阶段时，直接复制以下任意一段指令即可按文档精准落地：

- **启动 M1**：
  > 请阅读 `README.md` 与 `docs/01~04`，按零服务器直连架构帮我初始化 pnpm Monorepo、`packages/shared`（含 Zod Schema、`normalizeUrl`、`FeishuBitableClient`、`x-resolver` 与 Vitest 单元测试）以及 `scripts/init-feishu-table.ts`，并运行测试确保全部通过。
- **启动 M2 & M3**：
  > 请阅读 `docs/03-extraction-spec.md`、`docs/04-internal-protocol-and-sdk.md` 和 `docs/05-client-ui-and-mobile-guide.md`，在 `apps/extension` 中使用 WXT + Preact + Tailwind CSS 实现零服务器直连飞书的浏览器插件（含 X.com 深度提取器、Readability 提取器、Shadow DOM 划词浮标、右键静默菜单、Popup 预览卡片、Options 设置页与 JSON 导入导出同步），并验证 `chrome-mv3` 与 `firefox-mv3` 均构建成功。
- **启动 M4**：
  > 请阅读 `docs/05-client-ui-and-mobile-guide.md`，帮我生成可直接导入 Android HTTP Shortcuts App 的 `mobile-shortcuts/android-http-shortcuts.json` 完整模板，并在 `apps/extension/src/lib/ai-enricher.ts` 中补齐可选 OpenAI 兼容 AI 摘要钩子（默认关闭、支持 `optional_host_permissions` 动态授权）。
