// 可扩展网页内容提取器统一接口定义
import type { ClipInput } from '@clipper/shared';

export interface ExtractContext {
  /** 当前页面 Document 对象 */
  document: Document;
  /** 当前页面完整 URL */
  url: string;
  /** 用户当前选中的文本（可选） */
  selectionText?: string;
  /** 是否优先按划词剪藏模式提取 */
  preferSelection?: boolean;
}

export interface ContentExtractor {
  /** 适配器唯一标识，例如 'x-com' | 'readability' */
  readonly id: string;
  /** 优先级，数值越大越先匹配 */
  readonly priority: number;
  /** 判断当前页面是否适用本适配器 */
  match(url: URL, doc: Document): boolean;
  /** 执行同步或异步内容提取（如等待折叠推文展开） */
  extract(ctx: ExtractContext): Promise<Partial<ClipInput> | null>;
}
