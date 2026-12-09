package com.feishuclipper.app.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * 飞书多维表格 15 个标准字段定义（与桌面插件 @clipper/shared 严格保持一致）
 */
object FeishuSchema {
    object FieldNames {
        const val TITLE = "标题"
        const val PLATFORM = "来源平台"
        const val CLIP_TYPE = "收藏类型"
        const val CATEGORY = "内容分类"
        const val CONTENT = "正文内容"
        const val EXCERPT = "划词摘录"
        const val NOTE = "个人备注"
        const val AI_SUMMARY = "AI 摘要"
        const val TAGS = "标签"
        const val AUTHOR = "作者"
        const val SOURCE_URL = "原文链接"
        const val CANONICAL_URL = "规范链接"
        const val MEDIA_URLS = "媒体链接"
        const val PUBLISHED_AT = "原文发布时间"
        const val CLIPPED_AT = "收藏时间"
    }

    /** 默认来源平台选项（含新增的抖音） */
    val DEFAULT_PLATFORM_OPTIONS = listOf("X", "网页", "公众号", "GitHub", "小红书", "抖音", "其他")

    /** 默认收藏类型选项（含新增的视频） */
    val DEFAULT_CLIP_TYPE_OPTIONS = listOf("推文", "长文", "划词剪藏", "视频")

    /** 默认内容分类选项 */
    val DEFAULT_CATEGORY_OPTIONS = listOf(
        "AI技术类",
        "生图提示词类",
        "生视频提示词类",
        "爆款选题文章",
        "免费资源类",
    )

    /** 默认标签选项 */
    val DEFAULT_TAG_OPTIONS = listOf("待阅读", "深度好文", "AI", "技术", "灵感", "商业")

    /** 标准 15 个字段元数据规格 */
    data class FieldSpec(
        val fieldName: String,
        val type: Int,
        val options: List<String>? = null,
        val dateFormatter: String? = null,
    )

    val REQUIRED_FIELDS = listOf(
        FieldSpec(FieldNames.TITLE, 1),
        FieldSpec(FieldNames.PLATFORM, 3, options = DEFAULT_PLATFORM_OPTIONS),
        FieldSpec(FieldNames.CLIP_TYPE, 3, options = DEFAULT_CLIP_TYPE_OPTIONS),
        FieldSpec(FieldNames.CATEGORY, 3, options = DEFAULT_CATEGORY_OPTIONS),
        FieldSpec(FieldNames.CONTENT, 1),
        FieldSpec(FieldNames.EXCERPT, 1),
        FieldSpec(FieldNames.NOTE, 1),
        FieldSpec(FieldNames.AI_SUMMARY, 1),
        FieldSpec(FieldNames.TAGS, 4, options = DEFAULT_TAG_OPTIONS),
        FieldSpec(FieldNames.AUTHOR, 1),
        FieldSpec(FieldNames.SOURCE_URL, 15),
        FieldSpec(FieldNames.CANONICAL_URL, 1),
        FieldSpec(FieldNames.MEDIA_URLS, 1),
        FieldSpec(FieldNames.PUBLISHED_AT, 5, dateFormatter = "yyyy/MM/dd HH:mm"),
        FieldSpec(FieldNames.CLIPPED_AT, 5, dateFormatter = "yyyy/MM/dd HH:mm"),
    )
}

/** 媒体链接条目 */
@Serializable
data class MediaItem(
    val type: String, // "image" 或 "video"
    val url: String,
    val alt: String? = null,
)

/** 单条收藏写入载荷 */
data class ClipPayload(
    val title: String,
    val url: String,
    val canonicalUrl: String? = null,
    val platform: String? = null,
    val clipType: String = "长文",
    val category: String? = null,
    val content: String = "",
    val excerpt: String? = null,
    val note: String? = null,
    val aiSummary: String? = null,
    val tags: List<String>? = null,
    val author: String? = null,
    val mediaUrls: List<MediaItem>? = null,
    val publishedAt: Long? = null,
    val mode: String = "auto", // auto | upsert | append
)

