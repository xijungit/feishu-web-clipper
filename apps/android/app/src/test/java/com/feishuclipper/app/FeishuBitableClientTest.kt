package com.feishuclipper.app

import com.feishuclipper.app.core.ClipPayload
import com.feishuclipper.app.core.FeishuBitableClient
import com.feishuclipper.app.core.FeishuConfig
import com.feishuclipper.app.core.FeishuSchema
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FeishuBitableClientTest {

    @Test
    fun `ensureRequiredFields losslessly appends Douyin and Video options without dropping existing ones`() = runTest {
        val server = MockWebServer()
        var putPlatformBody = ""

        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    path.contains("/tenant_access_token/internal") -> {
                        MockResponse().setBody("""{"code":0,"msg":"ok","tenant_access_token":"tok_1","expire":7200}""")
                    }
                    path.contains("/fields?") && request.method == "GET" -> {
                        val items = buildJsonArray {
                            FeishuSchema.REQUIRED_FIELDS.forEachIndexed { idx, spec ->
                                add(buildJsonObject {
                                    put("field_id", "fld_$idx")
                                    put("field_name", spec.fieldName)
                                    put("type", spec.type)
                                    put("is_primary", idx == 0)
                                    when (spec.fieldName) {
                                        FeishuSchema.FieldNames.PLATFORM -> putJsonObject("property") {
                                            putJsonArray("options") {
                                                add(buildJsonObject {
                                                    put("id", "opt_x")
                                                    put("name", "X")
                                                    put("color", 1)
                                                })
                                                add(buildJsonObject {
                                                    put("id", "opt_custom")
                                                    put("name", "我的自定义")
                                                    put("color", 4)
                                                })
                                            }
                                        }
                                        FeishuSchema.FieldNames.CLIP_TYPE -> putJsonObject("property") {
                                            putJsonArray("options") {
                                                add(buildJsonObject {
                                                    put("id", "opt_art")
                                                    put("name", "长文")
                                                })
                                            }
                                        }
                                        FeishuSchema.FieldNames.CATEGORY, FeishuSchema.FieldNames.TAGS -> putJsonObject("property") {
                                            putJsonArray("options") {
                                                spec.options?.forEach { name -> add(buildJsonObject { put("name", name) }) }
                                            }
                                        }
                                        else -> {}
                                    }
                                })
                            }
                        }
                        val resp = buildJsonObject {
                            put("code", 0)
                            put("msg", "ok")
                            putJsonObject("data") { put("items", items) }
                        }
                        MockResponse().setBody(resp.toString())
                    }
                    path.contains("/fields/fld_1") && request.method == "PUT" -> {
                        putPlatformBody = request.body.readUtf8()
                        MockResponse().setBody("""{"code":0,"msg":"ok","data":{}}""")
                    }
                    path.contains("/fields/fld_") && request.method == "PUT" -> {
                        MockResponse().setBody("""{"code":0,"msg":"ok","data":{}}""")
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        server.start()
        try {
            val client = FeishuBitableClient(
                config = FeishuConfig(
                    appId = "cli_test",
                    appSecret = "sec_test",
                    appToken = "bas_test",
                    tableId = "tbl_test",
                    baseUrl = server.url("/").toString().trimEnd('/'),
                ),
                httpClient = OkHttpClient(),
                retryDelayMs = 10L,
            )

            val report = client.ensureRequiredFields()
            assertTrue(report.created.isEmpty())
            assertTrue(report.updatedOptions.any { it.fieldName == "来源平台" && it.added.contains("抖音") })
            assertTrue(report.updatedOptions.any { it.fieldName == "收藏类型" && it.added.contains("视频") })
            assertTrue(putPlatformBody.contains("我的自定义"))
            assertTrue(putPlatformBody.contains("opt_custom"))
            assertTrue(putPlatformBody.contains("抖音"))
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `saveClip normalizes Douyin modal_id URL and creates record`() = runTest {
        val server = MockWebServer()
        var createdRecordFieldsJson = ""

        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    path.contains("/tenant_access_token/internal") -> {
                        MockResponse().setBody("""{"code":0,"msg":"ok","tenant_access_token":"tok_1","expire":7200}""")
                    }
                    path.endsWith("/records/search") && request.method == "POST" -> {
                        MockResponse().setBody("""{"code":0,"msg":"ok","data":{"items":[]}}""")
                    }
                    path.endsWith("/records") && request.method == "POST" -> {
                        createdRecordFieldsJson = request.body.readUtf8()
                        MockResponse().setBody("""{"code":0,"msg":"ok","data":{"record":{"record_id":"rec_dy_001"}}}""")
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        server.start()
        try {
            val client = FeishuBitableClient(
                config = FeishuConfig(
                    appId = "cli_test",
                    appSecret = "sec_test",
                    appToken = "bas_test",
                    tableId = "tbl_test",
                    baseUrl = server.url("/").toString().trimEnd('/'),
                ),
                httpClient = OkHttpClient(),
            )

            val res = client.saveClip(
                ClipPayload(
                    title = "测试抖音视频二创源",
                    url = "https://www.douyin.com/discover?modal_id=7456123456789012345",
                    platform = "抖音",
                    clipType = "视频",
                    category = "生视频提示词类",
                    tags = listOf("待阅读"),
                ),
            )

            assertEquals("created", res.action)
            assertEquals("rec_dy_001", res.recordId)
            assertEquals("https://www.douyin.com/video/7456123456789012345", res.canonicalUrl)
            assertTrue(createdRecordFieldsJson.contains("抖音"))
            assertTrue(createdRecordFieldsJson.contains("视频"))
        } finally {
            server.shutdown()
        }
    }
}
