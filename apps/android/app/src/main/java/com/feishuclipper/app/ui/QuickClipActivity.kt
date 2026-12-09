package com.feishuclipper.app.ui

import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import com.feishuclipper.app.core.ClipHistoryItem
import com.feishuclipper.app.core.ClipPayload
import com.feishuclipper.app.core.FeishuBitableClient
import com.feishuclipper.app.core.FeishuSchema
import com.feishuclipper.app.core.LinkResolver
import com.feishuclipper.app.core.SaveClipResult
import com.feishuclipper.app.core.UrlNormalizer
import com.feishuclipper.app.data.SettingsRepository
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

/**
 * 透明半屏快捷收藏浮层：
 * 支持 1) 系统分享 ACTION_SEND 2) 下拉通知栏磁贴自动读剪贴板 3) 主界面传参预填
 */
class QuickClipActivity : ComponentActivity() {
    companion object {
        const val EXTRA_FROM_TILE = "extra_from_tile"
        const val EXTRA_PREFILL_TEXT = "extra_prefill_text"
    }

    private lateinit var repo: SettingsRepository
    private val linkResolver = LinkResolver()

    private var waitingClipboardOnFocus by mutableStateOf(false)
    private var incomingTextState by mutableStateOf<String?>(null)
    private var launchTriggerCounter by mutableStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = SettingsRepository(this)
        handleIncomingIntent(intent)

