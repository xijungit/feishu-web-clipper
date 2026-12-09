# 04 - 内部通信协议、飞书直连 SDK 与 AI 钩子规范

在零服务器架构下，原本运行在云端的接口层全部下沉为**本地强类型模块**：
1. `packages/shared` 中的 **Zod 契约与 `FeishuBitableClient` 直连 SDK**；
2. 浏览器插件内部（Popup / Options / Content Script <-> Background Service Worker）的**强类型消息协议**；
3. 插件后台预留的**可选 OpenAI 兼容 AI 增强钩子**。

---

## 1. 公共数据契约 (`packages/shared/src/schema.ts`)

```typescript
// packages/shared/src/schema.ts
import { z } from 'zod';

// 来源平台枚举（与飞书「来源平台」单选字段严格一致）
export const PlatformEnum = z.enum(['X', '网页', '公众号', 'GitHub', '小红书', '其他']);

// 收藏类型枚举（与飞书「收藏类型」单选字段严格一致）
export const ClipTypeEnum = z.enum(['推文', '长文', '划词剪藏']);

// 媒体项（仅保存原始 URL）
export const MediaItemSchema = z.object({
  type: z.enum(['image', 'video']),
  url: z.string().url(),
  alt: z.string().max(200).optional(),
});

// 单条收藏标准结构（抓取层 -> Background -> FeishuBitableClient 统一流转）
export const ClipPayloadSchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(300),
  url: z.string().url('原文链接必须是合法 URL'),
  canonicalUrl: z.string().url().optional(), // 若未传，写入前自动调用 normalizeUrl 计算
  platform: PlatformEnum.optional(),         // 若未传，写入前自动调用 detectPlatform 识别
  clipType: ClipTypeEnum.default('长文'),
  content: z.string().max(100_000).default(''),
  excerpt: z.string().max(20_000).optional(),
  note: z.string().max(5_000).optional(),
  aiSummary: z.string().max(2_000).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
  author: z.string().trim().max(150).optional(),
  mediaUrls: z.array(MediaItemSchema).max(30).optional(),
  publishedAt: z.number().int().positive().optional(), // 13 位 Unix 毫秒时间戳
  // auto: 划词剪藏走 append，推文/长文走 upsert
  mode: z.enum(['auto', 'upsert', 'append']).default('auto'),
});

// 飞书直连本地配置（仅保存在浏览器 chrome.storage.local，绝不硬编码）
export const FeishuConfigSchema = z.object({
  appId: z.string().trim().min(1, '请填写飞书 App ID'),
  appSecret: z.string().trim().min(1, '请填写飞书 App Secret'),
  appToken: z.string().trim().min(1, '请填写多维表格 App Token'),
  tableId: z.string().trim().min(1, '请填写数据表 Table ID'),
  baseUrl: z.string().url().default('https://open.feishu.cn'),
});

// 可选 AI 增强配置（默认关闭，兼容 DeepSeek / Gemini / OpenAI）
export const AiConfigSchema = z.object({
  enabled: z.boolean().default(false),
  baseUrl: z.string().url().optional(), // 如 https://api.deepseek.com/v1
  apiKey: z.string().trim().optional(),
  model: z.string().trim().default('deepseek-chat'),
});

// 插件完整本地配置（支持一键导入/导出 JSON 实现跨设备同步）
export const ExtensionSettingsSchema = z.object({
  version: z.literal(1).default(1),
  feishu: FeishuConfigSchema,
  ai: AiConfigSchema.default({ enabled: false, model: 'deepseek-chat' }),
  preferences: z
    .object({
      defaultTags: z.array(z.string()).default(['待阅读']),
      enableFloatingButton: z.boolean().default(true),
      hideFloatingOnTouch: z.boolean().default(true), // 手机浏览器自动隐藏划词浮标
      enableXApiFallback: z.boolean().default(true),  // X.com DOM 失败时用 fxtwitter 补全
    })
    .default({}),
});

export type Platform = z.infer<typeof PlatformEnum>;
export type ClipType = z.infer<typeof ClipTypeEnum>;
export type ClipPayload = z.infer<typeof ClipPayloadSchema>;
export type FeishuConfig = z.infer<typeof FeishuConfigSchema>;
export type AiConfig = z.infer<typeof AiConfigSchema>;
export type ExtensionSettings = z.infer<typeof ExtensionSettingsSchema>;
```

---

## 2. 插件内部消息通信协议 (`chrome.runtime.sendMessage`)

浏览器插件各模块职责严格分离：**Content Script 只做 DOM 抓取和 Toast 提示，Popup/Options 只做 UI 交互，所有对外网络请求（飞书 API、fxtwitter 补全、可选 AI 调用）统一收口在 Background Service Worker 执行**（确保 100% 免 CORS 且单点管理 Token 缓存）。

### 2.1 消息类型定义

| 消息类型 (`type`) | 发送方 -> 接收方 | 请求参数 (`payload`) | 响应数据 (`data`) |
| :--- | :--- | :--- | :--- |
| `EXTRACT_PAGE` | Popup / Background -> Content Script | `{ preferSelection?: boolean }` | `ClipPayload`（已提取页面正文、媒体与元信息） |
| `SAVE_CLIP` | Popup / Content Script -> Background | `ClipPayload` | `{ action: 'created' \| 'updated', recordId, canonicalUrl, feishuRecordUrl }` |
| `GET_TAGS` | Popup -> Background | `{ forceRefresh?: boolean }` | `{ tags: string[] }`（本地缓存 10 分钟） |
| `TEST_CONNECTION` | Options -> Background | `FeishuConfig` | `{ connected: boolean, tableFieldCount: number, missingFields: string[] }` |
| `SHOW_TOAST` | Background -> Content Script | `{ kind: 'success' \| 'error', text: string, linkUrl?: string }` | `{ shown: true }` |

