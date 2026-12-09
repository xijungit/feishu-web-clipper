// AI 增强钩子与原生 Android 工程结构完整性校验测试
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

describe('自研原生 Android 客户端工程校验', () => {
  it('Manifest 包含分享与磁贴入口、Schema 对齐且绝不含真实凭证', () => {
    const manifestPath = path.resolve(
      process.cwd(),
      'apps/android/app/src/main/AndroidManifest.xml'
    );
    const modelsPath = path.resolve(
      process.cwd(),
      'apps/android/app/src/main/java/com/feishuclipper/app/core/Models.kt'
    );

    const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
    const modelsRaw = fs.readFileSync(modelsPath, 'utf8');

    expect(manifestRaw).toContain('android.intent.action.SEND');
    expect(manifestRaw).toContain('.service.ClipTileService');
    expect(manifestRaw).toContain('QuickClipActivity');

    expect(modelsRaw).toContain('"抖音"');
    expect(modelsRaw).toContain('"视频"');
    // 严格确保源码中未硬编码任何 cli_ 开头的真实 App ID
    expect(manifestRaw + modelsRaw).not.toMatch(/cli_[a-z0-9]{10,}/i);
  });
});
