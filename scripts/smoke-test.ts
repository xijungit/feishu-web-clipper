// 端到端真实冒烟自测脚本：验证 X.com 解析 + 飞书首次写入 + 去重更新 + 划词追加
// 运行方式：pnpm feishu:smoke [可选测试URL]
import { FeishuBitableClient, resolveXPost, type ClipInput } from '@clipper/shared';
import { readFeishuEnvConfig } from './load-env.js';

const DEFAULT_TEST_URL = 'https://x.com/0xmomonifty/status/2127638310596325747';

async function main() {
  const targetUrl = process.argv[2] || DEFAULT_TEST_URL;
  const config = readFeishuEnvConfig();
  const client = new FeishuBitableClient(config);

  console.log('1️⃣  正在检查飞书多维表格连通性与字段结构...');
  const health = await client.checkHealth();
  if (health.missingFields.length > 0) {
    throw new Error(`表结构缺失字段：${health.missingFields.join(', ')}，请先运行 pnpm feishu:init`);
  }
  console.log(`   ✅ 飞书已连通（表内共 ${health.tableFieldCount} 个字段，14 项标准字段完整）`);

  console.log(`\n2️⃣  正在通过公开接口解析 X 推文：${targetUrl}`);
  const resolved = await resolveXPost(targetUrl);

  let basePayload: ClipInput;
  if (resolved) {
    console.log(`   ✅ 解析成功（来源：${resolved.resolveSource}）`);
    console.log(`   标题：${resolved.payload.title}`);
    console.log(`   作者：${resolved.payload.author ?? '未知'}`);
    console.log(`   正文长度：${resolved.payload.content.length} 字，媒体数：${resolved.payload.mediaUrls?.length ?? 0}`);
    basePayload = {
      ...resolved.payload,
      tags: ['待阅读'],
      note: 'M1 端到端自测（首次写入）',
    };
  } else {
    console.warn('   ⚠️ 公开接口暂未返回内容（可能网络未覆盖 X 或推文受限），使用降级样例测试写入链路');
    basePayload = {
      title: 'X 推文降级自测样例',
      url: targetUrl,
      platform: 'X',
      clipType: '推文',
      content: '当前环境无法访问 X 公开接口，此条记录用于验证飞书直连写入与去重更新链路。',
      tags: ['待阅读'],
      note: 'M1 端到端自测（降级首次写入）',
    };
  }

  console.log('\n3️⃣  执行第一次整篇写入（预期创建或命中已有去重）...');
  const first = await client.saveClip(basePayload);
  console.log(`   ✅ 结果：action=${first.action}, recordId=${first.recordId}`);

  console.log('\n4️⃣  附带追踪参数 (?s=46&t=smoke_test) 与新标签执行第二次写入（预期命中去重并更新）...');
  const second = await client.saveClip({
    ...basePayload,
    url: `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}s=46&t=smoke_test`,
    tags: ['深度好文'],
    note: 'M1 端到端自测（二次去重更新验证）',
  });
  console.log(`   ✅ 结果：action=${second.action}, recordId=${second.recordId}`);
  if (second.action !== 'updated' || second.recordId !== first.recordId) {
    throw new Error('去重校验未通过：第二次写入未命中第一次的 recordId！');
  }

  console.log('\n5️⃣  同一链接执行划词剪藏（预期独立追加新行，不覆盖整篇记录）...');
  const highlight = await client.saveClip({
    title: `[摘录] ${basePayload.title}`,
    url: targetUrl,
    platform: 'X',
    clipType: '划词剪藏',
    excerpt: '这是 M1 自动化自测的划词摘录片段，验证划词不会覆盖原整篇记录。',
    content: '这是 M1 自动化自测的划词摘录片段，验证划词不会覆盖原整篇记录。',
    tags: ['灵感'],
  });
  console.log(`   ✅ 结果：action=${highlight.action}, recordId=${highlight.recordId}`);
  if (highlight.action !== 'created' || highlight.recordId === first.recordId) {
    throw new Error('划词追加校验未通过：划词应新建独立记录！');
  }

  console.log('\n🎉 M1 端到端全部验证通过！可在飞书查看最新记录：');
  console.log(`   整篇记录：${second.feishuRecordUrl}`);
  console.log(`   划词记录：${highlight.feishuRecordUrl}`);
}

main().catch((err) => {
  console.error('\n❌ 自测失败：', err instanceof Error ? err.message : err);
  process.exit(1);
});
