# 02 - 飞书应用配置与多维表格设计规范

本文档提供**中国版飞书（`open.feishu.cn`）**自建应用配置步骤、标准 14 字段多维表格 Schema、零服务器本地 `tenant_access_token` 缓存方案、直连读写查重 API 规范，以及一键建表初始化脚本参考实现。

> 如未来需切换到海外版 Lark，只需在插件设置页将「飞书 API 域名」修改为 `https://open.larksuite.com` 即可（并在 `manifest` 权限中放行），其余 API 路径完全一致。

---

## 1. 飞书开放平台前置配置（必做）

### 1.1 安全管理本地凭证

> **重要安全规范**：切勿在源代码、插件打包产物或 Git 仓库中写入真实 `App Secret`。
> - 执行一次性的本地建表脚本时，通过本地 `.env`（已加入 `.gitignore`）传入；
> - 日常使用时，仅在个人设备的插件设置页（存入本地 `chrome.storage.local`）及个人手机快捷工具的私有变量中填写。
> - 如此前在聊天记录中粘贴过 `App Secret`，建议前往 [飞书开放平台控制台](https://open.feishu.cn/app) -> 凭证与基础信息页面点击「重置」生成新 Secret。

你需要准备以下 4 项配置：
- `appId`：飞书自建应用 App ID（形如 `cli_xxxxxxxxxxxxxxxx`）
- `appSecret`：飞书自建应用 App Secret
- `appToken`：目标多维表格的 Base Token
- `tableId`：目标数据表 ID（以 `tbl` 开头）

### 1.2 开通应用权限并发布版本

进入飞书开放平台应用后台 -> **开发配置 -> 权限管理**，搜索并勾选以下权限：

| 权限标识（Scope） | 用途说明 | 是否必需 |
| :--- | :--- | :---: |
| `bitable:app` | 多维表格应用读写（包含读取字段、查询/新增/更新记录、自动建字段） | **必需** |
| `base:table:read` / `base:record:read` / `base:record:write` | （若新版控制台启用细粒度权限，勾选对应多维表格读写权限） | 视控制台版本 |

> **极易遗漏步骤**：勾选权限后，必须点击左侧 **版本管理与发布 -> 创建版本 -> 申请线上发布**，**未发布版本则权限不生效！**

### 1.3 为目标多维表格「添加文档应用」（最高频踩坑点）

仅在后台开通权限还不够，飞书要求**在具体的多维表格文档内显式授权**该自建应用（同时这也天然将凭证权限隔离在这一张表内，极大提升本地存储安全性）：

1. 在飞书客户端或网页版打开用来存放收藏内容的**多维表格**（若尚未创建，新建一个空白多维表格，建议命名为「网页内容收藏库」）。
2. 点击页面右上角 **`...`（更多）** -> **`更多`** -> **`添加文档应用`**。
3. 搜索并选择你的自建应用，权限选择 **「可管理」**（执行一键建表脚本需管理字段权限；日常写入最低需「可编辑」）。

### 1.4 提取 `appToken` 与 `tableId`

在浏览器中打开目标多维表格，观察地址栏 URL：

```text
https://your-domain.feishu.cn/base/BascnCMII2ORej2RItqpZZUNAde?table=tblsRc9GRRXKqhvW&view=vew...
                                   └──────── appToken ────────┘       └─── tableId ───┘
```

- `appToken`：路径 `/base/` 后面的字符串（如 `BascnCMII2ORej2RItqpZZUNAde`）。
- `tableId`：参数 `table=` 后面的字符串（以 `tbl` 开头，如 `tblsRc9GRRXKqhvW`）。

> **如果多维表格放在「知识库 (Wiki)」中怎么办？**
> 知识库 URL 形如 `/wiki/wikcnXXX?table=tblYYY`，此时 `wikcnXXX` **不是** `appToken`。建议直接将多维表格建在「云空间」下，或通过 `GET /open-apis/wiki/v2/spaces/get_node?token=wikcnXXX` 换取真正的 `obj_token` 作为 `appToken`。

---

## 2. 标准多维表格字段设计（14 个字段）

飞书多维表格的索引列（第一列）设为 `标题`（文本类型 `1`）。全部 14 个标准字段如下：

| 序号 | 字段名（严格匹配） | 飞书字段类型 (`type`) | 写入值 JSON 格式 | 说明与用途 |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `标题` | 多行文本 (`1`) | `"推文/文章标题"` | 索引列。推文无标题时取作者 + 正文前 40 字 |
| 2 | `来源平台` | 单选 (`3`) | `"X"` | 预置选项：`X`、`网页`、`公众号`、`GitHub`、`小红书`、`其他` |
| 3 | `收藏类型` | 单选 (`3`) | `"推文"` | 预置选项：`推文`、`长文`、`划词剪藏` |
| 4 | `正文内容` | 多行文本 (`1`) | `"完整 Markdown/文本"` | 整篇推文/文章正文（含引用推文、串推拼接） |
| 5 | `划词摘录` | 多行文本 (`1`) | `"用户高亮选中的文本"` | 仅划词剪藏时填充，便于在表格中单独建「金句视图」 |
| 6 | `个人备注` | 多行文本 (`1`) | `"用户补充的想法"` | 来自插件 Popup 或快捷方式的用户批注 |
| 7 | `AI 摘要` | 多行文本 (`1`) | `""`（预留） | 留空；后续可由插件可选 AI 钩子或飞书表自带 AI 字段填充 |
| 8 | `标签` | 多选 (`4`) | `["AI", "深度好文"]` | 预置：`待阅读`、`深度好文`、`AI`、`技术`、`灵感`、`商业` |
| 9 | `作者` | 多行文本 (`1`) | `"0xmomonifty (@0xmomonifty)"` | 作者名与账号标识 |
| 10 | `原文链接` | 超链接 (`15`) | `{ "text": "打开原文", "link": "https://..." }` | 表格内可直接点击跳转原网页 |
| 11 | `规范链接` | 多行文本 (`1`) | `"https://x.com/0xmomonifty/status/..."` | **核心去重键**（去除追踪参数，统一 `x.com`） |
| 12 | `媒体链接` | 多行文本 (`1`) | `"[IMG] https://pbs.twimg.com/...\n[VIDEO] ..."` | 图片与视频原始 URL，每行一条，极速写入零存储消耗 |
| 13 | `原文发布时间` | 日期 (`5`) | `1735689600000` | Unix **毫秒**时间戳（无发布时间则省略该字段） |
| 14 | `收藏时间` | 日期 (`5`) | `1735776000000` | Unix **毫秒**时间戳（取客户端写入时刻 `Date.now()`） |

> **关键格式注意事项（避坑）**：
> 1. **日期字段 (`type: 5`)** 必须传入 **13 位毫秒级数字时间戳**（`Date.now()`），传入 ISO 字符串或 10 位秒级时间戳会报错。
> 2. **超链接字段 (`type: 15`)** 必须传入 `{ "text": "...", "link": "https://..." }` 对象。
> 3. **多选字段 (`type: 4`)** 必须传入非空字符串数组 `string[]`；无标签时省略该字段。
> 4. **单元格文本上限**：单单元格正文控制在 **48,000 字符以内**（SDK 写入前自动截断并附注提示）。

---

## 3. 零服务器本地 `tenant_access_token` 缓存机制

飞书 `tenant_access_token` 有效期为 **7200 秒（2 小时）**。在零服务器架构下，浏览器插件的 Background Service Worker 可能会在闲置 30 秒后休眠重启，因此不能只靠内存变量，而是采用 **「内存 + `chrome.storage.local` 持久化缓存」**，提前 10 分钟（600 秒）自动刷新，并且按 `appId` 隔离缓存（切换应用配置时自动失效）。

### 3.1 通用 Token 缓存抽象 (`packages/shared/src/feishu-client.ts`)

```typescript
// 可注入的 Token 存储接口：浏览器插件传入 chrome.storage.local 实现，Node 脚本传入内存实现
export interface CachedToken {
  appId: string;
  token: string;
  expiresAt: number; // 过期时间戳（毫秒）
}

export interface TokenStore {
  get(): Promise<CachedToken | null>;
  set(data: CachedToken): Promise<void>;
  clear(): Promise<void>;
}

const REFRESH_BUFFER_MS = 10 * 60 * 1000; // 提前 10 分钟刷新

/**
 * 获取有效的 tenant_access_token（自动命中本地缓存，即将过期则静默刷新）
 */
export async function fetchTenantAccessToken(
  config: { appId: string; appSecret: string; baseUrl?: string },
  store: TokenStore
): Promise<string> {
  const now = Date.now();
  const cached = await store.get();

  // 仅当缓存属于当前 appId 且距离过期大于 10 分钟时复用
  if (cached && cached.appId === config.appId && cached.expiresAt - REFRESH_BUFFER_MS > now) {
    return cached.token;
  }

  const baseUrl = (config.baseUrl || 'https://open.feishu.cn').replace(/\/$/, '');
  const resp = await fetch(`${baseUrl}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      app_id: config.appId,
      app_secret: config.appSecret,
    }),
  });

  const data = (await resp.json()) as {
    code: number;
    msg: string;
    tenant_access_token?: string;
    expire?: number;
  };

  if (data.code !== 0 || !data.tenant_access_token) {
    throw new Error(`飞书鉴权失败: [${data.code}] ${data.msg}`);
  }

  const expireSec = data.expire ?? 7200;
  await store.set({
    appId: config.appId,
    token: data.tenant_access_token,
    expiresAt: now + expireSec * 1000,
  });

  return data.tenant_access_token;
}
```

---

## 4. 飞书多维表格直连 API 规范

所有请求均由客户端直接发往 `{baseUrl}/open-apis/bitable/v1/...`，请求头携带：
- `Authorization: Bearer <tenant_access_token>`
- `Content-Type: application/json; charset=utf-8`

### 4.1 按规范链接查重（整篇去重）

- **端点**：`POST /open-apis/bitable/v1/apps/{appToken}/tables/{tableId}/records/search`
- **触发条件**：`clipType` 为 `推文` 或 `长文` 且 `mode !== 'append'`。
- **请求体**：
  ```json
  {
    "page_size": 5,
    "filter": {
      "conjunction": "and",
      "conditions": [
        {
          "field_name": "规范链接",
          "operator": "is",
          "value": ["https://x.com/0xmomonifty/status/2127638310596325747"]
        },
        {
          "field_name": "收藏类型",
          "operator": "isNot",
          "value": ["划词剪藏"]
        }
      ]
    }
  }
  ```
- **命中处理**：若 `data.items.length > 0`，取第一条记录的 `record_id` 执行更新，同时将原有 `标签` 与本次新选 `标签` 取去重并集。

### 4.2 新增记录

- **端点**：`POST /open-apis/bitable/v1/apps/{appToken}/tables/{tableId}/records`
- **请求体示例**：
  ```json
  {
    "fields": {
      "标题": "0xmomonifty: 深度分享...",
      "来源平台": "X",
      "收藏类型": "推文",
      "正文内容": "完整推文正文...",
      "个人备注": "值得复盘的观点",
      "标签": ["待阅读", "深度好文"],
      "作者": "0xmomonifty (@0xmomonifty)",
      "原文链接": {
        "text": "打开原文",
        "link": "https://x.com/0xmomonifty/status/2127638310596325747"
      },
      "规范链接": "https://x.com/0xmomonifty/status/2127638310596325747",
      "媒体链接": "[IMG] https://pbs.twimg.com/media/xxx?format=jpg&name=orig",
      "原文发布时间": 1735689600000,
      "收藏时间": 1735776000000
    }
  }
  ```

### 4.3 更新已有记录

- **端点**：`PUT /open-apis/bitable/v1/apps/{appToken}/tables/{tableId}/records/{record_id}`
- **合并策略**：刷新 `标题`、`正文内容`、`作者`、`媒体链接`、`收藏时间`；`标签` 取新旧并集；`个人备注` 仅在新输入非空时更新（避免清空旧备注）。

### 4.4 查询表字段（健康检查 + 拉取标签选项）

- **端点**：`GET /open-apis/bitable/v1/apps/{appToken}/tables/{tableId}/fields?page_size=100`
- **用途**：
  1. 在插件设置页「测试连接」时校验 14 个标准字段是否齐全；
  2. 提取 `field_name === "标签"` 下的 `property.options[].name` 缓存至本地，供 Popup 弹窗一键点选标签。

---

## 5. 一键建表初始化脚本 (`scripts/init-feishu-table.ts`)

仅需在首次建表时在本地电脑运行一次，自动校验并补齐 14 个标准字段（幂等安全，不会删除已有列或数据）：

```typescript
// 运行方式（PowerShell）：
// $env:FEISHU_APP_ID="cli_xxx"; $env:FEISHU_APP_SECRET="xxx"; $env:FEISHU_APP_TOKEN="basxxx"; $env:FEISHU_TABLE_ID="tblxxx"
// npx tsx scripts/init-feishu-table.ts

