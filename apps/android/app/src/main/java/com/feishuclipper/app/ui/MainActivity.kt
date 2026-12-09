package com.feishuclipper.app.ui

import android.content.ClipData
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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.feishuclipper.app.core.ClipHistoryItem
import com.feishuclipper.app.core.ExtensionSettings
import com.feishuclipper.app.core.FeishuBitableClient
import com.feishuclipper.app.core.FeishuConfig
import com.feishuclipper.app.core.UrlNormalizer
import com.feishuclipper.app.data.SettingsRepository
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 主界面：提供「收藏（剪贴板检测 + 手粘口令 + 通知栏磁贴引导）」「历史」「设置（JSON 一键同步）」三 Tab
 */
class MainActivity : ComponentActivity() {
    companion object {
        const val EXTRA_OPEN_TAB = "extra_open_tab"
    }

    private lateinit var repo: SettingsRepository
    private var detectedClipboardText by mutableStateOf<String?>(null)
    private var initialTab by mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = SettingsRepository(this)
        initialTab = intent?.getIntExtra(EXTRA_OPEN_TAB, 0) ?: 0

        setContent {
            ClipperTheme {
                MainScreen(
                    repo = repo,
                    initialTab = initialTab,
                    clipboardSuggestion = detectedClipboardText,
                    onRefreshClipboard = { refreshClipboardSuggestion(force = true) },
                    onDismissClipboard = { text ->
                        repo.setDismissedClipboardHash(text.hashCode().toString())
                        detectedClipboardText = null
                    },
                    onLaunchQuickClip = { rawText ->
                        startActivity(Intent(this, QuickClipActivity::class.java).apply {
                            putExtra(QuickClipActivity.EXTRA_PREFILL_TEXT, rawText)
                        })
                    },
                    onOpenExternalUrl = { url ->
                        runCatching {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        }
                    },
                )
            }
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            refreshClipboardSuggestion(force = false)
        }
    }

    private fun refreshClipboardSuggestion(force: Boolean) {
        val text = readClipboardText(this) ?: run {
            detectedClipboardText = null
            return
        }
        val url = UrlNormalizer.extractFirstUrl(text)
        if (url == null) {
            if (force) {
                Toast.makeText(this, "当前剪贴板中没有检测到网址", Toast.LENGTH_SHORT).show()
            }
            detectedClipboardText = null
            return
        }
        val hash = text.hashCode().toString()
        if (!force && hash == repo.getDismissedClipboardHash()) {
            detectedClipboardText = null
            return
        }
        detectedClipboardText = text
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainScreen(
    repo: SettingsRepository,
    initialTab: Int,
    clipboardSuggestion: String?,
    onRefreshClipboard: () -> Unit,
    onDismissClipboard: (String) -> Unit,
    onLaunchQuickClip: (String) -> Unit,
    onOpenExternalUrl: (String) -> Unit,
) {
    var selectedTab by remember { mutableIntStateOf(initialTab) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("飞书剪藏 · 跨端收藏助手", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                        Text("零服务器直连飞书 · 支持抖音/小红书视频源", fontSize = 11.sp, color = Color(0xFF64748B))
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Default.Add, contentDescription = "收藏") },
                    label = { Text("收藏") },
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    icon = { Icon(Icons.Default.List, contentDescription = "历史") },
                    label = { Text("历史") },
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2 },
                    icon = { Icon(Icons.Default.Settings, contentDescription = "设置") },
                    label = { Text("设置") },
                )
            }
        },
    ) { innerPadding ->
        Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
            when (selectedTab) {
                0 -> ClipHomeTab(
                    repo = repo,
                    clipboardSuggestion = clipboardSuggestion,
                    onRefreshClipboard = onRefreshClipboard,
                    onDismissClipboard = onDismissClipboard,
                    onLaunchQuickClip = onLaunchQuickClip,
                    onGoSettings = { selectedTab = 2 },
                )
                1 -> HistoryTab(repo = repo, onOpenUrl = onOpenExternalUrl)
                else -> SettingsTab(repo = repo)
            }
        }
    }
}

