package com.feishuclipper.app.core

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * URL 提取、平台识别、抖音/小红书/X 规范化与核心短标题提炼工具（与桌面 TS 版保持 100% 语义对齐）
 */
object UrlNormalizer {
    /** 需要剥离的常见追踪与分享参数 */
    private val TRACKING_PARAMS = setOf(
        "s",
        "t",
        "ref",
        "ref_src",
        "ref_url",
        "fbclid",
        "gclid",
        "igshid",
        "mc_cid",
        "mc_eid",
        "spm",
        "from",
        "isappinstalled",
        "scene",
        "subscene",
        "share_source",
        "share_medium",
        "vd_source",
        "xsec_token",
        "xsec_source",
        "app_platform",
        "app_version",
        "share_from_user_hidden",
        "xhsshare",
        "author_share",
        "apptime",
        "share_id",
        "share_link_id",
        "mid",
        "u_code",
        "did",
        "iid",
        "with_sec_did",
        "timestamp",
        "sec_uid",
        "enter_from",
        "previous_page",
        "extra_params",
        "from_ssr",
        "tt_from",
        "ug_source",
        "u_id",
        "c_id",
        "mstoken",
    )

    private val SHORT_URL_HOSTS = setOf(
        "v.douyin.com",
        "xhslink.com",
        "b23.tv",
        "t.co",
        "youtu.be",
        "v.kuaishou.com",
        "dwz.cn",
        "url.cn",
    )

    private val URL_EXTRACT_REGEX =
        Regex("""https?://[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+""", RegexOption.IGNORE_CASE)

    private val X_STATUS_REGEX =
        Regex("""^https?://(?:(?:www|mobile)\.)?(?:x|twitter)\.com/([^/]+)/(?:status|statuses)/(\d+)""", RegexOption.IGNORE_CASE)

    private val X_WEB_STATUS_REGEX =
        Regex("""^https?://(?:(?:www|mobile)\.)?(?:x|twitter)\.com/i/web/status/(\d+)""", RegexOption.IGNORE_CASE)

    private val DOUYIN_PATH_REGEX =
        Regex("""/(?:share/)?(video|note)/(\d+)""", RegexOption.IGNORE_CASE)

    private val XHS_PATH_REGEX =
        Regex("""/(?:explore|discovery/item|user/profile/[A-Za-z0-9]+)/([A-Za-z0-9]{16,32})""", RegexOption.IGNORE_CASE)

    private val VIDEO_URL_REGEX = Regex(
        """^https?://(?:(?:www|m|v|jingxuan|iesdouyin)\.)?(?:douyin\.com|iesdouyin\.com|b23\.tv|bilibili\.com/video|youtube\.com/(?:watch|shorts)|youtu\.be|kuaishou\.com|v\.kuaishou\.com|tiktok\.com/@[^/]+/video)""",
        RegexOption.IGNORE_CASE,
    )

    data class ParsedXStatus(val username: String, val statusId: String)
    data class ParsedDouyinItem(val kind: String, val itemId: String)
    data class ParsedXiaohongshuNote(val noteId: String)

    /** 从混合分享文案中提取首个有效 HTTP(S) URL */
    fun extractFirstUrl(text: String): String? {
        val match = URL_EXTRACT_REGEX.find(text) ?: return null
        return match.value.replace(Regex("""[),.;!?]+$"""), "")
    }

    /** 根据 URL 自动识别飞书「来源平台」 */
    fun detectPlatform(rawUrl: String): String {
        return try {
            val host = (URI(rawUrl.trim()).host ?: "").lowercase()
            when {
                host == "x.com" || host.endsWith(".x.com") || host == "twitter.com" || host.endsWith(".twitter.com") -> "X"
                host == "mp.weixin.qq.com" -> "公众号"
                host == "github.com" || host.endsWith(".github.com") -> "GitHub"
                host == "www.xiaohongshu.com" || host == "xiaohongshu.com" || host == "xhslink.com" -> "小红书"
                host == "douyin.com" || host.endsWith(".douyin.com") || host == "iesdouyin.com" || host.endsWith(".iesdouyin.com") -> "抖音"
                host.isNotEmpty() -> "网页"
                else -> "其他"
            }
        } catch (_: Exception) {
            "其他"
        }
    }

    /** 根据链接与平台推断默认「收藏类型」 */
    fun inferDefaultClipType(rawUrl: String, platform: String? = null): String {
        val resolved = platform ?: detectPlatform(rawUrl)
        if (resolved == "X") return "推文"
        if (resolved == "抖音") {
            val douyin = parseDouyinUrl(rawUrl)
            return if (douyin?.kind == "note") "长文" else "视频"
        }
        return if (VIDEO_URL_REGEX.containsMatchIn(rawUrl.trim())) "视频" else "长文"
    }

    /** 判断是否常见短链域名 */
    fun isShortShareUrl(rawUrl: String): Boolean {
        return try {
            val host = (URI(rawUrl.trim()).host ?: "").lowercase()
            SHORT_URL_HOSTS.contains(host)
        } catch (_: Exception) {
            false
        }
    }

