// 零依赖轻量 .env 加载器（供本地脚本读取飞书配置，优先保留系统已注入环境变量）
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FeishuConfigInput } from '@clipper/shared';

/** 从项目根目录 .env 文件加载环境变量（不覆盖终端已显式设置的变量） */
export function loadLocalEnvFile(envFilePath = resolve(process.cwd(), '.env')): void {
  if (!existsSync(envFilePath)) return;

  const raw = readFileSync(envFilePath, 'utf-8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();
    // 去除首尾成对单引号或双引号
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/** 读取并校验飞书 4 项基础环境变量 */
export function readFeishuEnvConfig(): FeishuConfigInput {
  loadLocalEnvFile();

  const appId = process.env.FEISHU_APP_ID?.trim();
  const appSecret = process.env.FEISHU_APP_SECRET?.trim();
  const appToken = process.env.FEISHU_APP_TOKEN?.trim();
  const tableId = process.env.FEISHU_TABLE_ID?.trim();
  const baseUrl = process.env.FEISHU_BASE_URL?.trim() || 'https://open.feishu.cn';

  const missing: string[] = [];
  if (!appId) missing.push('FEISHU_APP_ID');
  if (!appSecret) missing.push('FEISHU_APP_SECRET');
  if (!appToken) missing.push('FEISHU_APP_TOKEN');
  if (!tableId) missing.push('FEISHU_TABLE_ID');

  if (missing.length > 0) {
    throw new Error(
      `缺少必需环境变量：${missing.join(', ')}。\n请复制 .env.example 为 .env 并填入你的飞书凭证，或在终端设置环境变量后重试。`
    );
  }

  return {
    appId: appId!,
    appSecret: appSecret!,
    appToken: appToken!,
    tableId: tableId!,
    baseUrl,
  };
}
