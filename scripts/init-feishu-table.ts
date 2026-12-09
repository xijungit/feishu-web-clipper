// 飞书多维表格 15 个标准字段（含「内容分类」）一键初始化与校验脚本
// 运行方式：pnpm feishu:init
import { FeishuBitableClient, FEISHU_REQUIRED_FIELDS } from '@clipper/shared';
import { readFeishuEnvConfig } from './load-env.js';

async function main() {
  console.log('🚀 开始初始化飞书多维表格标准字段...\n');

  const config = readFeishuEnvConfig();
  const client = new FeishuBitableClient(config);

  const report = await client.ensureRequiredFields();

  if (report.renamedPrimary) {
    console.log('✅ 已将第一列默认主键列重命名为「标题」');
  }
  for (const name of report.created) {
    console.log(`✅ 新增字段成功：${name}`);
  }
  for (const name of report.skipped) {
    console.log(`⏭️  已存在字段（校验通过）：${name}`);
  }
  for (const mismatch of report.typeMismatches) {
    console.warn(
      `⚠️  字段类型不一致：${mismatch.fieldName}（当前 type=${mismatch.actualType}，期望 type=${mismatch.expectedType}），请在飞书表格中手工确认！`
    );
  }

  // 二次健康检查确认表结构完全就绪
  const health = await client.checkHealth();
  console.log('\n=== 初始化结果汇总 ===');
  console.log(`表格总字段数：${health.tableFieldCount}（标准字段要求：${FEISHU_REQUIRED_FIELDS.length}）`);
  console.log(`缺失字段：${health.missingFields.length === 0 ? '无' : health.missingFields.join(', ')}`);
  console.log(`类型冲突：${health.typeMismatches.length === 0 ? '无' : health.typeMismatches.length + ' 项'}`);
  console.log(`多维表格直达链接：${client.buildRecordUrl()}`);

  if (health.missingFields.length > 0 || health.typeMismatches.length > 0) {
    process.exitCode = 1;
  } else {
    console.log(`\n🎉 飞书多维表格 ${FEISHU_REQUIRED_FIELDS.length} 个标准字段（含「内容分类」）全部就绪！`);
  }
}

main().catch((err) => {
  console.error('\n❌ 初始化失败：', err instanceof Error ? err.message : err);
  process.exit(1);
});
