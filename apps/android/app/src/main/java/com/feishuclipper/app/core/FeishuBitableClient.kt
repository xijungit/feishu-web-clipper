package com.feishuclipper.app.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/**
 * 飞书多维表格直连客户端（零服务器架构核心，支持 Token 自动刷新、无损补列补选项与规范链接精准去重）
 */
class FeishuBitableClient(
    private val config: FeishuConfig,
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build(),
    private val retryDelayMs: Long = 500L,
) {
    private val baseUrl = config.baseUrl.trimEnd('/')
    private val json = Json { ignoreUnknownKeys = true }
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private var cachedAppId: String? = null
    private var cachedToken: String? = null
    private var tokenExpiresAt: Long = 0L

    companion object {
        private const val TOKEN_REFRESH_BUFFER_MS = 10 * 60 * 1000L
        private const val MAX_CELL_TEXT_LENGTH = 48_000
        private val TOKEN_INVALID_CODES = setOf(99991661, 99991663, 99991664)
        private val PERMISSION_DENIED_CODES = setOf(91402, 91403, 1254002, 99991672)
        private val SCHEMA_MISMATCH_CODES = setOf(1254043, 1254060, 1254064)
        private const val RATE_LIMIT_CODE = 1254607
    }

    data class FeishuFieldMeta(
        val fieldId: String,
        val fieldName: String,
        val type: Int,
        val isPrimary: Boolean,
        val property: JsonObject?,
    )

    private data class ExistingRecord(
        val recordId: String,
        val fields: JsonObject,
    )

    suspend fun getTenantAccessToken(forceRefresh: Boolean = false): String = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        if (!forceRefresh &&
            cachedAppId == config.appId &&
            cachedToken != null &&
            tokenExpiresAt - TOKEN_REFRESH_BUFFER_MS > now
        ) {
            return@withContext cachedToken!!
        }

        val reqBody = buildJsonObject {
            put("app_id", config.appId.trim())
            put("app_secret", config.appSecret.trim())
        }.toString()

        val req = Request.Builder()
            .url("$baseUrl/open-apis/auth/v3/tenant_access_token/internal")
            .post(reqBody.toRequestBody(jsonMediaType))
            .build()

        val rawText = try {
            httpClient.newCall(req).execute().use { resp ->
                resp.body?.string().orEmpty()
            }
        } catch (e: Exception) {
            throw FeishuApiException("NETWORK_ERROR", "连接飞书鉴权接口失败，请检查网络：${e.message}")
        }

        val obj = json.parseToJsonElement(rawText).jsonObject
        val code = obj["code"]?.jsonPrimitive?.intOrNull ?: -1
        val msg = obj["msg"]?.jsonPrimitive?.contentOrNull ?: "未知错误"
        val token = obj["tenant_access_token"]?.jsonPrimitive?.contentOrNull
        if (code != 0 || token.isNullOrBlank()) {
            throw FeishuApiException("FEISHU_AUTH_FAILED", "飞书应用鉴权失败 [$code]：$msg（请检查 App ID 与 App Secret）", code)
        }

        val expireSec = obj["expire"]?.jsonPrimitive?.intOrNull ?: 7200
        cachedAppId = config.appId
        cachedToken = token
        tokenExpiresAt = now + expireSec * 1000L
        token
    }

    private suspend fun request(
        path: String,
        method: String = "GET",
        body: JsonObject? = null,
        authRetried: Boolean = false,
        rateRetried: Boolean = false,
    ): JsonObject = withContext(Dispatchers.IO) {
        val token = getTenantAccessToken()
        val builder = Request.Builder()
            .url("$baseUrl$path")
            .header("Authorization", "Bearer $token")

        val reqBody = body?.toString()?.toRequestBody(jsonMediaType)
        when (method) {
            "POST" -> builder.post(reqBody ?: "".toRequestBody(jsonMediaType))
            "PUT" -> builder.put(reqBody ?: "".toRequestBody(jsonMediaType))
            else -> builder.get()
        }

        val (httpStatus, rawText) = try {
            httpClient.newCall(builder.build()).execute().use { resp ->
                resp.code to resp.body?.string().orEmpty()
            }
        } catch (e: Exception) {
            throw FeishuApiException("NETWORK_ERROR", "请求飞书接口网络异常：${e.message}")
        }

        if (httpStatus == 429 && !rateRetried) {
            delay(retryDelayMs)
            return@withContext request(path, method, body, authRetried, rateRetried = true)
        }

        val root = json.parseToJsonElement(rawText).jsonObject
        val code = root["code"]?.jsonPrimitive?.intOrNull ?: -1
        val msg = root["msg"]?.jsonPrimitive?.contentOrNull ?: "未知错误"

        if (code == 0) {
            return@withContext root["data"]?.jsonObject ?: buildJsonObject {}
        }

        if (TOKEN_INVALID_CODES.contains(code) && !authRetried) {
            cachedToken = null
            return@withContext request(path, method, body, authRetried = true, rateRetried = rateRetried)
        }

        if (code == RATE_LIMIT_CODE && !rateRetried) {
            delay(retryDelayMs)
            return@withContext request(path, method, body, authRetried = authRetried, rateRetried = true)
        }

        throw mapError(code, msg)
    }

    suspend fun listFields(): List<FeishuFieldMeta> {
        val data = request("/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/fields?page_size=100")
        val items = data["items"]?.jsonArray ?: return emptyList()
        return items.mapNotNull { el ->
            val obj = el.jsonObject
            val id = obj["field_id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val name = obj["field_name"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val type = obj["type"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            val isPrimary = obj["is_primary"]?.jsonPrimitive?.booleanOrNull ?: false
            val property = obj["property"]?.takeIf { it is JsonObject }?.jsonObject
            FeishuFieldMeta(id, name, type, isPrimary, property)
        }
    }

    suspend fun checkHealth(): FeishuHealthResult {
        val fields = listFields()
        val fieldMap = fields.associateBy { it.fieldName }
        val missing = mutableListOf<String>()
        val mismatches = mutableListOf<FieldTypeMismatch>()

        for (spec in FeishuSchema.REQUIRED_FIELDS) {
            val actual = fieldMap[spec.fieldName]
            if (actual == null) {
                missing.add(spec.fieldName)
            } else if (actual.type != spec.type) {
                mismatches.add(FieldTypeMismatch(spec.fieldName, actual.type, spec.type))
            }
        }

        return FeishuHealthResult(
            connected = true,
            tableFieldCount = fields.size,
            missingFields = missing,
            typeMismatches = mismatches,
        )
    }

    suspend fun listMetadataOptions(): MetadataOptionsResult {
        val fields = listFields()
        val tagField = fields.firstOrNull { it.fieldName == FeishuSchema.FieldNames.TAGS }
        val catField = fields.firstOrNull { it.fieldName == FeishuSchema.FieldNames.CATEGORY }

        val tags = extractOptionNames(tagField)
        val categories = extractOptionNames(catField)
        return MetadataOptionsResult(tags = tags, categories = categories)
    }

    private fun extractOptionNames(field: FeishuFieldMeta?): List<String> {
        val optionsEl = field?.property?.get("options") ?: return emptyList()
        val optionsArr = (optionsEl as? kotlinx.serialization.json.JsonArray) ?: return emptyList()
        return optionsArr.mapNotNull {
            val obj = (it as? JsonObject) ?: return@mapNotNull null
            (obj["name"] as? JsonPrimitive)?.contentOrNull
        }.filter { it.isNotBlank() }
    }

    /**
     * 幂等初始化/补齐 15 个标准字段，并无损为已有单选/多选列追加新增预置选项（如 抖音、视频）
     */
    suspend fun ensureRequiredFields(): EnsureFieldsReport {
        val fields = listFields()
        val existing = fields.associateBy { it.fieldName }.toMutableMap()

        var renamedPrimary = false
        val created = mutableListOf<String>()
        val skipped = mutableListOf<String>()
        val updatedOptions = mutableListOf<FieldOptionsUpdated>()
        val typeMismatches = mutableListOf<FieldTypeMismatch>()

        val primary = fields.firstOrNull { it.isPrimary }
        if (primary != null &&
            primary.fieldName != FeishuSchema.FieldNames.TITLE &&
            !existing.containsKey(FeishuSchema.FieldNames.TITLE)
        ) {
            request(
                path = "/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/fields/${primary.fieldId}",
                method = "PUT",
                body = buildJsonObject {
                    put("field_name", FeishuSchema.FieldNames.TITLE)
                    put("type", 1)
                },
            )
            existing[FeishuSchema.FieldNames.TITLE] = primary.copy(fieldName = FeishuSchema.FieldNames.TITLE, type = 1)
            renamedPrimary = true
        }

        for (spec in FeishuSchema.REQUIRED_FIELDS) {
            val current = existing[spec.fieldName]
            if (current != null) {
                if (current.type != spec.type) {
                    typeMismatches.add(FieldTypeMismatch(spec.fieldName, current.type, spec.type))
                } else {
                    val added = appendMissingSelectOptions(current, spec)
                    if (added.isNotEmpty()) {
                        updatedOptions.add(FieldOptionsUpdated(spec.fieldName, added))
                    }
                    skipped.add(spec.fieldName)
                }
                continue
            }

            createField(spec)
            created.add(spec.fieldName)
        }

        return EnsureFieldsReport(
            renamedPrimary = renamedPrimary,
            created = created,
            skipped = skipped,
            updatedOptions = updatedOptions,
            typeMismatches = typeMismatches,
        )
    }

    private suspend fun appendMissingSelectOptions(
        current: FeishuFieldMeta,
        spec: FeishuSchema.FieldSpec,
    ): List<String> {
        if ((spec.type != 3 && spec.type != 4) || spec.options.isNullOrEmpty()) return emptyList()
        val currentOptions = current.property?.get("options")?.takeIf { it is kotlinx.serialization.json.JsonArray }?.jsonArray
        val existingNames = currentOptions?.mapNotNull { it.jsonObject["name"]?.jsonPrimitive?.contentOrNull }?.toSet()
            ?: emptySet()
        val missingNames = spec.options.filter { !existingNames.contains(it) }
        if (missingNames.isEmpty()) return emptyList()

        val mergedOptions = buildJsonArray {
            currentOptions?.forEach { add(it) }
            missingNames.forEach { name ->
                add(buildJsonObject { put("name", name) })
            }
        }

        val nextProperty = buildJsonObject {
            current.property?.forEach { (k, v) ->
                if (k != "options") put(k, v)
            }
            put("options", mergedOptions)
        }

        request(
            path = "/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/fields/${current.fieldId}",
            method = "PUT",
            body = buildJsonObject {
                put("field_name", current.fieldName)
                put("type", current.type)
                put("property", nextProperty)
            },
        )
        return missingNames
    }

    private suspend fun createField(spec: FeishuSchema.FieldSpec) {
        val body = buildJsonObject {
            put("field_name", spec.fieldName)
            put("type", spec.type)
            if (spec.options != null) {
                putJsonObject("property") {
                    putJsonArray("options") {
                        spec.options.forEach { name -> add(buildJsonObject { put("name", name) }) }
                    }
                }
            } else if (spec.dateFormatter != null) {
                putJsonObject("property") {
                    put("date_formatter", spec.dateFormatter)
                }
            }
        }
        request(
            path = "/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/fields",
            method = "POST",
            body = body,
        )
    }

    private suspend fun findExistingRecord(canonicalUrl: String): ExistingRecord? {
        val body = buildJsonObject {
            put("page_size", 5)
            putJsonObject("filter") {
                put("conjunction", "and")
                putJsonArray("conditions") {
                    add(buildJsonObject {
                        put("field_name", FeishuSchema.FieldNames.CANONICAL_URL)
                        put("operator", "is")
                        putJsonArray("value") { add(canonicalUrl) }
                    })
                    add(buildJsonObject {
                        put("field_name", FeishuSchema.FieldNames.CLIP_TYPE)
                        put("operator", "isNot")
                        putJsonArray("value") { add("划词剪藏") }
                    })
                }
            }
        }
        val data = request(
            path = "/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records/search",
            method = "POST",
            body = body,
        )
        val first = data["items"]?.jsonArray?.firstOrNull()?.jsonObject ?: return null
        val recordId = first["record_id"]?.jsonPrimitive?.contentOrNull ?: return null
        val fields = first["fields"]?.jsonObject ?: buildJsonObject {}
        return ExistingRecord(recordId, fields)
    }

    /**
     * 核心收藏写入入口（支持按规范链接精准去重与标签合并）
     */
    suspend fun saveClip(payload: ClipPayload): SaveClipResult {
        if (payload.title.isBlank()) {
            throw FeishuApiException("INVALID_PAYLOAD", "收藏失败：标题不能为空")
        }
        val canonicalUrl = try {
            UrlNormalizer.normalizeUrl(payload.canonicalUrl ?: payload.url)
        } catch (_: Exception) {
            payload.canonicalUrl ?: payload.url
        }
        val platform = payload.platform?.takeIf { it.isNotBlank() } ?: UrlNormalizer.detectPlatform(payload.url)

        val shouldUpsert = payload.mode == "upsert" || (payload.mode == "auto" && payload.clipType != "划词剪藏")
        val existing = if (shouldUpsert) findExistingRecord(canonicalUrl) else null

        val fieldsObj = buildFieldsObject(payload, canonicalUrl, platform, existing?.fields)

        val (recordId, action) = if (existing != null) {
            val updated = request(
                path = "/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records/${existing.recordId}",
                method = "PUT",
                body = buildJsonObject { put("fields", fieldsObj) },
            )
            val id = updated["record"]?.jsonObject?.get("record_id")?.jsonPrimitive?.contentOrNull ?: existing.recordId
            id to "updated"
        } else {
            val created = request(
                path = "/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records",
                method = "POST",
                body = buildJsonObject { put("fields", fieldsObj) },
            )
            val id = created["record"]?.jsonObject?.get("record_id")?.jsonPrimitive?.contentOrNull.orEmpty()
            id to "created"
        }

        return SaveClipResult(
            action = action,
            recordId = recordId,
            canonicalUrl = canonicalUrl,
            feishuRecordUrl = buildRecordUrl(recordId),
        )
    }

    private fun buildFieldsObject(
        payload: ClipPayload,
        canonicalUrl: String,
        platform: String,
        existingFields: JsonObject?,
    ): JsonObject = buildJsonObject {
        put(FeishuSchema.FieldNames.TITLE, payload.title.trim().take(300))
        put(FeishuSchema.FieldNames.PLATFORM, platform)
        put(FeishuSchema.FieldNames.CLIP_TYPE, payload.clipType)
        put(FeishuSchema.FieldNames.CONTENT, truncateCellText(payload.content))
        putJsonObject(FeishuSchema.FieldNames.SOURCE_URL) {
            put("text", "打开原文")
            put("link", payload.url)
        }
        put(FeishuSchema.FieldNames.CANONICAL_URL, canonicalUrl)
        put(FeishuSchema.FieldNames.CLIPPED_AT, System.currentTimeMillis())

        val incomingCat = payload.category?.trim().orEmpty()
        val oldCat = (existingFields?.get(FeishuSchema.FieldNames.CATEGORY) as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
        if (incomingCat.isNotEmpty()) {
            put(FeishuSchema.FieldNames.CATEGORY, incomingCat)
        } else if (oldCat.isNotEmpty()) {
            put(FeishuSchema.FieldNames.CATEGORY, oldCat)
        }

        if (!payload.excerpt.isNullOrBlank()) {
            put(FeishuSchema.FieldNames.EXCERPT, truncateCellText(payload.excerpt, 20_000))
        }
        if (!payload.note.isNullOrBlank()) {
            put(FeishuSchema.FieldNames.NOTE, payload.note.trim().take(5_000))
        }
        if (!payload.aiSummary.isNullOrBlank()) {
            put(FeishuSchema.FieldNames.AI_SUMMARY, payload.aiSummary.trim().take(2_000))
        }
        if (!payload.author.isNullOrBlank()) {
            put(FeishuSchema.FieldNames.AUTHOR, payload.author.trim().take(150))
        }

        val oldTags = extractStringArray(existingFields?.get(FeishuSchema.FieldNames.TAGS))
        val mergedTags = (oldTags + (payload.tags ?: emptyList())).map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        if (mergedTags.isNotEmpty()) {
            putJsonArray(FeishuSchema.FieldNames.TAGS) {
                mergedTags.forEach { add(it) }
            }
        }

        val mediaText = payload.mediaUrls
            ?.takeIf { it.isNotEmpty() }
            ?.joinToString("\n") { item ->
                val tag = if (item.type == "video") "VIDEO" else "IMG"
                "[$tag] ${item.url}"
            }
        if (!mediaText.isNullOrBlank()) {
            put(FeishuSchema.FieldNames.MEDIA_URLS, mediaText)
        }

        if (payload.publishedAt != null && payload.publishedAt > 0) {
            put(FeishuSchema.FieldNames.PUBLISHED_AT, payload.publishedAt)
        }
    }

    fun buildRecordUrl(recordId: String?): String {
        val isLark = baseUrl.contains("larksuite.com")
        val webHost = if (isLark) "https://www.larksuite.com" else "https://feishu.cn"
        val base = "$webHost/base/${config.appToken}?table=${config.tableId}"
        return if (!recordId.isNullOrBlank()) "$base&record=$recordId" else base
    }

    private fun extractStringArray(el: JsonElement?): List<String> {
        val arr = (el as? kotlinx.serialization.json.JsonArray) ?: return emptyList()
        return arr.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.filter { it.isNotBlank() }
    }

    private fun truncateCellText(text: String, maxLen: Int = MAX_CELL_TEXT_LENGTH): String {
        if (text.length <= maxLen) return text
        val suffix = "\n\n[正文超长已截断，完整内容请查看原文链接]"
        return text.take(maxLen - suffix.length) + suffix
    }

    private fun mapError(code: Int, msg: String): FeishuApiException {
        if (PERMISSION_DENIED_CODES.contains(code)) {
            return FeishuApiException(
                "FEISHU_PERMISSION_DENIED",
                "无权访问目标多维表格 [$code]：$msg。请确认已在表格右上角「更多 -> 添加文档应用」授权并发布应用版本。",
                code,
            )
        }
        if (SCHEMA_MISMATCH_CODES.contains(code)) {
            return FeishuApiException(
                "FEISHU_SCHEMA_MISMATCH",
                "飞书多维表格字段不匹配 [$code]：$msg。请在设置页点击「一键补齐缺失字段」。",
                code,
            )
        }
        if (code == RATE_LIMIT_CODE) {
            return FeishuApiException("FEISHU_RATE_LIMITED", "飞书多维表格触发写入限流 [$code]，请稍后重试。", code)
        }
        if (TOKEN_INVALID_CODES.contains(code)) {
            return FeishuApiException("FEISHU_AUTH_FAILED", "飞书 Token 无效 [$code]：$msg", code)
        }
        return FeishuApiException("INTERNAL_ERROR", "飞书接口返回错误 [$code]：$msg", code)
    }
}