        setContent {
            ClipperTheme {
                QuickClipSheet(
                    repo = repo,
                    linkResolver = linkResolver,
                    incomingText = incomingTextState,
                    triggerKey = launchTriggerCounter,
                    waitingClipboard = waitingClipboardOnFocus,
                    onRequestReReadClipboard = {
                        readClipboardAndStart()
                    },
                    onOpenSettings = {
                        startActivity(Intent(this, MainActivity::class.java).apply {
                            putExtra(MainActivity.EXTRA_OPEN_TAB, 2)
                        })
                        finish()
                    },
                    onOpenUrl = { url ->
                        runCatching {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        }
                    },
                    onDismiss = { finish() },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // Android 10+ 要求窗口拿到焦点后才能安全读取系统剪贴板
        if (hasFocus && waitingClipboardOnFocus) {
            waitingClipboardOnFocus = false
            readClipboardAndStart()
        }
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) {
            waitingClipboardOnFocus = true
            return
        }

        val prefill = intent.getStringExtra(EXTRA_PREFILL_TEXT)
        if (!prefill.isNullOrBlank()) {
            waitingClipboardOnFocus = false
            incomingTextState = prefill
            launchTriggerCounter++
            return
        }

        if (intent.action == Intent.ACTION_SEND) {
            val extraText = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
            val extraSubject = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
            val merged = listOf(extraSubject, extraText).filter { it.isNotBlank() }.joinToString(" ").trim()
            if (merged.isNotBlank()) {
                waitingClipboardOnFocus = false
                incomingTextState = merged
                launchTriggerCounter++
                return
            }
        }

        // 来自通知栏磁贴或其他入口：等待窗口获得焦点读取剪贴板
        waitingClipboardOnFocus = true
    }

    private fun readClipboardAndStart() {
        val text = readClipboardText(this)
        if (!text.isNullOrBlank()) {
            incomingTextState = text
            launchTriggerCounter++
        } else {
            // 某些 ROM 在 onWindowFocusChanged 首帧延迟同步剪贴板，延迟 120ms 再尝试一次
            lifecycleScope.launch {
                delay(120)
                val retryText = readClipboardText(this@QuickClipActivity)
                incomingTextState = retryText ?: ""
                launchTriggerCounter++
            }
        }
    }
}

fun readClipboardText(context: Context): String? {
    return try {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return null
        val clip = cm.primaryClip ?: return null
        if (clip.itemCount <= 0) return null
        clip.getItemAt(0)?.coerceToText(context)?.toString()?.trim()?.takeIf { it.isNotEmpty() }
    } catch (_: Exception) {
        null
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickClipSheet(
    repo: SettingsRepository,
    linkResolver: LinkResolver,
    incomingText: String?,
    triggerKey: Int,
    waitingClipboard: Boolean,
    onRequestReReadClipboard: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenUrl: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    val settings = remember(triggerKey) { repo.loadSettings() }

    var fastSaveMode by remember { mutableStateOf(repo.isFastSaveMode()) }
    var resolving by remember { mutableStateOf(true) }
    var saving by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf("") }
    var saveResult by remember { mutableStateOf<SaveClipResult?>(null) }

    // 表单状态
    var rawPasteInput by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var sourceUrl by remember { mutableStateOf("") }
    var canonicalUrl by remember { mutableStateOf("") }
    var platform by remember { mutableStateOf("网页") }
    var clipType by remember { mutableStateOf("长文") }
    var content by remember { mutableStateOf("") }
    var author by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var mediaUrls by remember { mutableStateOf<List<com.feishuclipper.app.core.MediaItem>?>(null) }

    val (cachedCats, cachedTags) = remember { repo.loadCachedMetadata() }
    var availableCategories by remember { mutableStateOf(cachedCats) }
    var availableTags by remember { mutableStateOf(cachedTags) }
    var selectedCategory by remember {
        val cfg = repo.loadSettings()
        val remembered = if (cfg?.preferences?.rememberLastCategory != false) {
            repo.loadLastSelectedCategory()
        } else {
            ""
        }
        mutableStateOf(remembered.ifBlank { cfg?.preferences?.defaultCategory.orEmpty() })
    }
    var selectedTags by remember {
        mutableStateOf(repo.loadSettings()?.preferences?.defaultTags ?: listOf("待阅读"))
    }
    var showNewCatDialog by remember { mutableStateOf(false) }
    var newCatText by remember { mutableStateOf("") }

    suspend fun performSave(autoCloseOnSuccess: Boolean) {
        val currentSettings = repo.loadSettings()
        if (currentSettings == null) {
            errorMsg = "尚未配置飞书参数，请先去设置页面导入配置 JSON"
            return
        }
        if (sourceUrl.isBlank()) {
            errorMsg = "未检测到有效网址，请粘贴包含链接的内容"
            return
        }
        saving = true
        errorMsg = ""
        try {
            val client = FeishuBitableClient(currentSettings.feishu)
            val payload = ClipPayload(
                title = title.trim().ifBlank { sourceUrl },
                url = sourceUrl,
                canonicalUrl = canonicalUrl.ifBlank { null },
                platform = platform,
                clipType = clipType,
                category = selectedCategory.trim().ifBlank { null },
                content = content,
                note = note.trim().ifBlank { null },
                tags = selectedTags.ifEmpty { null },
                author = author.trim().ifBlank { null },
                mediaUrls = mediaUrls,
            )
            val result = client.saveClip(payload)
            saveResult = result

            if (selectedCategory.isNotBlank() && currentSettings.preferences.rememberLastCategory) {
                repo.saveLastSelectedCategory(selectedCategory)
            }
            repo.setDismissedClipboardHash((incomingText ?: rawPasteInput).hashCode().toString())
            repo.appendHistory(
                ClipHistoryItem(
                    id = result.recordId.ifBlank { UUID.randomUUID().toString() },
                    title = payload.title,
                    url = payload.url,
                    canonicalUrl = result.canonicalUrl,
                    platform = platform,
                    clipType = clipType,
                    category = selectedCategory.trim(),
                    action = result.action,
                    feishuRecordUrl = result.feishuRecordUrl,
                    clippedAt = System.currentTimeMillis(),
                )
            )

            if (autoCloseOnSuccess) {
                Toast.makeText(
                    context,
                    "✅ 已保存到飞书${if (selectedCategory.isNotBlank()) " · $selectedCategory" else ""}",
                    Toast.LENGTH_SHORT,
                ).show()
                delay(850)
                onDismiss()
            }
        } catch (e: Exception) {
            errorMsg = e.message ?: "写入飞书失败，请检查网络或权限"
        } finally {
            saving = false
        }
    }

    suspend fun resolveAndPopulate(rawText: String) {
        if (rawText.isBlank()) {
            resolving = false
            errorMsg = "剪贴板为空，请在下方粘贴抖音/小红书口令或网页链接"
            return
        }
        resolving = true
        errorMsg = ""
        saveResult = null
        rawPasteInput = rawText
        try {
            val out = linkResolver.resolve(rawText)
            title = out.clip.title
            sourceUrl = out.clip.url
            canonicalUrl = out.clip.canonicalUrl ?: out.clip.url
            platform = out.clip.platform ?: "网页"
            clipType = out.clip.clipType
            content = out.clip.content
            author = out.clip.author.orEmpty()
            mediaUrls = out.clip.mediaUrls
            resolving = false

            if (fastSaveMode && repo.loadSettings() != null) {
                performSave(autoCloseOnSuccess = true)
            }
        } catch (e: Exception) {
            resolving = false
            errorMsg = e.message ?: "链接识别失败，请检查粘贴内容是否包含网址"
        }
    }

    // 后台刷新飞书最新分类/标签选项（失败静默保留缓存）
    LaunchedEffect(triggerKey) {
        val cfg = repo.loadSettings() ?: return@LaunchedEffect
        runCatching {
            val meta = FeishuBitableClient(cfg.feishu).listMetadataOptions()
            val mergedCats = (meta.categories + repo.loadCustomCategories() + FeishuSchema.DEFAULT_CATEGORY_OPTIONS)
                .filter { it.isNotBlank() }
                .distinct()
            val mergedTags = meta.tags.ifEmpty { FeishuSchema.DEFAULT_TAG_OPTIONS }
            availableCategories = mergedCats
            availableTags = mergedTags
            repo.saveCachedMetadata(mergedCats, mergedTags)
        }
    }

    LaunchedEffect(triggerKey, incomingText, waitingClipboard) {
        if (!waitingClipboard && incomingText != null) {
            resolveAndPopulate(incomingText)
        }
    }

    // 半透明背景 + 底部卡片
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.42f))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
            ) { onDismiss() },
        contentAlignment = Alignment.BottomCenter,
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                ) {}
                .imePadding(),
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
            color = Color.White,
            shadowElevation = 16.dp,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
            ) {
                // 顶部拖动条与标题栏
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterHorizontally)
                        .size(width = 38.dp, height = 4.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(Color(0xFFCBD5E1)),
                )
                Spacer(Modifier.height(10.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("🔖 飞书剪藏", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        Spacer(Modifier.width(8.dp))
                        val (bg, fg) = platformBadgeColors(platform)
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(bg)
                                .padding(horizontal = 8.dp, vertical = 2.dp),
                        ) {
                            Text(platform, color = fg, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("⚡极速", fontSize = 12.sp, color = Color(0xFF475569))
                        Spacer(Modifier.width(4.dp))
                        Switch(
                            checked = fastSaveMode,
                            onCheckedChange = {
                                fastSaveMode = it
                                repo.setFastSaveMode(it)
                            },
                        )
                        IconButton(onClick = onRequestReReadClipboard) {
                            Icon(Icons.Default.Refresh, contentDescription = "重读剪贴板", tint = Color(0xFF475569))
                        }
                        IconButton(onClick = onDismiss) {
                            Icon(Icons.Default.Close, contentDescription = "关闭", tint = Color(0xFF475569))
                        }
                    }
                }

                HorizontalDivider(color = Color(0xFFF1F5F9))
                Spacer(Modifier.height(10.dp))

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f, fill = false)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (settings == null) {
                        Surface(
                            color = Color(0xFFFFFBEB),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth().border(1.dp, Color(0xFFFCD34D), RoundedCornerShape(12.dp)),
                        ) {
                            Row(
                                modifier = Modifier.padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text("尚未配置飞书参数，点右侧导入桌面 JSON", fontSize = 12.sp, color = Color(0xFF92400E), modifier = Modifier.weight(1f))
                                TextButton(onClick = onOpenSettings) {
                                    Text("去配置")
                                }
                            }
                        }
                    }

                    if (saveResult != null) {
                        Surface(
                            color = Color(0xFFF0FDF4),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth().border(1.dp, Color(0xFF86EFAC), RoundedCornerShape(12.dp)),
                        ) {
                            Row(
                                modifier = Modifier.padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    text = if (saveResult!!.action == "updated") "✅ 已更新飞书已有记录" else "✅ 已成功收录到飞书",
                                    color = Color(0xFF166534),
                                    fontWeight = FontWeight.SemiBold,
                                    fontSize = 13.sp,
                                    modifier = Modifier.weight(1f),
                                )
                                TextButton(onClick = { onOpenUrl(saveResult!!.feishuRecordUrl) }) {
                                    Text("查看飞书 ↗")
                                }
                            }
                        }
                    }

                    if (errorMsg.isNotBlank()) {
                        Surface(
                            color = Color(0xFFFEF2F2),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth().border(1.dp, Color(0xFFFCA5A5), RoundedCornerShape(12.dp)),
                        ) {
                            Text(
                                text = "❌ $errorMsg",
                                color = Color(0xFF991B1B),
                                fontSize = 12.sp,
                                modifier = Modifier.padding(12.dp),
                            )
                        }
                    }

                    if (resolving || waitingClipboard) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.5.dp)
                            Spacer(Modifier.width(10.dp))
                            Text("正在清洗口令与还原视频/网页短链…", fontSize = 13.sp, color = Color(0xFF475569))
                        }
                    } else if (sourceUrl.isBlank()) {
                        OutlinedTextField(
                            value = rawPasteInput,
                            onValueChange = { rawPasteInput = it },
                            label = { Text("粘贴抖音/小红书口令或网页链接") },
                            modifier = Modifier.fillMaxWidth(),
                            minLines = 3,
                            maxLines = 5,
                        )
                        Button(
                            onClick = { scope.launch { resolveAndPopulate(rawPasteInput) } },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("解析口令与短链")
                        }
                    } else {
                        // 收藏类型切换胶囊（视频 / 长文 / 推文 / 划词剪藏）
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            FeishuSchema.DEFAULT_CLIP_TYPE_OPTIONS.forEach { t ->
                                val active = clipType == t
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(if (active) Color(0xFF2563EB) else Color(0xFFF1F5F9))
                                        .clickable { clipType = t }
                                        .padding(horizontal = 12.dp, vertical = 6.dp),
                                ) {
                                    Text(
                                        text = t,
                                        fontSize = 12.sp,
                                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                        color = if (active) Color.White else Color(0xFF334155),
                                    )
                                }
                            }
                        }

                        // 核心标题
                        OutlinedTextField(
                            value = title,
                            onValueChange = { title = it },
                            label = { Text("核心标题（${title.length} 字）") },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                        )

                        // 规范链接与作者展示
                        Surface(
                            color = Color(0xFFF8FAFC),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                if (author.isNotBlank()) {
                                    Text("作者：$author", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = Color(0xFF334155))
                                }
                                Text(
                                    text = "规范源：$canonicalUrl",
                                    fontSize = 11.sp,
                                    color = Color(0xFF64748B),
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }

                        // 内容分类单选区
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = if (selectedCategory.isNotBlank()) "内容分类：$selectedCategory" else "内容分类（单选，可留空）",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color(0xFF475569),
                            )
                            Text(
                                text = "+ 新建分类",
                                fontSize = 12.sp,
                                color = Color(0xFF2563EB),
                                modifier = Modifier.clickable { showNewCatDialog = true },
                            )
                        }

                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            availableCategories.forEach { cat ->
                                val active = selectedCategory == cat
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(if (active) Color(0xFF4F46E5) else Color(0xFFF8FAFC))
                                        .border(
                                            1.dp,
                                            if (active) Color(0xFF4F46E5) else Color(0xFFCBD5E1),
                                            RoundedCornerShape(999.dp),
                                        )
                                        .clickable {
                                            selectedCategory = if (active) "" else cat
                                        }
                                        .padding(horizontal = 12.dp, vertical = 6.dp),
                                ) {
                                    Text(
                                        text = cat,
                                        fontSize = 12.sp,
                                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                        color = if (active) Color.White else Color(0xFF334155),
                                    )
                                }
                            }
                        }

                        // 标签多选
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            availableTags.forEach { tag ->
                                val active = selectedTags.contains(tag)
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(if (active) Color(0xFFDBEAFE) else Color.White)
                                        .border(
                                            1.dp,
                                            if (active) Color(0xFF2563EB) else Color(0xFFE2E8F0),
                                            RoundedCornerShape(999.dp),
                                        )
                                        .clickable {
                                            selectedTags = if (active) selectedTags - tag else selectedTags + tag
                                        }
                                        .padding(horizontal = 10.dp, vertical = 4.dp),
                                ) {
                                    Text(
                                        text = "#$tag",
                                        fontSize = 11.sp,
                                        color = if (active) Color(0xFF1D4ED8) else Color(0xFF475569),
                                    )
                                }
                            }
                        }

                        // 个人备注
                        OutlinedTextField(
                            value = note,
                            onValueChange = { note = it },
                            label = { Text("二创灵感 / 个人备注（可选）") },
                            modifier = Modifier.fillMaxWidth(),
                            maxLines = 3,
                        )
                    }
                }

                if (!resolving && !waitingClipboard && sourceUrl.isNotBlank()) {
                    Spacer(Modifier.height(12.dp))
                    Button(
                        onClick = { scope.launch { performSave(autoCloseOnSuccess = false) } },
                        enabled = !saving && settings != null,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (saveResult != null) Color(0xFF16A34A) else Color(0xFF2563EB),
                        ),
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Text(
                            text = when {
                                saving -> "正在直连飞书写入…"
                                saveResult != null -> "✅ 已收录到飞书（点此再次更新）"
                                selectedCategory.isNotBlank() -> "保存到飞书 · $selectedCategory"
                                else -> "保存到飞书"
                            },
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                        )
                    }
                }
            }
        }
    }

    if (showNewCatDialog) {
        AlertDialog(
            onDismissRequest = { showNewCatDialog = false },
            title = { Text("新建内容分类") },
            text = {
                OutlinedTextField(
                    value = newCatText,
                    onValueChange = { newCatText = it },
                    placeholder = { Text("如：二创爆款参考") },
                    singleLine = true,
                )
            },
            confirmButton = {
                Button(onClick = {
                    val clean = newCatText.trim().take(40)
                    if (clean.isNotEmpty()) {
                        repo.addCustomCategory(clean)
                        availableCategories = (availableCategories + clean).distinct()
                        selectedCategory = clean
                    }
                    newCatText = ""
                    showNewCatDialog = false
                }) {
                    Text("确定并选用")
                }
            },
            dismissButton = {
                OutlinedButton(onClick = { showNewCatDialog = false }) {
                    Text("取消")
                }
            },
        )
    }
}