@Composable
private fun ClipHomeTab(
    repo: SettingsRepository,
    clipboardSuggestion: String?,
    onRefreshClipboard: () -> Unit,
    onDismissClipboard: (String) -> Unit,
    onLaunchQuickClip: (String) -> Unit,
    onGoSettings: () -> Unit,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val configured = remember(repo) { repo.loadSettings() != null }
    var fastSaveMode by remember { mutableStateOf(repo.isFastSaveMode()) }
    var manualInput by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (!configured) {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFFFFFBEB)),
                modifier = Modifier.fillMaxWidth().border(1.dp, Color(0xFFFCD34D), RoundedCornerShape(12.dp)),
            ) {
                Row(
                    modifier = Modifier.padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        "欢迎使用！请先导入桌面端配置 JSON 或填写飞书凭证",
                        fontSize = 13.sp,
                        color = Color(0xFF92400E),
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = onGoSettings) {
                        Text("立即配置", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        // 剪贴板自动识别提示卡
        if (!clipboardSuggestion.isNullOrBlank()) {
            val extractedUrl = UrlNormalizer.extractFirstUrl(clipboardSuggestion).orEmpty()
            val detectedPlat = UrlNormalizer.detectPlatform(extractedUrl)
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFFEFF6FF)),
                modifier = Modifier.fillMaxWidth().border(1.dp, Color(0xFF93C5FD), RoundedCornerShape(14.dp)),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                        Text("📋 检测到剪贴板有【$detectedPlat】链接", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Color(0xFF1E3A8A))
                        TextButton(onClick = { onDismissClipboard(clipboardSuggestion) }) {
                            Text("忽略", fontSize = 12.sp)
                        }
                    }
                    Text(
                        text = clipboardSuggestion,
                        fontSize = 12.sp,
                        color = Color(0xFF334155),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Button(
                        onClick = { onLaunchQuickClip(clipboardSuggestion) },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("⚡ 一键解析并收藏到飞书")
                    }
                }
            }
        }

        // 手动粘贴口令或链接
        Card(
            colors = CardDefaults.cardColors(containerColor = Color.White),
            elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("粘贴抖音 / 小红书 / B站口令或任意链接", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                OutlinedTextField(
                    value = manualInput,
                    onValueChange = { manualInput = it },
                    placeholder = { Text("在此长按粘贴完整分享文案或 URL，系统会自动清洗口令、还原短链并识别为视频地址源") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 3,
                    maxLines = 6,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        onClick = {
                            val clip = readClipboardText(context)
                            if (!clip.isNullOrBlank()) {
                                manualInput = clip
                            } else {
                                onRefreshClipboard()
                            }
                        },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("📋 粘贴剪贴板")
                    }
                    Button(
                        onClick = {
                            val text = manualInput.trim()
                            if (text.isBlank()) {
                                Toast.makeText(context, "请先粘贴链接或分享口令", Toast.LENGTH_SHORT).show()
                            } else {
                                onLaunchQuickClip(text)
                            }
                        },
                        modifier = Modifier.weight(1.3f),
                    ) {
                        Text("解析并收藏")
                    }
                }
            }
        }

        // 极速秒存模式开关卡
        Card(
            colors = CardDefaults.cardColors(containerColor = Color.White),
            elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                    Text("⚡ 极速秒存模式", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    Text(
                        "开启后，从系统分享或下拉通知栏磁贴触发时，自动使用上次分类存入飞书并在 1 秒后自动退回原 App。",
                        fontSize = 12.sp,
                        color = Color(0xFF64748B),
                    )
                }
                Switch(
                    checked = fastSaveMode,
                    onCheckedChange = {
                        fastSaveMode = it
                        repo.setFastSaveMode(it)
                    },
                )
            }
        }

        // 下拉通知栏磁贴使用指南卡
        Card(
            colors = CardDefaults.cardColors(containerColor = Color(0xFFF8FAFC)),
            modifier = Modifier.fillMaxWidth().border(1.dp, Color(0xFFE2E8F0), RoundedCornerShape(14.dp)),
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("🔔 小红书 / 抖音 2 秒无痛收藏秘籍", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Color(0xFF0F172A))
                Text("因为小红书/抖音屏蔽了安卓系统分享面板，推荐添置「下拉通知栏磁贴」：", fontSize = 12.sp, color = Color(0xFF475569))
                Text("1. 从手机顶部下滑打开控制中心，点右上角「编辑 / 铅笔」按钮。", fontSize = 12.sp, color = Color(0xFF334155))
                Text("2. 在下方待选开关里找到「飞书剪藏」，把它拖到顶部常用磁贴区。", fontSize = 12.sp, color = Color(0xFF334155))
                Text("3. 以后刷小红书或抖音看到好视频/干货：点「复制链接」→ 下拉点「飞书剪藏」→ 瞬间存进飞书！", fontSize = 12.sp, color = Color(0xFF2563EB), fontWeight = FontWeight.Medium)
            }
        }
    }
}