    /** 解析抖音视频或图文作品 ID */
    fun parseDouyinUrl(rawUrl: String): ParsedDouyinItem? {
        return try {
            val uri = URI(rawUrl.trim())
            val host = (uri.host ?: "").lowercase()
            val isDouyin = host == "douyin.com" ||
                host.endsWith(".douyin.com") ||
                host == "iesdouyin.com" ||
                host.endsWith(".iesdouyin.com")
            if (!isDouyin) return null

            val pathMatch = DOUYIN_PATH_REGEX.find(uri.rawPath ?: "")
            if (pathMatch != null) {
                return ParsedDouyinItem(
                    kind = pathMatch.groupValues[1].lowercase(),
                    itemId = pathMatch.groupValues[2],
                )
            }

            val modalId = parseQueryParams(uri.rawQuery).firstOrNull { it.first == "modal_id" }?.second
            if (modalId != null && modalId.matches(Regex("""^\d+$"""))) {
                return ParsedDouyinItem(kind = "video", itemId = modalId)
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    /** 解析小红书笔记 ID */
    fun parseXiaohongshuUrl(rawUrl: String): ParsedXiaohongshuNote? {
        return try {
            val uri = URI(rawUrl.trim())
            val host = (uri.host ?: "").lowercase()
            if (host != "xiaohongshu.com" && !host.endsWith(".xiaohongshu.com")) return null
            val match = XHS_PATH_REGEX.find(uri.rawPath ?: "") ?: return null
            ParsedXiaohongshuNote(noteId = match.groupValues[1])
        } catch (_: Exception) {
            null
        }
    }

    /** 解析 X / Twitter 状态 ID */
    fun parseXStatusUrl(rawUrl: String): ParsedXStatus? {
        val trimmed = rawUrl.trim()
        val webMatch = X_WEB_STATUS_REGEX.find(trimmed)
        if (webMatch != null) {
            return ParsedXStatus(username = "i", statusId = webMatch.groupValues[1])
        }
        val match = X_STATUS_REGEX.find(trimmed) ?: return null
        return ParsedXStatus(username = match.groupValues[1], statusId = match.groupValues[2])
    }

    /** 将原始 URL 清洗为飞书查重使用的「规范链接」 */
    fun normalizeUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        val douyin = parseDouyinUrl(trimmed)
        if (douyin != null) {
            return "https://www.douyin.com/${douyin.kind}/${douyin.itemId}"
        }
        val xhs = parseXiaohongshuUrl(trimmed)
        if (xhs != null) {
            return "https://www.xiaohongshu.com/explore/${xhs.noteId}"
        }

        val uri = URI(trimmed)
        val scheme = if (uri.scheme.equals("http", ignoreCase = true) || uri.scheme.isNullOrBlank()) {
            "https"
        } else {
            uri.scheme.lowercase()
        }

        val rawHost = (uri.host ?: "").lowercase()
        val host = when (rawHost) {
            "twitter.com", "www.twitter.com", "mobile.twitter.com", "mobile.x.com", "www.x.com" -> "x.com"
            else -> rawHost
        }

        val keptParams = parseQueryParams(uri.rawQuery)
            .filterNot { (key, _) ->
                val lower = key.lowercase()
                lower.startsWith("utm_") || TRACKING_PARAMS.contains(lower)
            }
            .sortedBy { it.first }

        val encodedQuery = if (keptParams.isEmpty()) {
            null
        } else {
            keptParams.joinToString("&") { (k, v) ->
                val ek = URLEncoder.encode(k, StandardCharsets.UTF_8.name()).replace("+", "%20")
                val ev = URLEncoder.encode(v, StandardCharsets.UTF_8.name()).replace("+", "%20")
                "$ek=$ev"
            }
        }

        var path = uri.rawPath ?: ""
        if (path.isEmpty()) path = "/"
        if (path.length > 1 && path.endsWith("/")) {
            path = path.replace(Regex("""/+$"""), "")
        }

        val authority = if (uri.port != -1) "$host:${uri.port}" else host
        val querySuffix = if (encodedQuery != null) "?$encodedQuery" else ""
        return "$scheme://$authority$path$querySuffix"
    }

    /** 拆解飞书或海外版 Lark 多维表格分享链接 */
    fun parseFeishuBitableUrl(rawUrl: String): BitableUrlParts? {
        return try {
            val uri = URI(rawUrl.trim())
            val path = uri.rawPath ?: ""
            val tokenMatch = Regex("""/(?:base|wiki)/([A-Za-z0-9_-]+)""", RegexOption.IGNORE_CASE).find(path)
            val appToken = tokenMatch?.groupValues?.get(1)
            val tableId = parseQueryParams(uri.rawQuery).firstOrNull { it.first == "table" }?.second
            if (appToken == null && tableId == null) return null
            val host = (uri.host ?: "").lowercase()
            val baseUrl = if (host.contains("larksuite.com")) {
                "https://open.larksuite.com"
            } else {
                "https://open.feishu.cn"
            }
            BitableUrlParts(appToken = appToken, tableId = tableId, baseUrl = baseUrl)
        } catch (_: Exception) {
            null
        }
    }

    /** 提炼精简核心标题 */
    fun extractConciseTitle(
        rawTitle: String? = null,
        body: String? = null,
        author: String? = null,
        fallbackUrl: String? = null,
        maxLength: Int = 36,
        isExplicitArticleTitle: Boolean = false,
    ): String {
        if (isExplicitArticleTitle && !rawTitle.isNullOrBlank()) {
            val clean = cleanTitleNoise(rawTitle.replace(Regex("""\s*(?:/\s*X|\|\s*X|\s+-\s+X)$""", RegexOption.IGNORE_CASE), ""))
            if (clean.length >= 2) return truncateNaturally(clean, maxLength)
        }

        if (!body.isNullOrBlank()) {
            val fromBody = distillFromText(body, maxLength)
            if (fromBody.length >= 2) return fromBody
        }

        if (!rawTitle.isNullOrBlank()) {
            val unwrapped = rawTitle.trim()
                .replace(Regex("""\s*(?:/\s*X|\|\s*X|\s+-\s+X)$""", RegexOption.IGNORE_CASE), "")
            val fromTitle = distillFromText(unwrapped, maxLength)
            if (fromTitle.length >= 2) return fromTitle
        }

        if (!author.isNullOrBlank()) {
            return "${author.trim()} 的分享".take(maxLength)
        }
        return (fallbackUrl ?: "未命名收藏").take(120)
    }

    private fun cleanTitleNoise(input: String): String {
        return input
            .replace("\r\n", "\n")
            .replace(Regex("""^#{1,6}\s+""", RegexOption.MULTILINE), "")
            .replace(Regex("""\[([^\]]+)]\(https?://[^)]+\)"""), "$1")
            .replace(Regex("""[*_`~]"""), "")
            .replace(Regex("""https?://\S+""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""^(?:@[A-Za-z0-9_]+\s*)+"""), "")
            .replace(Regex("""(?:^|\s)#[^\s#]+"""), " ")
            .replace(Regex("""[ \t]+"""), " ")
            .trim()
    }

    private fun distillFromText(rawText: String, maxLength: Int): String {
        val lines = rawText.replace("\r\n", "\n")
            .split("\n")
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith(">") }
        if (lines.isEmpty()) return ""

        val firstLine = cleanTitleNoise(lines[0])
        val fullHead = cleanTitleNoise(lines.take(3).joinToString(" "))
        val target = if (firstLine.length >= 4) firstLine else fullHead
        if (target.isEmpty()) return ""

        val topicMatch = Regex("""[【\[《「]([^】\]》」]{4,28})[】\]》」]""").find(target)
        if (topicMatch != null) {
            val topic = cleanTitleNoise(topicMatch.groupValues[1])
            if (topic.length >= 4) return truncateNaturally(topic, maxLength)
        }

        if (firstLine.length in 4..maxLength) {
            return firstLine.replace(Regex("""[。！!？?：:；;，,]+$"""), "").trim()
        }

        val sentences = target.split(Regex("""[。！？!?；;\n]+"""))
            .map { it.trim() }
            .filter { it.length >= 4 }
        val primary = sentences.firstOrNull() ?: target
        if (primary.length <= maxLength) {
            return primary.replace(Regex("""[，,、：:]+$"""), "").trim()
        }

        return truncateNaturally(primary, maxLength)
    }

    private fun truncateNaturally(text: String, maxLength: Int): String {
        val clean = text.trim()
        if (clean.length <= maxLength) return clean
        val slice = clean.take(maxLength)
        val minKeep = (maxLength * 0.55).toInt()
        var cutPos = -1
        for (i in slice.length - 1 downTo minKeep) {
            if (slice[i] in "，,、：:；;—-–|｜/ ") {
                cutPos = i
                break
            }
        }
        val base = (if (cutPos > 0) slice.take(cutPos) else slice)
            .replace(Regex("""[，,、：:；;—\-–|｜/。\s.!?！？]+$"""), "")
            .trim()
        return "${base.ifEmpty { slice.trim() }}…"
    }

    private fun parseQueryParams(rawQuery: String?): List<Pair<String, String>> {
        if (rawQuery.isNullOrBlank()) return emptyList()
        return rawQuery.split("&")
            .filter { it.isNotEmpty() }
            .map { pair ->
                val idx = pair.indexOf('=')
                if (idx >= 0) {
                    decodeComponent(pair.substring(0, idx)) to decodeComponent(pair.substring(idx + 1))
                } else {
                    decodeComponent(pair) to ""
                }
            }
    }

    private fun decodeComponent(s: String): String {
        return try {
            URLDecoder.decode(s.replace("+", "%2B"), StandardCharsets.UTF_8.name())
        } catch (_: Exception) {
            s
        }
    }
}
