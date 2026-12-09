// FeishuBitableClient 飞书直连 SDK 单元测试（全 Mock，无外网依赖）
import { describe, expect, it, vi } from 'vitest';
import {
  FEISHU_FIELD_NAMES,
  FEISHU_REQUIRED_FIELDS,
  FeishuApiError,
  FeishuBitableClient,
  MemoryTokenStore,
} from '../src/index.js';

const MOCK_CONFIG = {
  appId: 'cli_test_app',
  appSecret: 'secret_test_only',
  appToken: 'bas_test_token',
  tableId: 'tbl_test_table',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('FeishuBitableClient', () => {
  it('会复用本地缓存的 tenant_access_token，并在 Token 失效时自动清空缓存重试一次', async () => {
    let authCalls = 0;
    let fieldsCalls = 0;

    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('/tenant_access_token/internal')) {
        authCalls++;
        return jsonResponse({
          code: 0,
          msg: 'ok',
          tenant_access_token: `token_${authCalls}`,
          expire: 7200,
        });
      }
      if (url.includes('/fields')) {
        fieldsCalls++;
        // 模拟第 2 次查字段时旧 token 失效（99991663）
        if (fieldsCalls === 2) {
          return jsonResponse({ code: 99991663, msg: 'token expired' });
        }
        return jsonResponse({
          code: 0,
          msg: 'ok',
          data: {
            items: FEISHU_REQUIRED_FIELDS.map((f, idx) => ({
              field_id: `fld_${idx}`,
              field_name: f.field_name,
              type: f.type,
              property: f.property,
            })),
          },
        });
      }
      throw new Error(`未预期的请求: ${url}`);
    });

    const client = new FeishuBitableClient(MOCK_CONFIG, {
      tokenStore: new MemoryTokenStore(),
      fetchImpl: mockFetch,
    });

    // 第一次查健康：应鉴权 1 次
    const h1 = await client.checkHealth();
    expect(h1.connected).toBe(true);
    expect(h1.missingFields).toEqual([]);
    expect(authCalls).toBe(1);

    // 第二次触发 99991663 后自动清缓存并重鉴权（authCalls 变为 2）并成功返回
    const tags = await client.listTagOptions();
    expect(tags).toContain('待阅读');
    expect(authCalls).toBe(2);
    expect(fieldsCalls).toBe(3);
  });

  it('ensureRequiredFields 能将默认主键列重命名为「标题」并仅补建缺失字段', async () => {
    const createdNames: string[] = [];
    let renamed = false;

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/tenant_access_token/internal')) {
        return jsonResponse({ code: 0, msg: 'ok', tenant_access_token: 'tok_1', expire: 7200 });
      }
      if (url.includes('/fields?') && method === 'GET') {
        return jsonResponse({
          code: 0,
          msg: 'ok',
          data: {
            items: [
              { field_id: 'fld_primary', field_name: '多行文本', type: 1, is_primary: true },
              { field_id: 'fld_author', field_name: '作者', type: 1 },
            ],
          },
        });
      }
      if (url.includes('/fields/fld_primary') && method === 'PUT') {
        renamed = true;
        return jsonResponse({ code: 0, msg: 'ok', data: {} });
      }
      if (url.endsWith('/fields') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        createdNames.push(body.field_name);
        return jsonResponse({ code: 0, msg: 'ok', data: {} });
      }
      throw new Error(`未预期请求: ${method} ${url}`);
    });

    const client = new FeishuBitableClient(MOCK_CONFIG, { fetchImpl: mockFetch });
    const report = await client.ensureRequiredFields();

    expect(renamed).toBe(true);
    expect(report.renamedPrimary).toBe(true);
    expect(report.skipped).toEqual(['标题', '作者']);
    expect(report.created).toHaveLength(FEISHU_REQUIRED_FIELDS.length - 2);
    expect(createdNames).toContain('内容分类');
    expect(createdNames).toContain('规范链接');
    expect(createdNames).toContain('媒体链接');
  });

  it('ensureRequiredFields 能为已有旧表的「来源平台」「收藏类型」无损追加「抖音」「视频」新选项', async () => {
    const updatedPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/tenant_access_token/internal')) {
        return jsonResponse({ code: 0, msg: 'ok', tenant_access_token: 'tok_1', expire: 7200 });
      }
      if (url.includes('/fields?') && method === 'GET') {
        return jsonResponse({
          code: 0,
          msg: 'ok',
          data: {
            items: FEISHU_REQUIRED_FIELDS.map((spec, idx) => {
              if (spec.field_name === FEISHU_FIELD_NAMES.PLATFORM) {
                return {
                  field_id: `fld_${idx}`,
                  field_name: spec.field_name,
                  type: spec.type,
                  property: {
                    options: [
                      { id: 'opt_1', name: 'X', color: 1 },
                      { id: 'opt_2', name: '小红书', color: 2 },
                      { id: 'opt_custom', name: '我的自定义平台', color: 3 },
                    ],
                  },
                };
              }
              if (spec.field_name === FEISHU_FIELD_NAMES.CLIP_TYPE) {
                return {
                  field_id: `fld_${idx}`,
                  field_name: spec.field_name,
                  type: spec.type,
                  property: {
                    options: [{ id: 'opt_t1', name: '长文', color: 1 }],
                  },
                };
              }
              return {
                field_id: `fld_${idx}`,
                field_name: spec.field_name,
                type: spec.type,
                property: spec.property,
              };
            }),
          },
        });
      }
      if (url.includes('/fields/fld_') && method === 'PUT') {
        updatedPayloads.push({ url, body: JSON.parse(String(init?.body)) });
        return jsonResponse({ code: 0, msg: 'ok', data: {} });
      }
      throw new Error(`未预期请求: ${method} ${url}`);
    });

    const client = new FeishuBitableClient(MOCK_CONFIG, { fetchImpl: mockFetch });
    const report = await client.ensureRequiredFields();

    expect(report.created).toEqual([]);
    expect(report.updatedOptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldName: '来源平台',
          added: expect.arrayContaining(['抖音']),
        }),
        expect.objectContaining({
          fieldName: '收藏类型',
          added: expect.arrayContaining(['视频']),
        }),
      ])
    );

    // 验证原有自定义选项与 option id/color 被完整保留
    const platformUpdate = updatedPayloads.find((p) => p.url.endsWith('/fields/fld_1'))!;
    const options = (platformUpdate.body.property as { options: Array<{ id?: string; name: string }> })
      .options;
    expect(options).toEqual(
      expect.arrayContaining([
        { id: 'opt_custom', name: '我的自定义平台', color: 3 },
        { name: '抖音' },
      ])
    );
  });

  it('saveClip 支持整篇新增、查重更新并合并标签、以及划词追加不覆盖', async () => {
    const records: Array<{ record_id: string; fields: Record<string, unknown> }> = [];
    let seq = 1;

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/tenant_access_token/internal')) {
        return jsonResponse({ code: 0, msg: 'ok', tenant_access_token: 'tok_1', expire: 7200 });
      }
      if (url.endsWith('/records/search') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        const targetCanonical = body.filter.conditions[0].value[0];
        const matched = records.filter(
          (r) =>
            r.fields[FEISHU_FIELD_NAMES.CANONICAL_URL] === targetCanonical &&
            r.fields[FEISHU_FIELD_NAMES.CLIP_TYPE] !== '划词剪藏'
        );
        return jsonResponse({ code: 0, msg: 'ok', data: { items: matched } });
      }
      if (url.endsWith('/records') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        const rec = { record_id: `rec_${seq++}`, fields: body.fields };
        records.push(rec);
        return jsonResponse({ code: 0, msg: 'ok', data: { record: { record_id: rec.record_id } } });
      }
      if (url.includes('/records/rec_') && method === 'PUT') {
        const id = url.split('/').pop()!;
        const body = JSON.parse(String(init?.body));
        const target = records.find((r) => r.record_id === id)!;
        target.fields = { ...target.fields, ...body.fields };
        return jsonResponse({ code: 0, msg: 'ok', data: { record: { record_id: id } } });
      }
      throw new Error(`未预期请求: ${method} ${url}`);
    });

    const client = new FeishuBitableClient(MOCK_CONFIG, { fetchImpl: mockFetch });

    // 1. 首次写入推文（带内容分类） -> created
    const r1 = await client.saveClip({
      title: '0xmomonifty 推文',
      url: 'https://x.com/0xmomonifty/status/2127638310596325747?s=46',
      clipType: '推文',
      category: 'AI技术类',
      content: '原始正文',
      tags: ['待阅读'],
      mediaUrls: [{ type: 'image', url: 'https://pbs.twimg.com/media/1.jpg?name=orig' }],
    });
    expect(r1.action).toBe('created');
    expect(r1.canonicalUrl).toBe('https://x.com/0xmomonifty/status/2127638310596325747');
    expect(records).toHaveLength(1);
    expect(records[0].fields[FEISHU_FIELD_NAMES.CATEGORY]).toBe('AI技术类');

    // 2. 同链接带不同追踪参数再次整篇写入（未传分类） -> updated，合并新旧标签并保留原分类
    const r2 = await client.saveClip({
      title: '0xmomonifty 推文（更新）',
      url: 'https://twitter.com/0xmomonifty/status/2127638310596325747/?utm_source=test',
      clipType: '推文',
      content: '更新后的更完整正文',
      tags: ['深度好文'],
    });
    expect(r2.action).toBe('updated');
    expect(r2.recordId).toBe(r1.recordId);
    expect(records).toHaveLength(1);
    expect(records[0].fields[FEISHU_FIELD_NAMES.TAGS]).toEqual(['待阅读', '深度好文']);
    expect(records[0].fields[FEISHU_FIELD_NAMES.CATEGORY]).toBe('AI技术类');

    // 3. 同链接执行划词剪藏 -> 直接新增独立行，不覆盖原推文
    const r3 = await client.saveClip({
      title: '[摘录] 0xmomonifty',
      url: 'https://x.com/0xmomonifty/status/2127638310596325747',
      clipType: '划词剪藏',
      excerpt: '这是一段值得记住的金句',
      content: '这是一段值得记住的金句',
      tags: ['灵感'],
    });
    expect(r3.action).toBe('created');
    expect(r3.recordId).not.toBe(r1.recordId);
    expect(records).toHaveLength(2);
  });

  it('飞书返回无权限错误码（91403）时抛出 FEISHU_PERMISSION_DENIED 中文异常', async () => {
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('/tenant_access_token/internal')) {
        return jsonResponse({ code: 0, msg: 'ok', tenant_access_token: 'tok_1', expire: 7200 });
      }
      return jsonResponse({ code: 91403, msg: 'Forbidden' });
    });

    const client = new FeishuBitableClient(MOCK_CONFIG, { fetchImpl: mockFetch });
    await expect(client.checkHealth()).rejects.toMatchObject({
      name: 'FeishuApiError',
      code: 'FEISHU_PERMISSION_DENIED',
      rawCode: 91403,
    } satisfies Partial<FeishuApiError>);
  });
});
