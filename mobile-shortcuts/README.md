# Android 原生 App 分享直连指南（HTTP Shortcuts）

无需任何中转服务器，在 Android 手机的 **X App / 微信 / 小红书 / 任意浏览器** 点击「分享」即可一键收藏至飞书多维表格。

## 3 步完成配置

1. **安装开源 App「HTTP Shortcuts」**：
   - 支持 Google Play、F-Droid 或 GitHub Release (`Waboodoo/HTTP-Shortcuts`) 免费下载，无广告且开源。
2. **一键导入模板文件**：
   - 将本目录下的 [`android-http-shortcuts.json`](./android-http-shortcuts.json) 传到手机。
   - 打开 HTTP Shortcuts -> 右上角菜单 -> **Import / Export** -> **Import from File** -> 选择该 JSON 文件。
3. **填入 4 个飞书常量（仅填一次）**：
   - 打开左侧/顶部菜单 -> **Variables（变量）**，依次填入你的个人配置：
     - `feishu_app_id`：飞书自建应用 App ID
     - `feishu_app_secret`：飞书自建应用 App Secret
     - `feishu_app_token`：多维表格 URL 中 `/base/` 后的 App Token
     - `feishu_table_id`：数据表 URL 中 `table=` 后的 Table ID

## 日常使用

- 在手机 **X App** 打开任意推文（如 `https://x.com/0xmomonifty/status/2127638310596325747`）-> 点右下角「分享」-> 选择 **HTTP Shortcuts -> 收藏到飞书**。
- 原地等待 1~2 秒，顶部弹出 `✅ 已收藏到飞书` 即完成入库，包含完整正文、高清原图/视频原链与去重逻辑。

> 完整脚本源码见 [`clip-to-feishu.js`](./clip-to-feishu.js)（已内置于 JSON 模板中，便于随时查阅与二次定制）。
