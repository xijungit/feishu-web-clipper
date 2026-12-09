package com.feishuclipper.app.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

/**
 * 短链 302 还原与网页 Meta 尽力解析引擎（支持抖音/小红书/B站/YouTube 及 X.com 公开补全，遇反爬或超时平滑降级）
 */
class LinkResolver(
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .build(),
    private val xFallbackBaseUrl: String = "https://api.fxtwitter.com",
) {
    private val json = Json { ignoreUnknownKeys = true }

    companion object {
        private val GENERIC_BLOCKED_TITLES = listOf(
            "抖音-记录美好生活",
            "抖音短视频",
            "小红书 - 你的生活兴趣社区",
            "小红书",
            "验证",
            "安全验证",
            "captcha",
            "verify",
            "access denied",
            "just a moment",
        )

        private const val MOBILE_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    }

    data class ResolveOutput(
        val clip: ClipPayload,
        val resolvedUrl: String,
        val fetchedMeta: Boolean,
    )

    suspend fun resolve(rawText: String): ResolveOutput = withContext(Dispatchers.IO) {
        val parsed = ShareTextParser.parse(rawText)
        val initialUrl = parsed.url
            ?: throw IllegalArgumentException("未在内容中识别到有效的 http/https 网址，请粘贴完整链接或分享口令")

        var resolvedUrl = initialUrl
        var fetchedMeta = false
        var metaTitle: String? = null
        var metaDescription: String? = null
        var metaAuthor: String? = null
        var metaImage: String? = null

        // 若是 X.com 推文链接，优先尝试公开接口获取完整正文、作者与配图
        val xStatus = UrlNormalizer.parseXStatusUrl(initialUrl)
        if (xStatus != null) {
            val xMeta = tryResolveXViaPublicApi(xStatus)
            if (xMeta != null) {
                return@withContext ResolveOutput(
                    clip = xMeta,
                    resolvedUrl = xMeta.canonicalUrl ?: initialUrl,
                    fetchedMeta = true,
                )
            }
        }

        // 对短链或普通链接发起 GET 请求跟随 302 跳转并尽力抽取页面 Meta
        try {
            val request = Request.Builder()
                .url(initialUrl)
                .header("User-Agent", MOBILE_UA)
                .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
                .get()
                .build()

            httpClient.newCall(request).execute().use { resp ->
                val finalReqUrl = resp.request.url.toString()
                if (finalReqUrl.startsWith("http://") || finalReqUrl.startsWith("https://")) {
                    resolvedUrl = finalReqUrl
                }
                val contentType = resp.header("Content-Type") ?: ""
                val canParseHtml = contentType.isBlank() ||
                    contentType.contains("text/html", ignoreCase = true) ||
                    contentType.contains("xhtml", ignoreCase = true)

                if (resp.isSuccessful && canParseHtml) {
                    val bodyStr = resp.body?.string()?.take(260_000).orEmpty()
                    val ogTitle = extractMeta(bodyStr, listOf("og:title", "twitter:title"))
                    val docTitle = extractHtmlTitle(bodyStr)
                    val candidateTitle = stripSiteTitleSuffix(ogTitle ?: docTitle ?: "")

                    if (!isGenericOrBlocked(candidateTitle)) {
                        metaTitle = candidateTitle
                        fetchedMeta = true
                    }

                    val rawDesc = extractMeta(bodyStr, listOf("og:description", "description", "twitter:description"))
                    if (!rawDesc.isNullOrBlank() && !isGenericOrBlocked(rawDesc)) {
                        metaDescription = rawDesc
                        fetchedMeta = true
                    }

                    val rawAuthor = extractMeta(bodyStr, listOf("author", "og:article:author"))
                    if (!rawAuthor.isNullOrBlank() && !isGenericOrBlocked(rawAuthor)) {
                        metaAuthor = rawAuthor
                    }

                    val rawImg = extractMeta(bodyStr, listOf("og:image", "twitter:image"))
                    if (!rawImg.isNullOrBlank() && (rawImg.startsWith("http://") || rawImg.startsWith("https://"))) {
                        metaImage = rawImg
                    }
                }
            }
        } catch (_: Exception) {
            // 超时或平台反爬拦截时静默降级，保证口令文本与短链依然入库
        }

        val douyin = UrlNormalizer.parseDouyinUrl(resolvedUrl)
        val finalSourceUrl = if (douyin != null) {
            "https://www.douyin.com/${douyin.kind}/${douyin.itemId}"
        } else {
            resolvedUrl
        }

        val canonicalUrl = try {
            UrlNormalizer.normalizeUrl(finalSourceUrl)
        } catch (_: Exception) {
            finalSourceUrl
        }

        val finalPlatform = UrlNormalizer.detectPlatform(finalSourceUrl)
        val clipType = UrlNormalizer.inferDefaultClipType(finalSourceUrl, finalPlatform)

        val hasHelpfulCleanText = parsed.cleanText.isNotEmpty() &&
            !parsed.cleanText.startsWith("http") &&
            parsed.cleanText != "未命名收藏"

        val finalTitle = UrlNormalizer.extractConciseTitle(
            rawTitle = metaTitle ?: if (hasHelpfulCleanText) parsed.cleanText else null,
            body = metaDescription ?: parsed.cleanText,
            author = metaAuthor ?: parsed.author,
            fallbackUrl = canonicalUrl,
            maxLength = 38,
            isExplicitArticleTitle = metaTitle != null,
        )

        val contentParts = mutableListOf<String>()
        if (!metaDescription.isNullOrBlank() && metaDescription != finalTitle) {
            contentParts.add(metaDescription!!)
        }
        if (hasHelpfulCleanText && parsed.cleanText != metaDescription) {
            contentParts.add(parsed.cleanText)
        }
        if (UrlNormalizer.isShortShareUrl(initialUrl) && initialUrl != canonicalUrl) {
            contentParts.add("原始短链：$initialUrl")
        }

        val mediaUrls = mutableListOf<MediaItem>()
        if (!metaImage.isNullOrBlank()) {
            mediaUrls.add(MediaItem(type = "image", url = metaImage!!, alt = "视频封面"))
        }
        if (clipType == "视频") {
            mediaUrls.add(MediaItem(type = "video", url = canonicalUrl, alt = "$finalPlatform 视频源"))
        }

        val clip = ClipPayload(
            title = finalTitle.take(300),
            url = finalSourceUrl,
            canonicalUrl = canonicalUrl,
            platform = finalPlatform,
            clipType = clipType,
            content = contentParts.joinToString("\n\n"),
            author = (metaAuthor ?: parsed.author)?.take(150),
            mediaUrls = mediaUrls.takeIf { it.isNotEmpty() },
            mode = "auto",
        )

        ResolveOutput(clip = clip, resolvedUrl = finalSourceUrl, fetchedMeta = fetchedMeta)
    }

    /** 使用 fxtwitter 公开接口补全 X.com 推文内容与视频/图片地址 */
    private fun tryResolveXViaPublicApi(status: UrlNormalizer.ParsedXStatus): ClipPayload? {
        return try {
            val endpoint = "${xFallbackBaseUrl.trimEnd('/')}/${status.username}/status/${status.statusId}"
            val req = Request.Builder().url(endpoint).get().build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val body = resp.body?.string().orEmpty()
                val root = json.parseToJsonElement(body).jsonObject
                val tweet = root["tweet"]?.jsonObject ?: return null

                val text = tweet["text"]?.jsonPrimitive?.content.orEmpty()
                val authorObj = tweet["author"]?.jsonObject
                val authorName = authorObj?.get("name")?.jsonPrimitive?.content.orEmpty()
                val screenName = authorObj?.get("screen_name")?.jsonPrimitive?.content ?: status.username
                val authorDisplay = if (authorName.isNotBlank()) "$authorName (@$screenName)" else "@$screenName"

                val mediaItems = mutableListOf<MediaItem>()
                val mediaObj = tweet["media"]?.jsonObject
                mediaObj?.get("photos")?.jsonArray?.forEach { p ->
                    val photoUrl = p.jsonObject["url"]?.jsonPrimitive?.content
                    if (!photoUrl.isNullOrBlank()) {
                        mediaItems.add(MediaItem(type = "image", url = photoUrl, alt = "X 配图"))
                    }
                }
                mediaObj?.get("videos")?.jsonArray?.forEach { v ->
                    val videoUrl = v.jsonObject["url"]?.jsonPrimitive?.content
                    if (!videoUrl.isNullOrBlank()) {
                        mediaItems.add(MediaItem(type = "video", url = videoUrl, alt = "X 视频"))
                    }
                }

                val canonical = "https://x.com/$screenName/status/${status.statusId}"
                val title = UrlNormalizer.extractConciseTitle(
                    body = text,
                    author = authorDisplay,
                    fallbackUrl = canonical,
                    maxLength = 28,
                )

                ClipPayload(
                    title = title,
                    url = canonical,
                    canonicalUrl = canonical,
                    platform = "X",
                    clipType = if (text.length > 500) "长文" else "推文",
                    content = text,
                    author = authorDisplay,
                    mediaUrls = mediaItems.takeIf { it.isNotEmpty() },
                    mode = "auto",
                )
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun extractMeta(html: String, keys: List<String>): String? {
        for (key in keys) {
            val escaped = Regex.escape(key)
            val p1 = Regex("""<meta\b[^>]*\b(?:property|name)=["']$escaped["'][^>]*\bcontent=["']([^"']*)["'][^>]*>""", RegexOption.IGNORE_CASE)
            val p2 = Regex("""<meta\b[^>]*\bcontent=["']([^"']*)["'][^>]*\b(?:property|name)=["']$escaped["'][^>]*>""", RegexOption.IGNORE_CASE)
            val m = p1.find(html) ?: p2.find(html)
            val value = m?.groupValues?.get(1)?.let { decodeHtmlEntities(it).trim() }
            if (!value.isNullOrEmpty()) return value
        }
        return null
    }

    private fun extractHtmlTitle(html: String): String? {
        val m = Regex("""<title[^>]*>([\s\S]*?)</title>""", RegexOption.IGNORE_CASE).find(html) ?: return null
        return decodeHtmlEntities(m.groupValues[1].replace(Regex("""\s+"""), " ").trim())
    }

    private fun stripSiteTitleSuffix(title: String): String {
        return title.replace(Regex("""\s*[-–|｜]\s*(?:抖音|小红书|哔哩哔哩|bilibili|YouTube|X|Twitter).*$""", RegexOption.IGNORE_CASE), "").trim()
    }

    private fun isGenericOrBlocked(title: String?): Boolean {
        if (title.isNullOrBlank()) return true
        val lower = title.trim().lowercase()
        return GENERIC_BLOCKED_TITLES.any { lower == it.lowercase() || lower.contains("验证码") }
    }

    private fun decodeHtmlEntities(input: String): String {
        return input
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&nbsp;", " ")
    }
}
