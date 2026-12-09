// 局域网一键安装服务：供 Android Edge 正式版手机直接访问 URL 触发 Tampermonkey 安装页
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const USERSCRIPT_DIR = resolve(ROOT_DIR, 'apps/userscript');
const USERSCRIPT_FILE = resolve(USERSCRIPT_DIR, 'dist/feishu-web-clipper.user.js');
const BUILD_SCRIPT = resolve(USERSCRIPT_DIR, 'build.mjs');

export const DEFAULT_PORT = 18765;

export interface LanAddress {
  interfaceName: string;
  address: string;
  priority: number;
}

/**
 * 扫描本机可用的局域网 IPv4 地址，并按 Wi-Fi / 常见私网网段优先排序
 */
export function getLanIpv4Addresses(): LanAddress[] {
  const nets = networkInterfaces();
  const list: LanAddress[] = [];

  for (const [name, entries] of Object.entries(nets)) {
    if (!entries) continue;
    for (const item of entries) {
      if (item.family !== 'IPv4' || item.internal) continue;
      if (item.address.startsWith('169.254.')) continue;

      const lower = name.toLowerCase();
      let priority = 50;
      if (item.address.startsWith('192.168.')) priority -= 20;
      else if (item.address.startsWith('10.')) priority -= 15;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(item.address)) priority -= 10;

      if (/(wi-?fi|wlan|无线|ethernet|以太网)/i.test(lower)) priority -= 10;
      if (/(vethernet|wsl|docker|vmware|virtualbox|hyper-v|loopback|tailscale)/i.test(lower)) {
        priority += 40;
      }

      list.push({ interfaceName: name, address: item.address, priority });
    }
  }

  return list.sort((a, b) => a.priority - b.priority);
}

/**
 * 确保油猴脚本产物存在；如不存在则自动调用 esbuild 构建
 */
export function ensureUserscriptBuilt(scriptPath = USERSCRIPT_FILE): void {
  if (existsSync(scriptPath)) return;
  console.log('ℹ️ 未找到油猴脚本产物，正在自动构建 apps/userscript/dist/feishu-web-clipper.user.js ...');
  execFileSync(process.execPath, [BUILD_SCRIPT], {
    cwd: USERSCRIPT_DIR,
    stdio: 'inherit',
  });
}