### 2.2 统一消息返回结构

```typescript
export type ActionResponse<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: {
        code: ErrorCode;
        message: string; // 直接展示给用户的中文错误提示
        rawCode?: number; // 飞书原始错误码，便于排查
      };
    };

export type ErrorCode =
  | 'NOT_CONFIGURED'
  | 'INVALID_PAYLOAD'
  | 'FEISHU_AUTH_FAILED'
  | 'FEISHU_PERMISSION_DENIED'
  | 'FEISHU_SCHEMA_MISMATCH'
  | 'FEISHU_RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'INTERNAL_ERROR';
```

---

## 3. 飞书直连 SDK 设计 (`packages/shared/src/feishu-client.ts`)

`FeishuBitableClient` 纯依赖标准 `fetch`，可同时运行在浏览器插件 Background Service Worker、Node.js 单元测试和初始化脚本中。

### 3.1 核心方法清单

```typescript
export class FeishuBitableClient {
  constructor(
    private readonly config: FeishuConfig,
    private readonly tokenStore: TokenStore
  ) {}

  /**
   * 1. 健康检查：验证凭证有效、具备表格读写权限，并核对 14 个标准字段是否齐全
   */
  async checkHealth(): Promise<{
    connected: boolean;
    tableFieldCount: number;
    missingFields: string[];
  }>;

  /**
   * 2. 读取多维表格「标签」多选字段的所有选项
   */
  async listTagOptions(): Promise<string[]>;

  /**
   * 3. 核心入库入口（内置 URL 规范化、字段截断保护、智能查重与标签合并）
   * - mode === 'append' 或 clipType === '划词剪藏'：直接新增
   * - 其余：按「规范链接 + 收藏类型 != 划词剪藏」查重，命中则更新，未命中则新增
   */
  async saveClip(input: ClipPayload): Promise<{
    action: 'created' | 'updated';
    recordId: string;
    canonicalUrl: string;
    feishuRecordUrl: string;
  }>;
}
```

### 3.2 内置容错机制

1. **Token 失效自动自愈**：如果任何业务接口返回飞书错误码 `99991663` / `99991661`（Token 失效），SDK 自动调用 `tokenStore.clear()`，重新换取 Token 并静默重试原请求 1 次。
2. **限流退避重试**：收到飞书 `1254607`（QPS 限流）或 HTTP `429` 时，延迟 500ms 自动重试 1 次。
3. **正文超长截断**：`正文内容` 超过 48,000 字符时自动截断并在末尾附加 `\n\n[正文超长已截断，完整内容请查看原文链接]`，避免触发飞书单元格长度报错。
4. **直达链接生成**：写入成功后按 `https://feishu.cn/base/${appToken}?table=${tableId}&record=${recordId}` 生成可点击跳转链接。

---

## 4. 可选 AI 摘要增强钩子 (`apps/extension/src/lib/ai-enricher.ts`)

首期默认关闭（`settings.ai.enabled = false`），不产生任何外部请求与费用。开启后由插件 Background Service Worker 直连任意 OpenAI 兼容接口（如 DeepSeek、Gemini OpenAI 兼容端点、硅基流动等），**任何 AI 失败均静默降级，绝对不阻断正常收藏入库**：

```typescript
// apps/extension/src/lib/ai-enricher.ts
import type { AiConfig } from '@clipper/shared';

export interface EnrichResult {
  aiSummary?: string;
  suggestedTags?: string[];
}

/**
 * 可选 AI 摘要生成钩子（运行在插件 Background Service Worker 中）
 * 注意：首次配置自定义 baseUrl 时，Options 页需通过 chrome.permissions.request 申请对应域名的访问权限
 */
export async function enrichContentWithAi(
  input: { title: string; content: string; existingTags: string[] },
  aiConfig: AiConfig
): Promise<EnrichResult> {
  if (!aiConfig.enabled || !aiConfig.baseUrl || !aiConfig.apiKey || !input.content.trim()) {
    return {};
  }

  try {
    const endpoint = `${aiConfig.baseUrl.replace(/\/$/, '')}/chat/completions`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aiConfig.apiKey}`,
      },
      body: JSON.stringify({
        model: aiConfig.model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              '你是内容整理助手。请用简体中文对给定文章/推文输出严格 JSON：{"summary":"不超过80字的核心摘要","tags":["最多3个简短标签"]}。优先从已有标签挑选。',
          },
          {
            role: 'user',
            content: `已有标签：${input.existingTags.join(', ')}\n标题：${input.title}\n正文：${input.content.slice(0, 4000)}`,
          },
        ],
      }),
    });

    if (!resp.ok) return {};
    const data = (await resp.json()) as any;
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return {};

    const parsed = JSON.parse(raw) as { summary?: string; tags?: string[] };
    return {
      aiSummary: typeof parsed.summary === 'string' ? parsed.summary.trim() : undefined,
      suggestedTags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 3) : undefined,
    };
  } catch (err) {
    // 任何网络或解析异常仅记录警告，确保不影响主流程写入飞书
    console.warn('[AI Enricher] 自动摘要失败，已降级跳过:', err);
    return {};
  }
}
```

> **零配置替代方案**：如果你不想申请或配置任何外部大模型 API Key，直接保持插件 `AI 增强` 为关闭状态，前往飞书多维表格给 `AI 摘要` 列开启飞书自带的「AI 字段捷径（基于正文内容自动总结）」，即可实现 0 额外配置的自动摘要！
