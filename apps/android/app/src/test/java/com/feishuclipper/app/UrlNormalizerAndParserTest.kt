package com.feishuclipper.app

import com.feishuclipper.app.core.LinkResolver
import com.feishuclipper.app.core.ShareTextParser
import com.feishuclipper.app.core.UrlNormalizer
import com.feishuclipper.app.data.SettingsCodec
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlNormalizerAndParserTest {

    @Test
    fun `normalizeUrl handles Douyin variants Xiaohongshu tokens and X domains`() {
        assertEquals(
            "https://www.douyin.com/video/7456123456789012345",
            UrlNormalizer.normalizeUrl("https://www.iesdouyin.com/share/video/7456123456789012345/?mid=1&u_code=2"),
        )
        assertEquals(
            "https://www.douyin.com/video/7456123456789012345",
            UrlNormalizer.normalizeUrl("https://www.douyin.com/discover?modal_id=7456123456789012345&tab=feed"),
        )
        assertEquals(
            "https://www.xiaohongshu.com/explore/674123456789abcdef123456",
            UrlNormalizer.normalizeUrl("https://www.xiaohongshu.com/discovery/item/674123456789abcdef123456?xsec_token=abc&xsec_source=pc"),
        )
        assertEquals(
            "https://x.com/0xmomonifty/status/2127638310596325747",
            UrlNormalizer.normalizeUrl("http://mobile.twitter.com/0xmomonifty/status/2127638310596325747/?s=46&t=xyz"),
        )
    }

    @Test
    fun `detectPlatform and inferDefaultClipType identify video sources`() {
        assertEquals("抖音", UrlNormalizer.detectPlatform("https://v.douyin.com/iRNBxxxx/"))
        assertEquals("小红书", UrlNormalizer.detectPlatform("http://xhslink.com/a/xyz987"))
        assertEquals("视频", UrlNormalizer.inferDefaultClipType("https://v.douyin.com/iRNBxxxx/"))
        assertEquals("视频", UrlNormalizer.inferDefaultClipType("https://b23.tv/BV1xx411c7mD"))
        assertEquals("推文", UrlNormalizer.inferDefaultClipType("https://x.com/user/status/123"))
    }

    @Test
    fun `ShareTextParser cleans Douyin and Xiaohongshu copy boilerplate`() {
        val douyinShare =
            "8.74 复制打开抖音，看看【AI老张的作品】本地工作流全拆解 #AI工具 https://v.douyin.com/iRNBxxxx/ 01/25 g@b.At Rkp:/"
        val parsed = ShareTextParser.parse(douyinShare)
        assertEquals("https://v.douyin.com/iRNBxxxx/", parsed.url)
        assertEquals("抖音", parsed.platform)
        assertEquals("AI老张", parsed.author)
        assertEquals(listOf("AI工具"), parsed.hashtags)
        assertTrue(parsed.title.contains("本地工作流全拆解"))
        assertFalse(parsed.title.contains("复制打开抖音"))

        val xhsShare =
            "65 英英发布了一篇小红书笔记，快来看吧！ 😆 abc123 😆 账号权重低怎么办 http://xhslink.com/a/xyz987 复制本条信息，打开【小红书】App查看精彩内容！"
        val xhsParsed = ShareTextParser.parse(xhsShare)
        assertEquals("http://xhslink.com/a/xyz987", xhsParsed.url)
        assertEquals("小红书", xhsParsed.platform)
        assertEquals("英英", xhsParsed.author)
        assertTrue(xhsParsed.title.contains("账号权重低怎么办"))
    }

    @Test
    fun `LinkResolver follows redirects and ignores blocked placeholder titles`() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", "text/html; charset=utf-8")
                    .setBody(
                        """
                        <html><head>
                        <meta property="og:title" content="安全验证" />
                        </head><body></body></html>
                        """.trimIndent(),
                    ),
            )
            val mockUrl = server.url("/item/123").toString()
            val resolver = LinkResolver(OkHttpClient())
            val output = resolver.resolve("我的测试标题 $mockUrl")

            // 遇到「安全验证」占位标题不被覆盖，保留原本标题
            assertTrue(output.clip.title.contains("我的测试标题"))
            assertEquals(mockUrl, output.clip.url)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `SettingsCodec imports desktop ExtensionSettings JSON and exports compatibly`() {
        val desktopJson = """
            {
              "version": 1,
              "feishu": {
                "appId": "cli_test123",
                "appSecret": "sec_abc",
                "appToken": "bas_xyz",
                "tableId": "tbl_999",
                "baseUrl": "https://open.feishu.cn"
              },
              "ai": {
                "enabled": false,
                "model": "deepseek-chat",
                "autoRefineTitle": false
              },
              "preferences": {
                "defaultTags": ["待阅读", "视频"],
                "defaultCategory": "AI技术类",
                "rememberLastCategory": true
              }
            }
        """.trimIndent()

        val imported = SettingsCodec.importJson("\uFEFF$desktopJson")
        assertEquals("cli_test123", imported.feishu.appId)
        assertEquals("AI技术类", imported.preferences.defaultCategory)
        assertEquals(listOf("待阅读", "视频"), imported.preferences.defaultTags)

        val reExported = SettingsCodec.exportJson(imported)
        assertNotNull(SettingsCodec.importJson(reExported))
    }
}