const BASE_URL = (process.env.FEISHU_BASE_URL || 'https://open.feishu.cn').replace(/\/$/, '');
const APP_ID = process.env.FEISHU_APP_ID!;
const APP_SECRET = process.env.FEISHU_APP_SECRET!;
const APP_TOKEN = process.env.FEISHU_APP_TOKEN!;
const TABLE_ID = process.env.FEISHU_TABLE_ID!;

// 标准 14 字段清单
const REQUIRED_FIELDS = [
  { field_name: '标题', type: 1 },
  {
    field_name: '来源平台',
    type: 3,
    property: {
      options: ['X', '网页', '公众号', 'GitHub', '小红书', '其他'].map((name) => ({ name })),
    },
  },
  {
    field_name: '收藏类型',
    type: 3,
    property: {
      options: ['推文', '长文', '划词剪藏'].map((name) => ({ name })),
    },
  },
  { field_name: '正文内容', type: 1 },
  { field_name: '划词摘录', type: 1 },
  { field_name: '个人备注', type: 1 },
  { field_name: 'AI 摘要', type: 1 },
  {
    field_name: '标签',
    type: 4,
    property: {
      options: ['待阅读', '深度好文', 'AI', '技术', '灵感', '商业'].map((name) => ({ name })),
    },
  },
  { field_name: '作者', type: 1 },
  { field_name: '原文链接', type: 15 },
  { field_name: '规范链接', type: 1 },
  { field_name: '媒体链接', type: 1 },
  { field_name: '原文发布时间', type: 5, property: { date_formatter: 'yyyy/MM/dd HH:mm' } },
  { field_name: '收藏时间', type: 5, property: { date_formatter: 'yyyy/MM/dd HH:mm' } },
];

