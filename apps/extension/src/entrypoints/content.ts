// Content Script：页面正文抓取响应、Shadow DOM 划词悬浮触发按钮与右上角醒目高亮 Toast
import { defaultExtractorRegistry } from '../extractors/registry.js';
import {
  extractSelectionClip,
  getActiveSelectionText,
  isSelectionInEditable,
} from '../extractors/selection.js';
import {
  sendRuntimeMessage,
  type ExtractPageMessage,
  type ShowToastMessage,
} from '../lib/messages.js';
import { DEFAULT_PREFERENCES, loadRawSettings } from '../lib/storage.js';

const HOST_ID = 'feishu-web-clipper-shadow-host';
const SELECTION_DEBOUNCE_MS = 150;

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_idle',

  main() {
    let enableFloatingButton = DEFAULT_PREFERENCES.enableFloatingButton;
    let hideFloatingOnTouch = DEFAULT_PREFERENCES.hideFloatingOnTouch;

    const syncPreferences = async () => {
      try {
        const raw = await loadRawSettings();
        const prefs = raw?.preferences;
        enableFloatingButton =
          prefs?.enableFloatingButton ?? DEFAULT_PREFERENCES.enableFloatingButton;
        hideFloatingOnTouch =
          prefs?.hideFloatingOnTouch ?? DEFAULT_PREFERENCES.hideFloatingOnTouch;
        if (!enableFloatingButton) {
          hideFloatingTrigger();
        }
      } catch {
        // 读取异常时沿用默认值
      }
    };
    void syncPreferences();

    browser.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.feishu_clipper_settings_v1) {
        void syncPreferences();
      }
    });

    // 懒创建 Shadow DOM 容器，确保样式 100% 与宿主网页隔离
    let shadowRoot: ShadowRoot | null = null;
    let floatingBtn: HTMLButtonElement | null = null;
    let toastWrap: HTMLDivElement | null = null;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    let toastHovered = false;
    let toastDurationMs = 3500;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSelectedText = '';

    function scheduleToastHide(delayMs: number): void {
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        if (!toastHovered && toastWrap) {
          toastWrap.style.display = 'none';
        }
      }, delayMs);
    }

    function ensureShadowUi(): ShadowRoot {
      if (shadowRoot) return shadowRoot;

      let host = document.getElementById(HOST_ID);
      if (!host) {
        host = document.createElement('div');
        host.id = HOST_ID;
        host.style.cssText =
          'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
        document.documentElement.appendChild(host);
      }

      shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
      shadowRoot.innerHTML = `
        <style>
          * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
          .fc-float-btn {
            position: fixed;
            display: none;
            align-items: center;
            gap: 5px;
            padding: 6px 11px;
            border: 1px solid rgba(51, 112, 255, 0.25);
            border-radius: 9999px;
            background: #ffffff;
            color: #1e293b;
            font-size: 12px;
            font-weight: 600;
            line-height: 1;
            box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
            cursor: pointer;
            pointer-events: auto;
            transition: transform 0.12s ease, background-color 0.12s ease;
            user-select: none;
          }
          .fc-float-btn:hover {
            background: #eff6ff;
            transform: translateY(-1px);
          }
          .fc-float-btn:disabled {
            opacity: 0.7;
            cursor: wait;
          }
          .fc-float-dot {
            width: 8px;
            height: 8px;
            border-radius: 9999px;
            background: linear-gradient(135deg, #3370ff, #14b8d4);
            flex-shrink: 0;
          }
          .fc-toast-wrap {
            position: fixed;
            top: 20px;
            right: 20px;
            display: none;
            align-items: flex-start;
            gap: 11px;
            width: min(380px, calc(100vw - 32px));
            padding: 13px 15px;
            border-radius: 14px;
            color: #ffffff;
            box-shadow: 0 16px 40px rgba(15, 23, 42, 0.34), 0 0 0 1px rgba(255, 255, 255, 0.08);
            pointer-events: auto;
            animation: fc-slide-in 0.2s cubic-bezier(0.16, 1, 0.3, 1);
          }
          .fc-toast-success { background: #0f172a; border-left: 4px solid #22c55e; }
          .fc-toast-error { background: #7f1d1d; border-left: 4px solid #f87171; }
          .fc-toast-info { background: #1e3a8a; border-left: 4px solid #60a5fa; }
          .fc-toast-icon {
            width: 24px;
            height: 24px;
            border-radius: 9999px;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 13px;
            font-weight: 700;
            flex-shrink: 0;
            margin-top: 1px;
          }
          .fc-toast-success .fc-toast-icon { background: rgba(34, 197, 94, 0.2); color: #4ade80; }
          .fc-toast-error .fc-toast-icon { background: rgba(248, 113, 113, 0.25); color: #fca5a5; }
          .fc-toast-info .fc-toast-icon { background: rgba(96, 165, 250, 0.25); color: #93c5fd; }
          .fc-toast-body { flex: 1; min-width: 0; }
          .fc-toast-head {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-wrap: wrap;
            font-size: 13.5px;
            font-weight: 700;
            line-height: 1.3;
          }
          .fc-toast-cat {
            padding: 2px 7px;
            border-radius: 9999px;
            background: rgba(59, 130, 246, 0.25);
            color: #93c5fd;
            font-size: 11px;
            font-weight: 600;
          }
          .fc-toast-detail {
            margin-top: 4px;
            font-size: 12px;
            color: #cbd5e1;
            line-height: 1.4;
            overflow: hidden;
            text-overflow: ellipsis;
            display: -webkit-box;
            -webkit-line-clamp: 2;
            -webkit-box-orient: vertical;
          }
          .fc-toast-actions {
            margin-top: 8px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
          }
          .fc-toast-link {
            display: inline-flex;
            align-items: center;
            gap: 3px;
            padding: 4px 10px;
            border-radius: 8px;
            background: #2563eb;
            color: #ffffff;
            text-decoration: none;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
          }
          .fc-toast-link:hover { background: #1d4ed8; }
          .fc-toast-close {
            background: transparent;
            border: none;
            color: #94a3b8;
            font-size: 16px;
            line-height: 1;
            padding: 2px 4px;
            cursor: pointer;
            flex-shrink: 0;
          }
          .fc-toast-close:hover { color: #ffffff; }
          @keyframes fc-slide-in {
            from { opacity: 0; transform: translateY(-10px) scale(0.97); }
            to { opacity: 1; transform: translateY(0) scale(1); }
          }
        </style>
        <button type="button" class="fc-float-btn" aria-label="静默收藏选中内容到飞书">
          <span class="fc-float-dot"></span>
          <span class="fc-float-label">收藏到飞书</span>
        </button>
        <div class="fc-toast-wrap" role="status" aria-live="polite"></div>
      `;

      floatingBtn = shadowRoot.querySelector<HTMLButtonElement>('.fc-float-btn');
      toastWrap = shadowRoot.querySelector<HTMLDivElement>('.fc-toast-wrap');

      toastWrap?.addEventListener('mouseenter', () => {
        toastHovered = true;
        if (toastTimer) clearTimeout(toastTimer);
      });
      toastWrap?.addEventListener('mouseleave', () => {
        toastHovered = false;
        scheduleToastHide(1500);
      });

      floatingBtn?.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      floatingBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void handleFloatingClick();
      });

      return shadowRoot;
    }

    function hideFloatingTrigger(): void {
      if (floatingBtn) {
        floatingBtn.style.display = 'none';
      }
    }

    function showToast(payload: ShowToastMessage['payload']): void {
      ensureShadowUi();
      if (!toastWrap) return;

      toastHovered = false;
      toastWrap.className = `fc-toast-wrap fc-toast-${payload.kind}`;
      toastWrap.innerHTML = '';

      const iconEl = document.createElement('div');
      iconEl.className = 'fc-toast-icon';
      iconEl.textContent = payload.kind === 'success' ? '✓' : payload.kind === 'error' ? '!' : 'i';
      toastWrap.appendChild(iconEl);

      const bodyEl = document.createElement('div');
      bodyEl.className = 'fc-toast-body';

      const headEl = document.createElement('div');
      headEl.className = 'fc-toast-head';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = payload.text;
      headEl.appendChild(titleSpan);

      if (payload.category) {
        const catBadge = document.createElement('span');
        catBadge.className = 'fc-toast-cat';
        catBadge.textContent = payload.category;
        headEl.appendChild(catBadge);
      }
      bodyEl.appendChild(headEl);

      if (payload.detail) {
        const detailEl = document.createElement('div');
        detailEl.className = 'fc-toast-detail';
        detailEl.textContent = payload.detail;
        bodyEl.appendChild(detailEl);
      }

      if (payload.linkUrl) {
        const actionsEl = document.createElement('div');
        actionsEl.className = 'fc-toast-actions';
        const link = document.createElement('a');
        link.className = 'fc-toast-link';
        link.href = payload.linkUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = `${payload.linkLabel || '打开飞书查看'} ↗`;
        actionsEl.appendChild(link);
        bodyEl.appendChild(actionsEl);
      }

      toastWrap.appendChild(bodyEl);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'fc-toast-close';
      closeBtn.setAttribute('aria-label', '关闭提示');
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', () => {
        if (toastWrap) toastWrap.style.display = 'none';
      });
      toastWrap.appendChild(closeBtn);

      toastWrap.style.display = 'flex';
      toastDurationMs = payload.kind === 'error' ? 4800 : 3500;
      scheduleToastHide(toastDurationMs);
    }

    async function handleFloatingClick(): Promise<void> {
      const selectionText = lastSelectedText || getActiveSelectionText(document);
      if (!selectionText || selectionText.length < 2) {
        hideFloatingTrigger();
        return;
      }

      const clip = extractSelectionClip({
        document,
        url: window.location.href,
        selectionText,
        preferSelection: true,
      });
      if (!clip) {
        hideFloatingTrigger();
        return;
      }

      if (floatingBtn) {
        floatingBtn.disabled = true;
        const labelEl = floatingBtn.querySelector('.fc-float-label');
        if (labelEl) labelEl.textContent = '保存中...';
      }

      try {
        await sendRuntimeMessage({
          type: 'SAVE_CLIP',
          payload: { ...clip, silent: true },
        });
      } finally {
        if (floatingBtn) {
          floatingBtn.disabled = false;
          const labelEl = floatingBtn.querySelector('.fc-float-label');
          if (labelEl) labelEl.textContent = '收藏到飞书';
        }
        hideFloatingTrigger();
        window.getSelection()?.removeAllRanges();
      }
    }

    function updateFloatingPosition(): void {
      if (!enableFloatingButton) {
        hideFloatingTrigger();
        return;
      }

      const isCoarsePointer =
        typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
      if (hideFloatingOnTouch && isCoarsePointer) {
        hideFloatingTrigger();
        return;
      }

      if (isSelectionInEditable(document)) {
        hideFloatingTrigger();
        return;
      }

      const text = getActiveSelectionText(document);
      if (text.length < 2) {
        lastSelectedText = '';
        hideFloatingTrigger();
        return;
      }

      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) {
        hideFloatingTrigger();
        return;
      }

      const rect = selection.getRangeAt(0).getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        hideFloatingTrigger();
        return;
      }

      lastSelectedText = text;
      ensureShadowUi();
      if (!floatingBtn) return;

      const btnWidth = 108;
      const btnHeight = 30;
      const preferredLeft = Math.min(
        window.innerWidth - btnWidth - 12,
        Math.max(12, rect.right - btnWidth / 2)
      );
      const preferredTop =
        rect.top > btnHeight + 16
          ? rect.top - btnHeight - 8
          : Math.min(window.innerHeight - btnHeight - 12, rect.bottom + 8);

      floatingBtn.style.left = `${Math.round(preferredLeft)}px`;
      floatingBtn.style.top = `${Math.round(preferredTop)}px`;
      floatingBtn.style.display = 'inline-flex';
    }

    const scheduleSelectionCheck = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(updateFloatingPosition, SELECTION_DEBOUNCE_MS);
    };

    document.addEventListener('mouseup', scheduleSelectionCheck, true);
    document.addEventListener('keyup', scheduleSelectionCheck, true);
    document.addEventListener(
      'mousedown',
      (e) => {
        const target = e.target as Node | null;
        const host = document.getElementById(HOST_ID);
        if (host && target && (target === host || host.contains(target))) return;
        hideFloatingTrigger();
      },
      true
    );
    window.addEventListener('scroll', hideFloatingTrigger, { passive: true });

    browser.runtime.onMessage.addListener(
      (message: ExtractPageMessage | ShowToastMessage, _sender, sendResponse) => {
        if (message.type === 'SHOW_TOAST') {
          showToast(message.payload);
          sendResponse({ ok: true, data: { shown: true } });
          return false;
        }

        if (message.type === 'EXTRACT_PAGE') {
          const selectionText = getActiveSelectionText(document);
          void defaultExtractorRegistry
            .extract({
              document,
              url: window.location.href,
              selectionText,
              preferSelection: Boolean(
                message.payload?.preferSelection && selectionText.length >= 2
              ),
            })
            .then((clip) => {
              sendResponse({ ok: true, data: clip });
            })
            .catch((err) => {
              console.error('[FeishuClipper] 页面抓取失败:', err);
              sendResponse({
                ok: false,
                error: {
                  code: 'INTERNAL_ERROR',
                  message: err instanceof Error ? err.message : '页面内容抓取失败',
                },
              });
            });
          return true;
        }

        return false;
      }
    );
  },
});