function buildInstallGuideHtml(scriptSizeKb: string, installUrl: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>安装 Feishu Web Clipper（Android Edge 油猴版）</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 16px 36px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.6;
    }
    .card {
      max-width: 520px;
      margin: 0 auto;
      background: #ffffff;
      border-radius: 18px;
      padding: 22px 18px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
      border: 1px solid #e2e8f0;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 20px;
      line-height: 1.3;
    }
    .sub {
      margin: 0 0 18px;
      font-size: 13px;
      color: #64748b;
    }
    .btn {
      display: block;
      width: 100%;
      text-align: center;
      text-decoration: none;
      padding: 14px 16px;
      border-radius: 12px;
      font-weight: 700;
      font-size: 16px;
      margin-bottom: 10px;
    }
    .btn-primary {
      background: linear-gradient(135deg, #2563eb, #0ea5e9);
      color: #ffffff;
      box-shadow: 0 8px 18px rgba(37, 99, 235, 0.25);
    }
    .btn-secondary {
      background: #f1f5f9;
      color: #334155;
      font-size: 14px;
      font-weight: 600;
    }
    .steps {
      margin: 18px 0 0;
      padding: 14px 14px 14px 30px;
      background: #f8fafc;
      border-radius: 12px;
      font-size: 13.5px;
      color: #334155;
    }
    .steps li { margin-bottom: 8px; }
    .steps li:last-child { margin-bottom: 0; }
    code {
      background: #e2e8f0;
      padding: 1px 6px;
      border-radius: 6px;
      font-size: 12px;
      word-break: break-all;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>🔖 Feishu Web Clipper 油猴版</h1>
    <p class="sub">专为 Android Edge 正式版打造 · 零服务器直连飞书多维表格（约 ${scriptSizeKb} kB）</p>

    <a class="btn btn-primary" href="/feishu-web-clipper.user.js">⚡ 一键安装到 Tampermonkey</a>
    <a class="btn btn-secondary" href="/feishu-web-clipper.user.js" download="feishu-web-clipper.user.js">⬇ 备用：下载 .user.js 到本地导入</a>

    <ol class="steps">
      <li>确认 Android Edge 正式版已从「底部菜单 ≡ → 扩展」安装官方 <strong>Tampermonkey（油猴）</strong>。</li>
      <li>点击上方蓝色按钮，Edge 会自动跳转到 Tampermonkey 脚本安装页，点击 <strong>安装</strong> 即可。</li>
      <li>打开任意网页（如 X.com），点击屏幕右侧边缘的<strong>蓝色半透明小浮球</strong> → 点右上角 <strong>⚙ 设置</strong> → 点击「选择 JSON 配置文件上传」（或粘贴 JSON 文本）即可一键完成同步。</li>
    </ol>
    <p class="sub" style="margin-top:14px;margin-bottom:0;">直链地址：<code>${installUrl}</code></p>
  </div>
</body>
</html>`;
}

/**
 * 创建局域网油猴安装 HTTP 服务实例（可供测试或 CLI 直接启动）
 */
export function createUserscriptServer(scriptPath = USERSCRIPT_FILE): Server {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    if (pathname === '/feishu-web-clipper.user.js' || pathname === '/install.user.js') {
      if (!existsSync(scriptPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('未找到油猴脚本文件，请先运行 pnpm userscript:build');
        return;
      }

      const content = readFileSync(scriptPath, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(content);
      return;
    }

    if (pathname === '/' || pathname === '/index.html') {
      const sizeKb = existsSync(scriptPath)
        ? (statSync(scriptPath).size / 1024).toFixed(1)
        : '0';
      const host = req.headers.host || `127.0.0.1:${DEFAULT_PORT}`;
      const html = buildInstallGuideHtml(sizeKb, `http://${host}/feishu-web-clipper.user.js`);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, scriptExists: existsSync(scriptPath) }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });
}

function parsePortArg(): number {
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort < 65536) {
    return envPort;
  }
  for (const arg of process.argv.slice(2)) {
    const match = arg.match(/^--port=(\d+)$/);
    if (match) {
      const port = Number(match[1]);
      if (Number.isInteger(port) && port > 0 && port < 65536) return port;
    }
  }
  return DEFAULT_PORT;
}

const isMainModule =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  ensureUserscriptBuilt();
  const port = parsePortArg();
  const server = createUserscriptServer();

  server.listen(port, '0.0.0.0', () => {
    const lanList = getLanIpv4Addresses();
    const sizeKb = (statSync(USERSCRIPT_FILE).size / 1024).toFixed(1);

    console.log('');
    console.log('==============================================================');
    console.log(`🚀 Feishu Web Clipper 油猴脚本局域网安装服务已启动 (${sizeKb} kB)`);
    console.log('==============================================================');
    console.log('');

    if (lanList.length > 0) {
      console.log('📱 请确保手机与电脑连接同一个 Wi-Fi，在 Android Edge 正式版打开以下任一地址：');
      console.log('');
      for (const item of lanList.slice(0, 4)) {
        console.log(`  [${item.interfaceName}]`);
        console.log(`    引导安装页：http://${item.address}:${port}/`);
        console.log(`    直装脚本链：http://${item.address}:${port}/feishu-web-clipper.user.js`);
      }
    } else {
      console.log(`  本机访问：http://127.0.0.1:${port}/`);
    }

    console.log('');
    console.log('💡 提示：若手机打不开链接，请检查 Windows 防火墙是否放行 Node.js 专用网络访问，');
    console.log(`   或直接把文件传到手机导入：${USERSCRIPT_FILE}`);
    console.log('   按 Ctrl + C 即可停止此临时安装服务。');
    console.log('');
  });
}