@Composable
private fun HistoryTab(
    repo: SettingsRepository,
    onOpenUrl: (String) -> Unit,
) {
    var items by remember { mutableStateOf(repo.loadHistory()) }
    val fmt = remember { SimpleDateFormat("MM/dd HH:mm", Locale.getDefault()) }

    if (items.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("暂无本地收藏记录，快去收藏第一条网页或视频吧", color = Color(0xFF64748B), fontSize = 14.sp)
        }
        return
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("近期本机收藏（${items.size} 条）", fontSize = 13.sp, color = Color(0xFF64748B))
            IconButton(onClick = {
                repo.clearHistory()
                items = emptyList()
            }) {
                Icon(Icons.Default.Delete, contentDescription = "清空历史", tint = Color(0xFF64748B))
            }
        }
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(items, key = { "${it.id}_${it.clippedAt}" }) { item ->
                HistoryCard(item = item, timeText = fmt.format(Date(item.clippedAt)), onOpenUrl = onOpenUrl)
            }
            item { Spacer(Modifier.height(16.dp)) }
        }
    }
}

@Composable
private fun HistoryCard(
    item: ClipHistoryItem,
    timeText: String,
    onOpenUrl: (String) -> Unit,
) {
    val (bg, fg) = platformBadgeColors(item.platform)
    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
        modifier = Modifier.fillMaxWidth().clickable { onOpenUrl(item.feishuRecordUrl) },
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(bg).padding(horizontal = 7.dp, vertical = 2.dp),
                    ) {
                        Text(item.platform, color = fg, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Box(
                        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(Color(0xFFF1F5F9)).padding(horizontal = 7.dp, vertical = 2.dp),
                    ) {
                        Text(item.clipType, color = Color(0xFF334155), fontSize = 11.sp)
                    }
                    if (item.category.isNotBlank()) {
                        Box(
                            modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(Color(0xFFE0E7FF)).padding(horizontal = 7.dp, vertical = 2.dp),
                        ) {
                            Text(item.category, color = Color(0xFF3730A3), fontSize = 11.sp)
                        }
                    }
                }
                Text(timeText, fontSize = 11.sp, color = Color(0xFF94A3B8))
            }
            Text(item.title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(item.canonicalUrl, fontSize = 11.sp, color = Color(0xFF64748B), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    "查看飞书记录 ↗",
                    fontSize = 12.sp,
                    color = Color(0xFF2563EB),
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.clickable { onOpenUrl(item.feishuRecordUrl) },
                )
                Text(
                    "打开原链接 ↗",
                    fontSize = 12.sp,
                    color = Color(0xFF475569),
                    modifier = Modifier.clickable { onOpenUrl(item.url) },
                )
            }
        }
    }
}

