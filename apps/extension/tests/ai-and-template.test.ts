// AI 增强钩子与 Android HTTP Shortcuts 模板完整性校验测试
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { enrichContentWithAi } from '../src/lib/ai-enricher.js';

describe('enrichContentWithAi 可选 AI 钩子', () => {
  it('默认关闭时不发起任何网络请求', async () => {
    const mockFetch = vi.fn();
    const res = await enrichContentWithAi(
      { title: '测试标题', content: '一段正文内容', existingTags: ['AI'] },
      { enabled: false, model: 'deepseek-chat', autoRefineTitle: false },
      mockFetch as unknown as typeof fetch
    );
    expect(res).toEqual({});
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('开启后正常解析核心标题、摘要、推荐分类与标签（兼容 markdown json 代码块）', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content:
                '```json\n{"title":"零服务器直连飞书实战方案","summary":"零服务器直连飞书更稳定高效","category":"AI技术类","tags":["AI","技术","效率","多余标签"]}\n```',
            },
          },
        ],
      }),
    }));

    const res = await enrichContentWithAi(
      {
        title: '架构笔记',
        content: '这里是一篇关于零服务器直连架构的详细介绍。',
        existingTags: ['AI', '技术'],
        existingCategories: ['AI技术类', '生图提示词类', '免费资源类'],
      },
      {
        enabled: true,
        autoRefineTitle: true,
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-test-placeholder',
        model: 'deepseek-chat',
      },
      mockFetch as unknown as typeof fetch
    );

    expect(res.refinedTitle).toBe('零服务器直连飞书实战方案');
    expect(res.aiSummary).toBe('零服务器直连飞书更稳定高效');
    expect(res.suggestedCategory).toBe('AI技术类');
    expect(res.suggestedTags).toEqual(['AI', '技术', '效率']);
  });

  it('接口异常或超时时静默降级返回空对象，不阻断主流程', async () => {
    const mockFetch = vi.fn(async () => {
      throw new Error('network error');
    });

    const res = await enrichContentWithAi(
      { title: '测试', content: '测试内容', existingTags: [] },
      {
        enabled: true,
        autoRefineTitle: false,
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-test-placeholder',
        model: 'deepseek-chat',
      },
      mockFetch as unknown as typeof fetch
    );
    expect(res).toEqual({});
  });
});

describe('Android HTTP Shortcuts 模板文件校验', () => {
  it('JSON 合法、包含必要变量与脚本且绝不含真实凭证', () => {
    const templatePath = path.resolve(process.cwd(), 'mobile-shortcuts/android-http-shortcuts.json');
    const raw = fs.readFileSync(templatePath, 'utf8');
    const parsed = JSON.parse(raw) as {
      categories: Array<{ shortcuts: Array<{ name: string; codeOnPrepare: string }> }>;
      variables: Array<{ key: string; value: string; flags: number }>;
    };

    const varMap = new Map(parsed.variables.map((v) => [v.key, v]));
    expect(varMap.get('feishu_app_id')?.value).toBe('');
    expect(varMap.get('feishu_app_secret')?.value).toBe('');
    expect(varMap.get('feishu_app_token')?.value).toBe('');
    expect(varMap.get('feishu_table_id')?.value).toBe('');
    expect(varMap.get('feishu_default_category')?.value).toBe('');
    expect(varMap.get('shared_text')?.flags).toBe(1);

    const shortcut = parsed.categories[0]?.shortcuts[0];
    expect(shortcut?.name).toBe('收藏到飞书');
    expect(shortcut?.codeOnPrepare).toContain('api.fxtwitter.com');
    expect(shortcut?.codeOnPrepare).toContain('open.feishu.cn/open-apis/bitable/v1/apps');
    // 严格确保未硬编码任何 cli_ 开头的真实 App ID
    expect(raw).not.toMatch(/cli_[a-z0-9]{10,}/i);
  });
});
