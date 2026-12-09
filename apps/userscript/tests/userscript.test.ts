// 油猴版核心模块单元测试：覆盖 GM_xmlhttpRequest 封装、配置 JSON 导入/导出、站点黑名单与飞书链接解析
import { FeishuApiError } from '@clipper/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatErrorMessage, parseFeishuBitableUrl } from '../src/clipper-service.js';
import { createGmFetch, parseRawHeaders } from '../src/gm-fetch.js';
import {
  GmTokenStore,
  MAX_SETTINGS_FILE_BYTES,
  SETTINGS_FILE_ACCEPT_COMPAT,
  SETTINGS_FILE_ACCEPT_PRIMARY,
  addCustomCategory,
  exportSettingsJson,
  importSettingsFromFile,
  importSettingsJson,
  isHostHidden,
  loadLocalCategoriesSnapshot,
  loadSettings,
  loadUiPrefs,
  removeCustomCategory,
  saveUiPrefs,
  setStorageBackendForTest,
  toggleHostHidden,
  type StorageBackend,
} from '../src/gm-storage.js';
import type { GmXhrDetails } from '../src/gm-types.js';
import { computeViewportMetrics } from '../src/viewport.js';

function createMemoryBackend(): StorageBackend {
  const map = new Map<string, unknown>();
  return {
    get<T>(key: string, fallback: T): T {
      return map.has(key) ? (map.get(key) as T) : fallback;
    },
    set(key: string, value: unknown): void {
      map.set(key, value);
    },
    remove(key: string): void {
      map.delete(key);
    },
  };
}

describe('gm-fetch 免跨域请求封装', () => {
  it('能正确解析多行 HTTP 原始响应头', () => {
    const headers = parseRawHeaders(
      'Content-Type: application/json; charset=utf-8\r\nX-Request-Id: req-123\nInvalidLineWithoutColon\n'
    );
    expect(headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(headers.get('x-request-id')).toBe('req-123');
  });

  it('能将 GM_xmlhttpRequest 回调封装为标准 Response 对象并透传请求参数', async () => {
    let captured: GmXhrDetails | null = null;
    const mockFetch = createGmFetch((details) => {
      captured = details;
      details.onload?.({
        status: 200,
        statusText: 'OK',
        responseText: JSON.stringify({ code: 0, msg: 'success' }),
        responseHeaders: 'Content-Type: application/json\r\n',
      });
    });

    const resp = await mockFetch('https://open.feishu.cn/open-apis/test', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ hello: 'world' }),
    });

    expect(captured).not.toBeNull();
    expect(captured!.method).toBe('POST');
    expect(captured!.url).toBe('https://open.feishu.cn/open-apis/test');
    expect(captured!.headers?.Authorization).toBe('Bearer tok_1');
    expect(captured!.data).toBe('{"hello":"world"}');
    expect(resp.ok).toBe(true);
    expect(await resp.json()).toEqual({ code: 0, msg: 'success' });
  });

  it('204 No Content 响应不会因 body 参数抛出异常', async () => {
    const mockFetch = createGmFetch((details) => {
      details.onload?.({
        status: 204,
        statusText: 'No Content',
        responseText: '',
        responseHeaders: '',
      });
    });

    const resp = await mockFetch('https://example.com/empty');
    expect(resp.status).toBe(204);
    expect(await resp.text()).toBe('');
  });

  it('超时、网络错误或 AbortSignal 取消时正确 reject', async () => {
    const timeoutFetch = createGmFetch((details) => {
      details.ontimeout?.();
    });
    await expect(timeoutFetch('https://example.com/timeout')).rejects.toThrow('请求超时');

    const errorFetch = createGmFetch((details) => {
      details.onerror?.(new Error('blocked'));
    });
    await expect(errorFetch('https://example.com/err')).rejects.toThrow('blocked');

    const abortSpy = vi.fn();
    const controller = new AbortController();
    const abortableFetch = createGmFetch((details) => {
      return {
        abort: () => {
          abortSpy();
          details.onabort?.();
        },
      };
    });
    const pending = abortableFetch('https://example.com/abort', { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow('请求已取消');
    expect(abortSpy).toHaveBeenCalledTimes(1);
  });
});

