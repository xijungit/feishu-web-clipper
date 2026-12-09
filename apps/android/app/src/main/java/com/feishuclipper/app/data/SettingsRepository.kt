package com.feishuclipper.app.data

import android.content.Context
import com.feishuclipper.app.core.ClipHistoryItem
import com.feishuclipper.app.core.ExtensionSettings
import com.feishuclipper.app.core.FeishuSchema
import com.feishuclipper.app.core.PartialSettingsPayload
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * 桌面插件配置 JSON 纯逻辑编解码器（脱离 Android Context 便于单元测试）
 */
object SettingsCodec {
    val jsonFormat = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        prettyPrint = true
    }

    /** 解析并校验桌面插件 / 油猴脚本导出的配置 JSON（自动剥离 UTF-8 BOM） */
    fun importJson(rawText: String): ExtensionSettings {
        val cleaned = rawText.trim().removePrefix("\uFEFF")
        if (cleaned.isBlank()) {
            throw IllegalArgumentException("请先粘贴或选择配置 JSON 内容")
        }

        val partial = try {
            jsonFormat.decodeFromString<PartialSettingsPayload>(cleaned)
        } catch (e: Exception) {
            throw IllegalArgumentException("JSON 解析失败，请确认粘贴的是桌面端完整的配置 JSON：${e.message}")
        }

        val feishu = partial.feishu.copy(
            appId = partial.feishu.appId.trim(),
            appSecret = partial.feishu.appSecret.trim(),
            appToken = partial.feishu.appToken.trim(),
            tableId = partial.feishu.tableId.trim(),
            baseUrl = partial.feishu.baseUrl.trim().ifBlank { "https://open.feishu.cn" },
        )

        if (!feishu.isComplete()) {
            throw IllegalArgumentException("配置校验失败：缺少 App ID / App Secret / App Token / Table ID 中的必填项")
        }

        return ExtensionSettings(
            version = 1,
            feishu = feishu,
            ai = partial.ai,
            preferences = partial.preferences,
        )
    }

    /** 导出为与桌面浏览器插件、油猴脚本完全互通的标准配置 JSON */
    fun exportJson(settings: ExtensionSettings): String {
        return jsonFormat.encodeToString(settings)
    }
}

/**
 * Android 本地配置与收藏历史持久化仓库
 */
