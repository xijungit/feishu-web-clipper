// Tampermonkey / 油猴标准全局 API 类型声明
export interface GmXhrResponse {
  status: number;
  statusText: string;
  responseText: string;
  responseHeaders: string;
  finalUrl?: string;
}

export interface GmXhrDetails {
  method: string;
  url: string;
  headers?: Record<string, string>;
  data?: string;
  timeout?: number;
  onload?: (response: GmXhrResponse) => void;
  onerror?: (error: unknown) => void;
  ontimeout?: () => void;
  onabort?: () => void;
}

export interface GmXhrControl {
  abort?: () => void;
}

declare global {
  function GM_xmlhttpRequest(details: GmXhrDetails): GmXhrControl | void;
  function GM_getValue<T = unknown>(key: string, defaultValue?: T): T;
  function GM_setValue(key: string, value: unknown): void;
  function GM_deleteValue(key: string): void;
  function GM_registerMenuCommand(
    caption: string,
    onClick: () => void,
    accessKey?: string
  ): number | string | void;
  function GM_openInTab(
    url: string,
    options?: { active?: boolean; insert?: boolean; setParent?: boolean }
  ): void;
}

export {};
