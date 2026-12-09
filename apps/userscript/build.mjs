// 使用 esbuild 将油猴版 TypeScript 源码与 @clipper/shared 打包为单文件 .user.js
import { build } from 'esbuild';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'));
const outDir = resolve(__dirname, 'dist');
const outFile = resolve(outDir, 'feishu-web-clipper.user.js');

mkdirSync(outDir, { recursive: true });

// Tampermonkey 标准脚本头（兼容 Android Edge 正式版 / Chrome / Firefox / Safari）
const userscriptBanner = `// ==UserScript==
// @name         Feishu Web Clipper 飞书网页收藏助手
// @namespace    https://feishu-web-clipper.local
// @version      ${pkg.version}
// @description  零服务器直连飞书多维表格：支持 X.com 推文/长文/原图与通用网页抓取、核心短标题提炼、自定义内容分类、吸附浮球与醒目提醒（专为 Android Edge 正式版优化）
// @author       Feishu Web Clipper
// @match        http://*/*
// @match        https://*/*
// @noframes
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_openInTab
// @connect      open.feishu.cn
// @connect      open.larksuite.com
// @connect      api.fxtwitter.com
// @connect      api.vxtwitter.com
// @connect      cdn.syndication.twimg.com
// @connect      *
// ==/UserScript==
`;

await build({
  entryPoints: [resolve(__dirname, 'src/main.ts')],
  bundle: true,
  format: 'iife',
  target: ['es2020', 'chrome100', 'firefox100'],
  outfile: outFile,
  banner: {
    js: userscriptBanner,
  },
  minify: false,
  charset: 'utf8',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

const sizeKb = (statSync(outFile).size / 1024).toFixed(2);
console.log(`✅ 油猴脚本构建完成：${outFile} (${sizeKb} kB)`);
