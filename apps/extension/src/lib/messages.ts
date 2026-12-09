// 插件内部强类型通信协议（Popup / Options / Content Script <-> Background Service Worker）
import type {
  ActionResponse,
  ClipInput,
  EnsureFieldsReport,
  FeishuConfigInput,
  FeishuHealthResult,
  SaveClipResult,
} from '@clipper/shared';
import type { EnrichResult } from './ai-enricher.js';

/** 提取当前页面正文或划词请求 */
export interface ExtractPageMessage {
  type: 'EXTRACT_PAGE';
  payload?: {
    /** 若当前存在划词选区，是否优先提取划词剪藏 */
    preferSelection?: boolean;
  };
}

/** 保存单条收藏至飞书请求 */
export interface SaveClipMessage {
  type: 'SAVE_CLIP';
  payload: ClipInput & {
    /** 若为静默触发（划词浮标/右键菜单），自动补全默认分类 */
    silent?: boolean;
    /** 触发本次保存的来源标签页 ID（便于 Popup 保存后同步向网页推送高亮 Toast） */
    sourceTabId?: number;
  };
}

/** 获取飞书多维表格「标签」与「内容分类」选项（带 10 分钟本地缓存） */
export interface GetMetadataMessage {
  type: 'GET_METADATA';
  payload?: {
    forceRefresh?: boolean;
  };
}

/** 兼容旧版标签查询消息 */
export interface GetTagsMessage {
  type: 'GET_TAGS';
  payload?: {
    forceRefresh?: boolean;
  };
}

/** 测试飞书凭证连通性与 15 个标准字段完整性 */
export interface TestConnectionMessage {
  type: 'TEST_CONNECTION';
  payload: FeishuConfigInput;
}

/** 一键在目标飞书多维表格补齐缺失的标准字段（如新增「内容分类」列） */
export interface SyncFieldsMessage {
  type: 'SYNC_FIELDS';
  payload: FeishuConfigInput;
}

/** 由 Background 向当前标签页 Content Script 推送非阻塞醒目 Toast 提示 */
export interface ShowToastMessage {
  type: 'SHOW_TOAST';
  payload: {
    kind: 'success' | 'error' | 'info';
    text: string;
    detail?: string;
    category?: string;
    linkUrl?: string;
    linkLabel?: string;
  };
}

/** 由 Popup 请求 Background 主动用公开接口补全 X.com 推文 */
export interface ResolveXPostMessage {
  type: 'RESOLVE_X_POST';
  payload: {
    url: string;
  };
}

/** 由 Popup 主动触发 AI 提炼核心标题、摘要与推荐分类 */
export interface AiRefineMessage {
  type: 'AI_REFINE';
  payload: {
    title: string;
    content: string;
  };
}

/** 由 Popup 请求 Background 解析并还原分享口令/短链（抖音、小红书、B站等） */
export interface ResolveShareLinkMessage {
  type: 'RESOLVE_SHARE_LINK';
  payload: {
    rawText: string;
  };
}

export type RuntimeMessage =
  | ExtractPageMessage
  | SaveClipMessage
  | GetMetadataMessage
  | GetTagsMessage
  | TestConnectionMessage
  | SyncFieldsMessage
  | ShowToastMessage
  | ResolveXPostMessage
  | AiRefineMessage
  | ResolveShareLinkMessage;

export interface TagsResult {
  tags: string[];
  fromCache: boolean;
}

export interface MetadataOptionsResult {
  tags: string[];
  categories: string[];
  fromCache: boolean;
}

export type RuntimeResponseMap = {
  EXTRACT_PAGE: ActionResponse<ClipInput>;
  SAVE_CLIP: ActionResponse<SaveClipResult>;
  GET_METADATA: ActionResponse<MetadataOptionsResult>;
  GET_TAGS: ActionResponse<TagsResult>;
  TEST_CONNECTION: ActionResponse<FeishuHealthResult>;
  SYNC_FIELDS: ActionResponse<EnsureFieldsReport>;
  SHOW_TOAST: ActionResponse<{ shown: true }>;
  RESOLVE_X_POST: ActionResponse<ClipInput | null>;
  AI_REFINE: ActionResponse<EnrichResult>;
  RESOLVE_SHARE_LINK: ActionResponse<ClipInput>;
};

/**
 * 向 Background Service Worker 发送类型安全的消息
 */
export async function sendRuntimeMessage<T extends RuntimeMessage>(
  message: T
): Promise<RuntimeResponseMap[T['type']]> {
  const response = await browser.runtime.sendMessage(message);
  if (!response || typeof response !== 'object') {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: '后台服务未返回有效响应，请刷新扩展后重试',
      },
    } as RuntimeResponseMap[T['type']];
  }
  return response as RuntimeResponseMap[T['type']];
}