/** 飞书直连凭证配置 */
@Serializable
data class FeishuConfig(
    val appId: String = "",
    val appSecret: String = "",
    val appToken: String = "",
    val tableId: String = "",
    val baseUrl: String = "https://open.feishu.cn",
) {
    fun isComplete(): Boolean {
        return appId.isNotBlank() &&
            appSecret.isNotBlank() &&
            appToken.isNotBlank() &&
            tableId.isNotBlank() &&
            (baseUrl.startsWith("http://") || baseUrl.startsWith("https://"))
    }
}

/** 可选 AI 配置（与桌面插件 JSON 保持字段对齐） */
@Serializable
data class AiConfig(
    val enabled: Boolean = false,
    val baseUrl: String? = null,
    val apiKey: String? = null,
    val model: String = "deepseek-chat",
    val autoRefineTitle: Boolean = false,
)

/** 偏好配置（与桌面插件 JSON 保持字段对齐） */
@Serializable
data class PreferencesConfig(
    val defaultTags: List<String> = listOf("待阅读"),
    val defaultCategory: String = "",
    val rememberLastCategory: Boolean = true,
    val enableFloatingButton: Boolean = true,
    val hideFloatingOnTouch: Boolean = true,
    val enableXApiFallback: Boolean = true,
    val enableDesktopNotification: Boolean = true,
)

/** 与桌面浏览器插件 / 油猴脚本完全互通的设置 JSON 模型（version = 1） */
@Serializable
data class ExtensionSettings(
    val version: Int = 1,
    val feishu: FeishuConfig = FeishuConfig(),
    val ai: AiConfig = AiConfig(),
    val preferences: PreferencesConfig = PreferencesConfig(),
)

/** 兼容部分缺省字段的配置导入中间模型 */
@Serializable
data class PartialSettingsPayload(
    val version: Int = 1,
    val feishu: FeishuConfig,
    val ai: AiConfig = AiConfig(),
    val preferences: PreferencesConfig = PreferencesConfig(),
)

/** 收藏入库结果 */
data class SaveClipResult(
    val action: String, // "created" | "updated"
    val recordId: String,
    val canonicalUrl: String,
    val feishuRecordUrl: String,
)

/** 飞书字段类型不匹配描述 */
data class FieldTypeMismatch(
    val fieldName: String,
    val actualType: Int,
    val expectedType: Int,
)

/** 飞书连接与表结构检查结果 */
data class FeishuHealthResult(
    val connected: Boolean,
    val tableFieldCount: Int,
    val missingFields: List<String>,
    val typeMismatches: List<FieldTypeMismatch>,
)

/** 单个单选/多选字段的选项补充报告 */
data class FieldOptionsUpdated(
    val fieldName: String,
    val added: List<String>,
)

/** 一键建表/补齐字段报告 */
data class EnsureFieldsReport(
    val renamedPrimary: Boolean,
    val created: List<String>,
    val skipped: List<String>,
    val updatedOptions: List<FieldOptionsUpdated>,
    val typeMismatches: List<FieldTypeMismatch>,
)

/** 飞书标签与分类下拉选项集合 */
data class MetadataOptionsResult(
    val tags: List<String>,
    val categories: List<String>,
)

/** 本地收藏历史记录项 */
@Serializable
data class ClipHistoryItem(
    val id: String,
    val title: String,
    val url: String,
    val canonicalUrl: String,
    val platform: String,
    val clipType: String,
    val category: String = "",
    val action: String,
    val feishuRecordUrl: String,
    val clippedAt: Long,
)

/** 飞书 API 异常 */
class FeishuApiException(
    val code: String,
    override val message: String,
    val rawCode: Int? = null,
) : Exception(message)

/** JSON 解析小助手，供外部数据交换使用 */
@Serializable
data class BitableUrlParts(
    val appToken: String? = null,
    val tableId: String? = null,
    val baseUrl: String = "https://open.feishu.cn",
)
