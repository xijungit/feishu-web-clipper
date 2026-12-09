// 将 Tampermonkey 的 GM_xmlhttpRequest 封装为标准 fetch 接口，绕过页面 CORS 限制直连飞书与 X 接口
import type { GmXhrDetails, GmXhrResponse } from './gm-types.js';

type GmRequestFn = (details: GmXhrDetails) => { abort?: () => void } | void;

/**
 * 解析 HTTP 原始响应头文本为标准 Headers 对象
 */
export function parseRawHeaders(raw: string): Headers {
  const headers = new Headers();
  if (!raw) return headers;
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (!key) continue;
    try {
      headers.append(key, val);
    } catch {
      // 忽略个别非法响应头名称
    }
  }
  return headers;
}

/**
 * 将 RequestInit['headers'] 统一规范为普通对象，供 GM_xmlhttpRequest 使用
 */
function normalizeRequestHeaders(headersInit?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headersInit) return result;
  if (headersInit instanceof Headers) {
    headersInit.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }
  if (Array.isArray(headersInit)) {
    for (const [key, value] of headersInit) {
      result[key] = value;
    }
    return result;
  }
  for (const [key, value] of Object.entries(headersInit)) {
    if (typeof value === 'string') {
      result[key] = value;
    }
  }
  return result;
}

/**
 * 构造兼容标准 fetch 签名的响应对象
 */
function toFetchResponse(gmResp: GmXhrResponse): Response {
  const status = typeof gmResp.status === 'number' && gmResp.status >= 200 ? gmResp.status : 500;
  const textBody = typeof gmResp.responseText === 'string' ? gmResp.responseText : '';
  const headers = parseRawHeaders(gmResp.responseHeaders || '');

  // 部分状态码（如 204/304）在浏览器构造 Response 时不允许带 body
  const safeBody = status === 204 || status === 205 || status === 304 ? null : textBody;
  return new Response(safeBody, {
    status,
    statusText: gmResp.statusText || '',
    headers,
  });
}

/**
 * 创建基于 GM_xmlhttpRequest 的免 CORS fetch 实现（支持依赖注入便于单元测试）
 */
export function createGmFetch(requestFn?: GmRequestFn): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const executor =
      requestFn ??
      (typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : undefined);

    if (!executor) {
      return fetch(input, init);
    }

    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headers = normalizeRequestHeaders(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    const data = typeof init?.body === 'string' ? init.body : undefined;

    return new Promise<Response>((resolve, reject) => {
      if (init?.signal?.aborted) {
        reject(new DOMException('请求已取消', 'AbortError'));
        return;
      }

      const control = executor({
        method,
        url,
        headers,
        data,
        timeout: 25_000,
        onload: (resp) => {
          try {
            resolve(toFetchResponse(resp));
          } catch (err) {
            reject(err);
          }
        },
        onerror: (err) => {
          const detail = err instanceof Error ? err.message : '跨域请求失败，请检查油猴网络权限';
          reject(new TypeError(`网络请求失败: ${detail}`));
        },
        ontimeout: () => {
          reject(new DOMException('请求超时', 'TimeoutError'));
        },
        onabort: () => {
          reject(new DOMException('请求已取消', 'AbortError'));
        },
      });

      if (init?.signal && control && typeof control.abort === 'function') {
        init.signal.addEventListener(
          'abort',
          () => {
            control.abort?.();
          },
          { once: true }
        );
      }
    });
  };
}

/** 默认全局免 CORS fetch 实例 */
export const gmFetch: typeof fetch = createGmFetch();