async function getToken(): Promise<string> {
  const res = await fetch(`${BASE_URL}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: APP_ID, app_secret: APP_SECRET }),
  });
  const json = (await res.json()) as any;
  if (json.code !== 0) throw new Error(`鉴权失败: [${json.code}] ${json.msg}`);
  return json.tenant_access_token;
}

async function main() {
  if (!APP_ID || !APP_SECRET || !APP_TOKEN || !TABLE_ID) {
    throw new Error('缺少环境变量：FEISHU_APP_ID / FEISHU_APP_SECRET / FEISHU_APP_TOKEN / FEISHU_TABLE_ID');
  }

  const token = await getToken();
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json; charset=utf-8',
  };

  // 1. 拉取当前字段列表
  const listRes = await fetch(
    `${BASE_URL}/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_ID}/fields?page_size=100`,
    { headers }
  );
  const listJson = (await listRes.json()) as any;
  if (listJson.code !== 0) throw new Error(`查询字段失败: [${listJson.code}] ${listJson.msg}`);

  const existing = new Map<string, any>(
    (listJson.data?.items || []).map((f: any) => [f.field_name, f])
  );

  // 2. 自动将默认主键列重命名为「标题」
  const primaryField = (listJson.data?.items || []).find((f: any) => f.is_primary);
  if (primaryField && primaryField.field_name !== '标题' && !existing.has('标题')) {
    const renameRes = await fetch(
      `${BASE_URL}/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_ID}/fields/${primaryField.field_id}`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({ field_name: '标题', type: 1 }),
      }
    );
    const renameJson = (await renameRes.json()) as any;
    if (renameJson.code === 0) {
      console.log(`✅ 已将主键列 "${primaryField.field_name}" 重命名为 "标题"`);
      existing.set('标题', { field_name: '标题', type: 1 });
    }
  }

  // 3. 补建缺失字段
  for (const field of REQUIRED_FIELDS) {
    if (existing.has(field.field_name)) {
      const curr = existing.get(field.field_name);
      if (curr.type !== field.type) {
        console.warn(`⚠️ 字段 "${field.field_name}" 类型不匹配（当前=${curr.type}，期望=${field.type}）`);
      } else {
        console.log(`⏭️  已存在字段: ${field.field_name}`);
      }
      continue;
    }

    const createRes = await fetch(
      `${BASE_URL}/open-apis/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_ID}/fields`,
      { method: 'POST', headers, body: JSON.stringify(field) }
    );
    const createJson = (await createRes.json()) as any;
    if (createJson.code !== 0) {
      console.error(`❌ 创建 "${field.field_name}" 失败: [${createJson.code}] ${createJson.msg}`);
    } else {
      console.log(`✅ 创建字段成功: ${field.field_name} (type=${field.type})`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

---

## 6. 飞书高频错误码速查表

| 飞书错误码 | 常见原因 | 解决方案 |
| :---: | :--- | :--- |
| `99991663` / `99991661` | `tenant_access_token` 失效 | SDK 自动清除本地 Token 缓存并重试 1 次；仍失败则检查 `App ID` / `App Secret` |
| `91402` / `91403` / `1254002` | 无权访问目标多维表格 | 在多维表格右上角 `... -> 更多 -> 添加文档应用` 授权；并在开放平台确认已「发布版本」 |
| `1254043` | 字段名不存在 | 在插件设置页点击「测试连接」查看缺失字段列表，并运行 `init-feishu-table.ts` 补齐 |
| `1254060` / `1254064` | 字段类型不匹配 | 检查日期是否为 13 位毫秒数字、超链接是否为 `{ text, link }`、多选是否为 `string[]` |
| `1254607` | 多维表格限流 | SDK 延迟 500ms 自动重试 1 次 |