describe('gm-storage 配置导入、Token 缓存与浮球偏好', () => {
  beforeEach(() => {
    setStorageBackendForTest(createMemoryBackend());
  });

  it('兼容桌面端导出的配置 JSON 一键导入与再导出', () => {
    const desktopJson = JSON.stringify({
      version: 1,
      feishu: {
        appId: 'cli_test123456',
        appSecret: 'secret_abcdef123456',
        appToken: 'bascnTestToken123',
        tableId: 'tblTestTable456',
        baseUrl: 'https://open.feishu.cn',
      },
      preferences: {
        defaultTags: ['深度阅读'],
        defaultCategory: 'AI技术类',
        rememberLastCategory: true,
        enableFloatingButton: true,
        hideFloatingOnTouch: true,
        enableXApiFallback: true,
        enableDesktopNotification: true,
      },
      ai: {
        enabled: false,
        model: 'deepseek-chat',
        autoRefineTitle: false,
      },
    });

    const saved = importSettingsJson(desktopJson);
    expect(saved.feishu.appId).toBe('cli_test123456');
    expect(saved.preferences.defaultCategory).toBe('AI技术类');

    const loaded = loadSettings();
    expect(loaded?.feishu.tableId).toBe('tblTestTable456');
    expect(JSON.parse(exportSettingsJson(saved)).version).toBe(1);
  });

  it('格式错误或缺少关键字段的 JSON 导入时给出中文提示', () => {
    expect(() => importSettingsJson('   ')).toThrow('请先上传 JSON 配置文件');
    expect(() => importSettingsJson('{invalid-json')).toThrow('JSON 格式无效');
    expect(() => importSettingsJson(JSON.stringify({ feishu: { appId: '' } }))).toThrow(
      '配置校验失败'
    );
  });

  it('支持从上传的 JSON 配置文件导入（兼容 UTF-8 BOM 并拦截空文件与超大文件）', async () => {
    const validJson = JSON.stringify({
      version: 1,
      feishu: {
        appId: 'cli_upload999',
        appSecret: 'secret_upload_abcdef',
        appToken: 'bascnUploadToken1',
        tableId: 'tblUploadTable1',
        baseUrl: 'https://open.feishu.cn',
      },
      preferences: {
        defaultTags: ['深度阅读'],
        defaultCategory: 'AI技术类',
        rememberLastCategory: true,
        enableFloatingButton: true,
        hideFloatingOnTouch: true,
        enableXApiFallback: true,
        enableDesktopNotification: true,
      },
      ai: {
        enabled: false,
        model: 'deepseek-chat',
        autoRefineTitle: false,
      },
    });

    const bomContent = `\uFEFF${validJson}`;
    const imported = await importSettingsFromFile({
      name: 'feishu-clipper-settings.json',
      size: bomContent.length,
      text: async () => bomContent,
    });
    expect(imported.feishu.appId).toBe('cli_upload999');
    expect(loadSettings()?.feishu.tableId).toBe('tblUploadTable1');

    await expect(
      importSettingsFromFile({
        name: 'empty.json',
        size: 0,
        text: async () => '',
      })
    ).rejects.toThrow('所选配置文件为空');

    await expect(
      importSettingsFromFile({
        name: 'huge.json',
        size: MAX_SETTINGS_FILE_BYTES + 1,
        text: async () => validJson,
      })
    ).rejects.toThrow('超过 1 MB');

    await expect(
      importSettingsFromFile({
        name: 'broken.json',
        size: 16,
        text: async () => '{not-json}',
      })
    ).rejects.toThrow('JSON 格式无效');
  });

  it('移动端文件选择器 accept 配置必须仅包含非媒体文档类型，严禁通配或图片/视频类型以免 Android Edge 误弹相机相册', () => {
    const presets = [SETTINGS_FILE_ACCEPT_PRIMARY, SETTINGS_FILE_ACCEPT_COMPAT];
    for (const accept of presets) {
      const tokens = accept
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
      expect(tokens).toContain('.json');
      expect(tokens).toContain('application/json');
      expect(tokens).toContain('text/plain');
      // 严禁出现会导致 Chromium Android SelectFileDialog 拉起相机/图库的通配或媒体 MIME
      expect(tokens).not.toContain('*/*');
      expect(tokens.some((t) => t.startsWith('image/') || t.startsWith('video/') || t.startsWith('audio/'))).toBe(
        false
      );
    }
    expect(SETTINGS_FILE_ACCEPT_COMPAT).toContain('application/octet-stream');
    expect(SETTINGS_FILE_ACCEPT_PRIMARY).not.toContain('application/octet-stream');
  });

  it('GmTokenStore 按域名和 AppID 隔离缓存并支持清除', async () => {
    const storeA = new GmTokenStore('cli_a', 'https://open.feishu.cn');
    const storeB = new GmTokenStore('cli_b', 'https://open.feishu.cn');

    await storeA.set({ token: 'tok_a', expiresAt: Date.now() + 3600_000, appId: 'cli_a' });
    expect((await storeA.get())?.token).toBe('tok_a');
    expect(await storeB.get()).toBeNull();

    await storeA.clear();
    expect(await storeA.get()).toBeNull();
  });

  it('支持自定义分类增删并与预置分类去重合并', () => {
    addCustomCategory('开发工具库');
    addCustomCategory('AI技术类');
    const snap = loadLocalCategoriesSnapshot();
    expect(snap).toContain('开发工具库');
    expect(snap.filter((c) => c === 'AI技术类')).toHaveLength(1);

    removeCustomCategory('开发工具库');
    expect(loadLocalCategoriesSnapshot()).not.toContain('开发工具库');
  });

  it('浮球偏好自动约束纵向比例并支持站点黑名单切换', () => {
    const saved = saveUiPrefs({ ballTopRatio: 1.9, ballEdge: 'left', quickSaveOnCategoryTap: true });
    expect(saved.ballTopRatio).toBe(0.85);
    expect(saved.ballEdge).toBe('left');
    expect(saved.quickSaveOnCategoryTap).toBe(true);

    expect(isHostHidden('x.com')).toBe(false);
    const firstToggle = toggleHostHidden('X.COM');
    expect(firstToggle.hidden).toBe(true);
    expect(isHostHidden('x.com')).toBe(true);
    expect(loadUiPrefs().hiddenHosts).toEqual(['x.com']);

    const secondToggle = toggleHostHidden('x.com');
    expect(secondToggle.hidden).toBe(false);
    expect(isHostHidden('x.com')).toBe(false);
  });
});

