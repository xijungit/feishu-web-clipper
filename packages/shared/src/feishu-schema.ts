// 飞书多维表格 15 个标准字段的单一事实来源（SDK 与一键建表脚本共用）

export interface FeishuFieldSpec {
  /** 飞书多维表格字段名（严格区分中英文与空格） */
  field_name: string;
  /** 飞书字段类型枚举：1=文本, 3=单选, 4=多选, 5=日期, 15=超链接 */
  type: 1 | 3 | 4 | 5 | 15;
  /** 可选字段属性（单选/多选选项或日期格式） */
  property?: Record<string, unknown>;
}

/** 标准字段名称常量，防止硬编码拼写漂移 */
export const FEISHU_FIELD_NAMES = {
  TITLE: '标题',
  PLATFORM: '来源平台',
  CLIP_TYPE: '收藏类型',
  CATEGORY: '内容分类',
  CONTENT: '正文内容',
  EXCERPT: '划词摘录',
  NOTE: '个人备注',
  AI_SUMMARY: 'AI 摘要',
  TAGS: '标签',
  AUTHOR: '作者',
  SOURCE_URL: '原文链接',
  CANONICAL_URL: '规范链接',
  MEDIA_URLS: '媒体链接',
  PUBLISHED_AT: '原文发布时间',
  CLIPPED_AT: '收藏时间',
} as const;

/** 默认预置来源平台选项 */
export const DEFAULT_PLATFORM_OPTIONS = [
  'X',
  '网页',
  '公众号',
  'GitHub',
  '小红书',
  '抖音',
  '其他',
] as const;

/** 默认预置收藏类型选项（用于区分整篇去重、划词追加与视频地址源） */
export const DEFAULT_CLIP_TYPE_OPTIONS = ['推文', '长文', '划词剪藏', '视频'] as const;

/** 默认预置自定义业务内容分类选项 */
export const DEFAULT_CATEGORY_OPTIONS = [
  'AI技术类',
  '生图提示词类',
  '生视频提示词类',
  '爆款选题文章',
  '免费资源类',
] as const;

/** 默认预置标签选项 */
export const DEFAULT_TAG_OPTIONS = ['待阅读', '深度好文', 'AI', '技术', '灵感', '商业'] as const;

/** 飞书多维表格标准 15 字段建表与校验清单 */
export const FEISHU_REQUIRED_FIELDS: readonly FeishuFieldSpec[] = [
  { field_name: FEISHU_FIELD_NAMES.TITLE, type: 1 },
  {
    field_name: FEISHU_FIELD_NAMES.PLATFORM,
    type: 3,
    property: {
      options: DEFAULT_PLATFORM_OPTIONS.map((name) => ({ name })),
    },
  },
  {
    field_name: FEISHU_FIELD_NAMES.CLIP_TYPE,
    type: 3,
    property: {
      options: DEFAULT_CLIP_TYPE_OPTIONS.map((name) => ({ name })),
    },
  },
  {
    field_name: FEISHU_FIELD_NAMES.CATEGORY,
    type: 3,
    property: {
      options: DEFAULT_CATEGORY_OPTIONS.map((name) => ({ name })),
    },
  },
  { field_name: FEISHU_FIELD_NAMES.CONTENT, type: 1 },
  { field_name: FEISHU_FIELD_NAMES.EXCERPT, type: 1 },
  { field_name: FEISHU_FIELD_NAMES.NOTE, type: 1 },
  { field_name: FEISHU_FIELD_NAMES.AI_SUMMARY, type: 1 },
  {
    field_name: FEISHU_FIELD_NAMES.TAGS,
    type: 4,
    property: {
      options: DEFAULT_TAG_OPTIONS.map((name) => ({ name })),
    },
  },
  { field_name: FEISHU_FIELD_NAMES.AUTHOR, type: 1 },
  { field_name: FEISHU_FIELD_NAMES.SOURCE_URL, type: 15 },
  { field_name: FEISHU_FIELD_NAMES.CANONICAL_URL, type: 1 },
  { field_name: FEISHU_FIELD_NAMES.MEDIA_URLS, type: 1 },
  {
    field_name: FEISHU_FIELD_NAMES.PUBLISHED_AT,
    type: 5,
    property: { date_formatter: 'yyyy/MM/dd HH:mm' },
  },
  {
    field_name: FEISHU_FIELD_NAMES.CLIPPED_AT,
    type: 5,
    property: { date_formatter: 'yyyy/MM/dd HH:mm' },
  },
];
