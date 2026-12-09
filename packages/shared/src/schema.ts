// 核心数据契约、插件本地配置 Schema 与内部消息类型定义
import { z } from 'zod';
import { DEFAULT_CLIP_TYPE_OPTIONS, DEFAULT_PLATFORM_OPTIONS } from './feishu-schema.js';

/** 来源平台枚举（与飞书「来源平台」单选字段严格一致） */
export const PlatformEnum = z.enum(DEFAULT_PLATFORM_OPTIONS);

/** 收藏类型枚举（与飞书「收藏类型」单选字段严格一致） */
export const ClipTypeEnum = z.enum(DEFAULT_CLIP_TYPE_OPTIONS);

/** 媒体链接项（仅保存原始 URL，不转存文件） */
export const MediaItemSchema = z.object({
  type: z.enum(['image', 'video']),
  url: z.string().url('媒体链接必须是合法 URL'),
  alt: z.string().max(200).optional(),
});

/** 单条收藏标准载荷（抓取层 -> Background -> FeishuBitableClient） */
export const ClipPayloadSchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(300),
  url: z.string().url('原文链接必须是合法 URL'),
  canonicalUrl: z.string().url().optional(),
  platform: PlatformEnum.optional(),
  clipType: ClipTypeEnum.default('长文'),
  /** 自定义内容分类（对应飞书「内容分类」单选列，可留空或自定义新建） */
  category: z.string().trim().max(40).optional(),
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

/** 飞书直连本地配置（仅存于终端本地存储，严禁硬编码） */
export const FeishuConfigSchema = z.object({
  appId: z.string().trim().min(1, '请填写飞书 App ID'),
  appSecret: z.string().trim().min(1, '请填写飞书 App Secret'),
  appToken: z.string().trim().min(1, '请填写多维表格 App Token'),
  tableId: z.string().trim().min(1, '请填写数据表 Table ID'),
  baseUrl: z.string().url().default('https://open.feishu.cn'),
});

/** 可选 AI 摘要与核心标题提炼配置（默认关闭，兼容 OpenAI 协议） */
export const AiConfigSchema = z.object({
  enabled: z.boolean().default(false),
  baseUrl: z.string().url().optional(),
  apiKey: z.string().trim().optional(),
  model: z.string().trim().default('deepseek-chat'),
  /** 保存前是否自动使用 AI 提炼精简标题与推荐分类 */
  autoRefineTitle: z.boolean().default(false),
});

/** 插件完整本地配置（支持一键导入/导出 JSON 实现跨设备同步） */
export const ExtensionSettingsSchema = z.object({
  version: z.literal(1).default(1),
  feishu: FeishuConfigSchema,
  ai: AiConfigSchema.default({ enabled: false, model: 'deepseek-chat', autoRefineTitle: false }),
  preferences: z
    .object({
      defaultTags: z.array(z.string()).default(['待阅读']),
      /** 右键/划词静默收藏时自动填入的默认内容分类（留空表示不自动填） */
      defaultCategory: z.string().trim().max(40).default(''),
      /** 弹窗中自动记住上次手动选中的内容分类 */
      rememberLastCategory: z.boolean().default(true),
      enableFloatingButton: z.boolean().default(true),
      hideFloatingOnTouch: z.boolean().default(true),
      enableXApiFallback: z.boolean().default(true),
      /** 收藏完成时允许使用浏览器系统桌面通知兜底提醒 */
      enableDesktopNotification: z.boolean().default(true),
    })
    .default({}),
});

export type Platform = z.infer<typeof PlatformEnum>;
export type ClipType = z.infer<typeof ClipTypeEnum>;
export type MediaItem = z.infer<typeof MediaItemSchema>;
export type ClipPayload = z.infer<typeof ClipPayloadSchema>;
export type ClipInput = z.input<typeof ClipPayloadSchema>;
export type FeishuConfig = z.infer<typeof FeishuConfigSchema>;
export type FeishuConfigInput = z.input<typeof FeishuConfigSchema>;
export type AiConfig = z.infer<typeof AiConfigSchema>;
export type ExtensionSettings = z.infer<typeof ExtensionSettingsSchema>;

/** 统一错误码定义 */
export type ErrorCode =
  | 'NOT_CONFIGURED'
  | 'INVALID_PAYLOAD'
  | 'FEISHU_AUTH_FAILED'
  | 'FEISHU_PERMISSION_DENIED'
  | 'FEISHU_SCHEMA_MISMATCH'
  | 'FEISHU_RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'INTERNAL_ERROR';

/** 插件内部动作响应封装 */
export type ActionResponse<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: {
        code: ErrorCode;
        message: string;
        rawCode?: number;
      };
    };

/** 保存收藏成功后的返回结构 */
export interface SaveClipResult {
  action: 'created' | 'updated';
  recordId: string;
  canonicalUrl: string;
  feishuRecordUrl: string;
}

/** 飞书连接与表结构健康检查结果 */
export interface FeishuHealthResult {
  connected: boolean;
  tableFieldCount: number;
  missingFields: string[];
  typeMismatches: Array<{ fieldName: string; actualType: number; expectedType: number }>;
}