class SettingsRepository(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    companion object {
        private const val PREFS_NAME = "feishu_clipper_prefs"
        private const val KEY_SETTINGS_JSON = "settings_json"
        private const val KEY_FAST_SAVE_MODE = "fast_save_mode"
        private const val KEY_LAST_CATEGORY = "last_category"
        private const val KEY_CUSTOM_CATEGORIES = "custom_categories"
        private const val KEY_CACHED_CATEGORIES = "cached_categories"
        private const val KEY_CACHED_TAGS = "cached_tags"
        private const val KEY_HISTORY = "clip_history"
        private const val KEY_DISMISSED_CLIPBOARD_HASH = "dismissed_clipboard_hash"
        private const val MAX_HISTORY_COUNT = 50
    }

    fun loadSettings(): ExtensionSettings? {
        val raw = prefs.getString(KEY_SETTINGS_JSON, null) ?: return null
        return try {
            val decoded = SettingsCodec.jsonFormat.decodeFromString<ExtensionSettings>(raw)
            if (decoded.feishu.isComplete()) decoded else null
        } catch (_: Exception) {
            null
        }
    }

    fun loadRawSettings(): ExtensionSettings {
        val raw = prefs.getString(KEY_SETTINGS_JSON, null)
        if (!raw.isNullOrBlank()) {
            try {
                return SettingsCodec.jsonFormat.decodeFromString<ExtensionSettings>(raw)
            } catch (_: Exception) {
                // 忽略损坏文本，回退默认对象
            }
        }
        return ExtensionSettings()
    }

    fun saveSettings(settings: ExtensionSettings): ExtensionSettings {
        val normalized = settings.copy(
            version = 1,
            feishu = settings.feishu.copy(
                appId = settings.feishu.appId.trim(),
                appSecret = settings.feishu.appSecret.trim(),
                appToken = settings.feishu.appToken.trim(),
                tableId = settings.feishu.tableId.trim(),
                baseUrl = settings.feishu.baseUrl.trim().ifBlank { "https://open.feishu.cn" },
            ),
        )
        prefs.edit().putString(KEY_SETTINGS_JSON, SettingsCodec.jsonFormat.encodeToString(normalized)).apply()
        return normalized
    }

    fun importSettingsJson(rawJson: String): ExtensionSettings {
        val parsed = SettingsCodec.importJson(rawJson)
        return saveSettings(parsed)
    }

    fun exportSettingsJson(): String? {
        val current = loadSettings() ?: return null
        return SettingsCodec.exportJson(current)
    }

    fun isFastSaveMode(): Boolean = prefs.getBoolean(KEY_FAST_SAVE_MODE, false)

    fun setFastSaveMode(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_FAST_SAVE_MODE, enabled).apply()
    }

    fun loadLastSelectedCategory(): String = prefs.getString(KEY_LAST_CATEGORY, "").orEmpty()

    fun saveLastSelectedCategory(category: String) {
        prefs.edit().putString(KEY_LAST_CATEGORY, category.trim()).apply()
    }

    fun loadCustomCategories(): List<String> = decodeStringList(KEY_CUSTOM_CATEGORIES)

    fun addCustomCategory(category: String) {
        val clean = category.trim().take(40)
        if (clean.isEmpty()) return
        val next = (loadCustomCategories() + clean).distinct()
        prefs.edit().putString(KEY_CUSTOM_CATEGORIES, SettingsCodec.jsonFormat.encodeToString(next)).apply()
    }

    fun loadCachedMetadata(): Pair<List<String>, List<String>> {
        val cats = (decodeStringList(KEY_CACHED_CATEGORIES) + loadCustomCategories() + FeishuSchema.DEFAULT_CATEGORY_OPTIONS)
            .filter { it.isNotBlank() }
            .distinct()
        val tags = (decodeStringList(KEY_CACHED_TAGS).ifEmpty { FeishuSchema.DEFAULT_TAG_OPTIONS })
            .filter { it.isNotBlank() }
            .distinct()
        return cats to tags
    }

    fun saveCachedMetadata(categories: List<String>, tags: List<String>) {
        prefs.edit()
            .putString(KEY_CACHED_CATEGORIES, SettingsCodec.jsonFormat.encodeToString(categories.distinct()))
            .putString(KEY_CACHED_TAGS, SettingsCodec.jsonFormat.encodeToString(tags.distinct()))
            .apply()
    }

    fun loadHistory(): List<ClipHistoryItem> {
        val raw = prefs.getString(KEY_HISTORY, null) ?: return emptyList()
        return try {
            SettingsCodec.jsonFormat.decodeFromString<List<ClipHistoryItem>>(raw)
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun appendHistory(item: ClipHistoryItem) {
        val existing = loadHistory().filterNot { it.canonicalUrl == item.canonicalUrl && item.clipType != "划词剪藏" }
        val next = (listOf(item) + existing).take(MAX_HISTORY_COUNT)
        prefs.edit().putString(KEY_HISTORY, SettingsCodec.jsonFormat.encodeToString(next)).apply()
    }

    fun clearHistory() {
        prefs.edit().remove(KEY_HISTORY).apply()
    }

    fun getDismissedClipboardHash(): String = prefs.getString(KEY_DISMISSED_CLIPBOARD_HASH, "").orEmpty()

    fun setDismissedClipboardHash(hash: String) {
        prefs.edit().putString(KEY_DISMISSED_CLIPBOARD_HASH, hash).apply()
    }

    private fun decodeStringList(key: String): List<String> {
        val raw = prefs.getString(key, null) ?: return emptyList()
        return try {
            SettingsCodec.jsonFormat.decodeFromString<List<String>>(raw)
        } catch (_: Exception) {
            emptyList()
        }
    }
}