@Composable
private fun SettingsTab(repo: SettingsRepository) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    val initial = remember { repo.loadRawSettings() }

    var appId by remember { mutableStateOf(initial.feishu.appId) }
    var appSecret by remember { mutableStateOf(initial.feishu.appSecret) }
    var showSecret by remember { mutableStateOf(false) }
    var appToken by remember { mutableStateOf(initial.feishu.appToken) }
    var tableId by remember { mutableStateOf(initial.feishu.tableId) }
    var baseUrl by remember { mutableStateOf(initial.feishu.baseUrl) }
    var defaultCategory by remember { mutableStateOf(initial.preferences.defaultCategory) }
    var defaultTagsText by remember { mutableStateOf(initial.preferences.defaultTags.joinToString(", ")) }
    var rememberLastCategory by remember { mutableStateOf(initial.preferences.rememberLastCategory) }

    var quickUrl by remember { mutableStateOf("") }
    var jsonInput by remember { mutableStateOf("") }
    var showJsonBox by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var statusBanner by remember { mutableStateOf<Pair<Boolean, String>?>(null) }

    fun hydrate(s: ExtensionSettings) {
        appId = s.feishu.appId
        appSecret = s.feishu.appSecret
        appToken = s.feishu.appToken
        tableId = s.feishu.tableId
        baseUrl = s.feishu.baseUrl
        defaultCategory = s.preferences.defaultCategory
        defaultTagsText = s.preferences.defaultTags.joinToString(", ")
        rememberLastCategory = s.preferences.rememberLastCategory
    }

    fun buildConfig(): FeishuConfig {
        return FeishuConfig(
            appId = appId.trim(),
            appSecret = appSecret.trim(),
            appToken = appToken.trim(),
            tableId = tableId.trim(),
            baseUrl = baseUrl.trim().ifBlank { "https://open.feishu.cn" },
        )
    }

    fun persistCurrent(): ExtensionSettings {
        val current = repo.loadRawSettings()
        val parsedTags = defaultTagsText.split(',', '，', '\n').map { it.trim() }.filter { it.isNotBlank() }
        val next = current.copy(
            version = 1,
            feishu = buildConfig(),
            preferences = current.preferences.copy(
                defaultTags = parsedTags.ifEmpty { listOf("待阅读") },
                defaultCategory = defaultCategory.trim(),
                rememberLastCategory = rememberLastCategory,
            ),
        )
        return repo.saveSettings(next)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (statusBanner != null) {
            val (ok, msg) = statusBanner!!
            Surface(
                color = if (ok) Color(0xFFF0FDF4) else Color(0xFFFEF2F2),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().border(1.dp, if (ok) Color(0xFF86EFAC) else Color(0xFFFCA5A5), RoundedCornerShape(12.dp)),
            ) {
                Text(
                    text = (if (ok) "✅ " else "❌ ") + msg,
                    color = if (ok) Color(0xFF166534) else Color(0xFF991B1B),
                    fontSize = 13.sp,
                    modifier = Modifier.padding(12.dp),
                )
            }
        }

        // 卡片 1：跨端配置 JSON 一键导入/导出
        Card(
            colors = CardDefaults.cardColors(containerColor = Color(0xFFEFF6FF)),
            modifier = Modifier.fillMaxWidth().border(1.dp, Color(0xFFBFDBFE), RoundedCornerShape(14.dp)),
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("🔄 跨设备一键同步（与电脑插件 JSON 互通）", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Color(0xFF1E3A8A))
                Text("在电脑浏览器插件设置页点「复制配置 JSON」，发到手机复制后点下方按钮即可 1 秒完成全部配置。", fontSize = 12.sp, color = Color(0xFF334155))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                        onClick = {
                            val clip = readClipboardText(context)
                            if (clip.isNullOrBlank()) {
                                statusBanner = false to "剪贴板为空，请先复制电脑端导出的配置 JSON"
                            } else {
                                runCatching { repo.importSettingsJson(clip) }
                                    .onSuccess {
                                        hydrate(it)
                                        statusBanner = true to "已从剪贴板导入全部配置！建议点下方「测试连接」确认连通。"
                                    }
                                    .onFailure {
                                        statusBanner = false to (it.message ?: "导入失败")
                                    }
                            }
                        },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("📋 从剪贴板导入 JSON", fontSize = 12.sp)
                    }
                    OutlinedButton(
                        onClick = { showJsonBox = !showJsonBox },
                    ) {
                        Text(if (showJsonBox) "收起文本框" else "手动粘贴/导出", fontSize = 12.sp)
                    }
                }
                if (showJsonBox) {
                    OutlinedTextField(
                        value = jsonInput,
                        onValueChange = { jsonInput = it },
                        placeholder = { Text("粘贴配置 JSON 文本") },
                        modifier = Modifier.fillMaxWidth(),
                        minLines = 3,
                        maxLines = 6,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = {
                            runCatching { repo.importSettingsJson(jsonInput) }
                                .onSuccess {
                                    hydrate(it)
                                    jsonInput = ""
                                    statusBanner = true to "导入配置成功！"
                                }
                                .onFailure { statusBanner = false to (it.message ?: "导入失败") }
                        }) {
                            Text("导入文本")
                        }
                        OutlinedButton(onClick = {
                            val exported = repo.exportSettingsJson()
                            if (exported == null) {
                                statusBanner = false to "请先填写完整飞书 4 项配置再导出"
                            } else {
                                jsonInput = exported
                                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                cm?.setPrimaryClip(ClipData.newPlainText("feishu-clipper-settings", exported))
                                statusBanner = true to "已复制当前配置 JSON 到剪贴板"
                            }
                        }) {
                            Text("复制当前 JSON")
                        }
                    }
                }
            }
        }

        // 卡片 2：飞书直连凭证配置
        Card(
            colors = CardDefaults.cardColors(containerColor = Color.White),
            elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("🔗 飞书多维表格直连配置", fontWeight = FontWeight.Bold, fontSize = 14.sp)

                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = quickUrl,
                        onValueChange = { quickUrl = it },
                        label = { Text("粘贴多维表格链接快捷解析") },
                        modifier = Modifier.weight(1f),
                        singleLine = true,
                    )
                    OutlinedButton(onClick = {
                        val parts = UrlNormalizer.parseFeishuBitableUrl(quickUrl)
                        if (parts == null) {
                            statusBanner = false to "未能从链接提取 App Token 与 Table ID"
                        } else {
                            if (!parts.appToken.isNullOrBlank()) appToken = parts.appToken
                            if (!parts.tableId.isNullOrBlank()) tableId = parts.tableId
                            baseUrl = parts.baseUrl
                            quickUrl = ""
                            statusBanner = true to "已自动填入 App Token 与 Table ID"
                        }
                    }) {
                        Text("解析")
                    }
                }

                OutlinedTextField(value = appId, onValueChange = { appId = it }, label = { Text("App ID（如 cli_xxx）") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                OutlinedTextField(
                    value = appSecret,
                    onValueChange = { appSecret = it },
                    label = { Text("App Secret") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    visualTransformation = if (showSecret) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = {
                        TextButton(onClick = { showSecret = !showSecret }) {
                            Text(if (showSecret) "隐藏" else "显示", fontSize = 11.sp)
                        }
                    },
                )
                OutlinedTextField(value = appToken, onValueChange = { appToken = it }, label = { Text("App Token") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                OutlinedTextField(value = tableId, onValueChange = { tableId = it }, label = { Text("Table ID") }, modifier = Modifier.fillMaxWidth(), singleLine = true)

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("服务端点：", fontSize = 12.sp, color = Color(0xFF475569))
                    listOf("https://open.feishu.cn" to "国内飞书", "https://open.larksuite.com" to "海外 Lark").forEach { (url, label) ->
                        val active = baseUrl == url
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (active) Color(0xFF2563EB) else Color(0xFFF1F5F9))
                                .clickable { baseUrl = url }
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                        ) {
                            Text(label, fontSize = 12.sp, color = if (active) Color.White else Color(0xFF334155))
                        }
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                        onClick = {
                            val cfg = buildConfig()
                            if (!cfg.isComplete()) {
                                statusBanner = false to "请完整填写 App ID、App Secret、App Token 与 Table ID"
                            } else {
                                persistCurrent()
                                statusBanner = true to "配置已保存到本机"
                            }
                        },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("保存配置")
                    }
                    OutlinedButton(
                        enabled = !busy,
                        onClick = {
                            val cfg = buildConfig()
                            if (!cfg.isComplete()) {
                                statusBanner = false to "请先完整填写 4 项必填参数"
                                return@OutlinedButton
                            }
                            busy = true
                            scope.launch {
                                runCatching { FeishuBitableClient(cfg).checkHealth() }
                                    .onSuccess { h ->
                                        statusBanner = if (h.missingFields.isEmpty() && h.typeMismatches.isEmpty()) {
                                            true to "连接成功！15 个标准字段全部就绪（共 ${h.tableFieldCount} 列）。"
                                        } else {
                                            false to "连接正常，但缺少字段：${h.missingFields.joinToString("、")}，请点击下方「一键补齐字段与选项」。"
                                        }
                                    }
                                    .onFailure { statusBanner = false to (it.message ?: "连接测试失败") }
                                busy = false
                            }
                        },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("测试连接")
                    }
                }

                Button(
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF16A34A)),
                    onClick = {
                        val cfg = buildConfig()
                        if (!cfg.isComplete()) {
                            statusBanner = false to "请先完整填写 4 项必填参数"
                            return@Button
                        }
                        busy = true
                        scope.launch {
                            runCatching { FeishuBitableClient(cfg).ensureRequiredFields() }
                                .onSuccess { r ->
                                    val parts = mutableListOf<String>()
                                    if (r.created.isNotEmpty()) parts.add("补建字段：${r.created.joinToString("、")}")
                                    if (r.updatedOptions.isNotEmpty()) {
                                        val optDesc = r.updatedOptions.joinToString("；") { "${it.fieldName}(+${it.added.joinToString(",")})" }
                                        parts.add("无损补齐单选选项：$optDesc")
                                    }
                                    statusBanner = true to if (parts.isEmpty()) {
                                        "表格已包含全部 15 个标准字段及「抖音 / 视频」选项，无需修改。"
                                    } else {
                                        parts.joinToString("；")
                                    }
                                }
                                .onFailure { statusBanner = false to (it.message ?: "补齐失败") }
                            busy = false
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("⚡ 一键补齐缺失字段与选项（无损新增抖音/视频）")
                }
            }
        }

        // 卡片 3：偏好配置
        Card(
            colors = CardDefaults.cardColors(containerColor = Color.White),
            elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("🎨 收藏偏好", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                OutlinedTextField(value = defaultCategory, onValueChange = { defaultCategory = it }, label = { Text("默认内容分类（可留空）") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                OutlinedTextField(value = defaultTagsText, onValueChange = { defaultTagsText = it }, label = { Text("默认标签（英文逗号分隔）") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("自动记住上次选中的分类", fontSize = 13.sp)
                    Switch(checked = rememberLastCategory, onCheckedChange = { rememberLastCategory = it })
                }
                OutlinedButton(
                    onClick = {
                        persistCurrent()
                        statusBanner = true to "收藏偏好已保存"
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("保存偏好设置")
                }
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}