describe('clipper-service 辅助解析函数', () => {
  it('能正确拆解中国版飞书与海外版 Lark 多维表格链接', () => {
    const cn = parseFeishuBitableUrl(
      'https://my.feishu.cn/base/AppTokenABC123?table=tblXYZ789&view=vew001'
    );
    expect(cn).toEqual({
      appToken: 'AppTokenABC123',
      tableId: 'tblXYZ789',
      baseUrl: 'https://open.feishu.cn',
    });

    const intl = parseFeishuBitableUrl(
      'https://demo.larksuite.com/wiki/WikiToken999?table=tblIntl01'
    );
    expect(intl).toEqual({
      appToken: 'WikiToken999',
      tableId: 'tblIntl01',
      baseUrl: 'https://open.larksuite.com',
    });

    expect(parseFeishuBitableUrl('not-a-url')).toBeNull();
  });

  it('能规范化各类异常提示文本', () => {
    expect(formatErrorMessage(new FeishuApiError('FEISHU_AUTH_FAILED', '凭证错误'))).toBe(
      '凭证错误'
    );
    expect(formatErrorMessage(new Error('自定义失败'))).toBe('自定义失败');
    expect(formatErrorMessage(null)).toContain('操作失败');
  });
});

describe('viewport 移动端抽屉安全高度与防顶部裁切计算', () => {
  it('常规手机竖屏下顶部预留充足留白且抽屉高度严格不越界', () => {
    const m = computeViewportMetrics({ top: 0, left: 0, width: 390, height: 780 });
    expect(m.isCompactHeight).toBe(false);
    expect(m.backdropPaddingTop).toBeGreaterThanOrEqual(72);
    expect(m.backdropPaddingTop + m.sheetMaxHeight).toBeLessThanOrEqual(m.height);
    expect(m.toastTop).toBe(20);
  });

  it('Android Edge 展开地址栏和底部栏导致可视区变矮时仍严格保留顶部留白', () => {
    const m = computeViewportMetrics({ top: 0, left: 0, width: 390, height: 600 });
    expect(m.backdropPaddingTop).toBeGreaterThanOrEqual(72);
    expect(m.backdropPaddingTop + m.sheetMaxHeight).toBeLessThanOrEqual(600);
  });

  it('软键盘弹出且存在 visualViewport.offsetTop 时自动进入紧凑模式并防止顶栏被顶出屏幕', () => {
    const m = computeViewportMetrics({ top: 44, left: 0, width: 390, height: 340 });
    expect(m.isCompactHeight).toBe(true);
    expect(m.backdropPaddingTop).toBeGreaterThanOrEqual(16);
    expect(m.backdropPaddingTop + m.sheetMaxHeight).toBeLessThanOrEqual(340);
    expect(m.toastTop).toBe(56);
  });
});
