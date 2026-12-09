package com.feishuclipper.app.core

/**
 * 分享口令清洗与参数提炼（兼容抖音、小红书、B站与通用 App 分享模板）
 */
data class ParsedShareText(
    val url: String?,
    val platform: String,
    val title: String,
    val author: String?,
    val hashtags: List<String>,
    val cleanText: String,
    val rawText: String,
)

object ShareTextParser {
    private val DOUYIN_AUTHOR_REGEX = Regex("""看看\s*[【\[]([^】\]\n]{1,40}?)的作品[】\]]""")
    private val XHS_AUTHOR_REGEX = Regex("""(?:^|\s)(?:\d{1,3}\s+)?([^\s\n]{1,36}?)发布了一篇小红书笔记""")
    private val HASHTAG_REGEX = Regex("""#([^\s#【】\[\]()（）,，。!！?？:：;；/\\]{1,24})""")

    fun parse(rawText: String): ParsedShareText {
        val raw = rawText.trim()
        val extractedUrl = UrlNormalizer.extractFirstUrl(raw)
        val platform = if (extractedUrl != null) UrlNormalizer.detectPlatform(extractedUrl) else "其他"

        val douyinAuthor = DOUYIN_AUTHOR_REGEX.find(raw)?.groupValues?.get(1)?.trim()
        val xhsAuthor = if (douyinAuthor == null) {
            XHS_AUTHOR_REGEX.find(raw)?.groupValues?.get(1)?.trim()
        } else {
            null
        }
        val author = douyinAuthor ?: xhsAuthor

        val hashtags = mutableListOf<String>()
        val tagSet = linkedSetOf<String>()
        for (match in HASHTAG_REGEX.findAll(raw)) {
            val tag = match.groupValues[1].trim()
            if (tag.isNotEmpty() && tagSet.add(tag)) {
                hashtags.add(tag)
            }
        }

        var cleaned = raw
        if (extractedUrl != null) {
            cleaned = cleaned.replace(extractedUrl, " ")
        }
        cleaned = cleaned
            .replace(Regex("""^\d+(?:\.\d+)?\s*(?=复制|打开|看看|[A-Za-z0-9]@)""", RegexOption.MULTILINE), "")
            .replace(Regex("""复制打开抖音[，,\s]*看看[【\[][^】\]]*?的作品[】\]]\s*"""), " ")
            .replace(Regex("""看看[【\[][^】\]]*?的作品[】\]]\s*"""), " ")
            .replace(Regex("""\d{2}/\d{2}\s+[A-Za-z0-9@._-]+\s+[A-Za-z0-9]+:/?"""), " ")
            .replace(Regex("""复制此链接[，,\s]*打开(?:Dou音|抖音)搜索[，,\s]*(?:直接)?观看视频[！!]?""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""长按复制此条消息[，,\s]*打开抖音搜索[，,\s]*查看TA的更多作品[！!]?"""), " ")
            .replace(Regex("""发布了一篇小红书笔记[，,\s]*快来看吧[！!]?"""), " ")
            .replace(Regex("""(?:^|\s)\d{1,3}\s+([^\s\n]{1,36}?)发布了一篇小红书笔记[^\n]*"""), " ")
            .replace(Regex("""😆\s*[A-Za-z0-9_-]{4,24}\s*😆"""), " ")
            .replace(Regex("""复制本条信息[，,\s]*打开[【\[]?小红书[】\]]?App查看精彩内容[！!]?""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""复制这段话后打开[^\n]+"""), " ")
            .replace(Regex("""[ \t]+"""), " ")
            .replace(Regex("""\n{3,}"""), "\n\n")
            .trim()

        if (!author.isNullOrEmpty()) {
            if (cleaned == author) {
                cleaned = ""
            } else if (cleaned.startsWith("$author ")) {
                cleaned = cleaned.removePrefix(author).trim()
            }
        }

        val title = UrlNormalizer.extractConciseTitle(
            rawTitle = cleaned.ifBlank { null },
            body = cleaned.ifBlank { null },
            author = author,
            fallbackUrl = extractedUrl,
            maxLength = 36,
        )

        return ParsedShareText(
            url = extractedUrl,
            platform = platform,
            title = title,
            author = author,
            hashtags = hashtags,
            cleanText = cleaned,
            rawText = raw,
        )
    }
}
