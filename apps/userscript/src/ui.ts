// 手机端油猴脚本全 Shadow DOM UI：边缘吸附半透明可拖动浮球、底部抽屉预览卡片、内置设置页与高亮 Toast
import {
  DEFAULT_CATEGORY_OPTIONS,
  DEFAULT_CLIP_TYPE_OPTIONS,
  type ClipInput,
  type ClipType,
  type ExtensionSettings,
} from '@clipper/shared';
import {
  extractCurrentPage,
  formatErrorMessage,
  getMetadataOptions,
  parseFeishuBitableUrl,
  refineWithAi,
  resolveShareTextViaGm,
  saveClipToFeishu,
  syncFeishuFields,
  testFeishuConnection,
} from './clipper-service.js';
import {
  SETTINGS_FILE_ACCEPT_COMPAT,
  SETTINGS_FILE_ACCEPT_PRIMARY,
  addCustomCategory,
  exportSettingsJson,
  importSettingsFromFile,
  importSettingsJson,
  isHostHidden,
  loadCustomCategories,
  loadLastSelectedCategory,
  loadLocalCategoriesSnapshot,
  loadRawSettings,
  loadSettings,
  loadUiPrefs,
  mergeUniqueStrings,
  removeCustomCategory,
  saveLastSelectedCategory,
  saveSettings,
  saveUiPrefs,
  toggleHostHidden,
  type UserscriptUiPrefs,
} from './gm-storage.js';
import { getCurrentViewportMetrics, type ViewportMetrics } from './viewport.js';

const HOST_ID = 'feishu-clipper-userscript-root';

const STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif;
  color: #0f172a;
  -webkit-tap-highlight-color: transparent;
}
* { box-sizing: border-box; }

/* 边缘吸附半透明可拖动小浮球 */
.fc-ball {
  position: fixed;
  width: 46px;
  height: 46px;
  border-radius: 999px;
  border: 1.5px solid rgba(255,255,255,0.65);
  background: linear-gradient(135deg, #2563eb 0%, #3b82f6 55%, #0ea5e9 100%);
  color: #ffffff;
  box-shadow: 0 6px 20px rgba(37, 99, 235, 0.36);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  transition: transform 0.25s cubic-bezier(.22,1,.36,1), opacity 0.25s ease, left 0.25s cubic-bezier(.22,1,.36,1);
  z-index: 10;
}
.fc-ball.is-dragging {
  transition: none !important;
  opacity: 0.96 !important;
  transform: scale(1.06) !important;
}
.fc-ball.is-idle.edge-right {
  opacity: 0.42;
  transform: translateX(18px);
}
.fc-ball.is-idle.edge-left {
  opacity: 0.42;
  transform: translateX(-18px);
}
.fc-ball.is-hidden {
  display: none !important;
}
.fc-ball svg {
  width: 22px;
  height: 22px;
  pointer-events: none;
}

/* 顶部高亮 Toast 提醒 */
.fc-toast-wrap {
  position: fixed;
  top: max(20px, calc(env(safe-area-inset-top) + 12px));
  left: 12px;
  right: 12px;
  display: flex;
  justify-content: center;
  pointer-events: none;
  z-index: 30;
}
.fc-toast {
  pointer-events: auto;
  width: 100%;
  max-width: 440px;
  border-radius: 14px;
  padding: 12px 14px;
  display: flex;
  align-items: center;
  gap: 10px;
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.24);
  backdrop-filter: blur(12px);
  animation: fc-slide-down 0.22s ease;
  font-size: 13px;
  line-height: 1.4;
}
.fc-toast.kind-success {
  background: rgba(22, 163, 74, 0.96);
  color: #fff;
}
.fc-toast.kind-error {
  background: rgba(220, 38, 38, 0.96);
  color: #fff;
}
.fc-toast.kind-info {
  background: rgba(15, 23, 42, 0.92);
  color: #fff;
}
.fc-toast-body { flex: 1; min-width: 0; }
.fc-toast-title { font-weight: 600; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.fc-toast-cat {
  font-size: 11px;
  font-weight: 500;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(255,255,255,0.22);
}
.fc-toast-detail {
  margin-top: 2px;
  font-size: 12px;
  opacity: 0.92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fc-toast-link {
  flex-shrink: 0;
  border: 1px solid rgba(255,255,255,0.42);
  background: rgba(255,255,255,0.16);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  padding: 6px 10px;
  border-radius: 9px;
  cursor: pointer;
}

/* 遮罩与底部抽屉（由 visualViewport 实时同步尺寸与顶部安全留白，防止顶部被裁切） */
.fc-backdrop {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100dvh;
  padding: max(72px, calc(env(safe-area-inset-top) + 28px)) 0 0;
  background: rgba(15, 23, 42, 0.48);
  backdrop-filter: blur(2px);
  pointer-events: auto;
  display: none;
  align-items: flex-end;
  justify-content: center;
  overflow: hidden;
  overscroll-behavior: contain;
  z-index: 20;
}
.fc-backdrop.is-open {
  display: flex;
}
.fc-sheet {
  width: 100%;
  max-width: 540px;
  max-height: 100%;
  min-height: 0;
  background: #ffffff;
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -10px 36px rgba(15, 23, 42, 0.24);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  animation: fc-slide-up 0.22s cubic-bezier(.22,1,.36,1);
  padding-bottom: env(safe-area-inset-bottom);
}
.fc-handle {
  width: 38px;
  height: 4px;
  border-radius: 999px;
  background: #cbd5e1;
  margin: 8px auto 2px;
  flex-shrink: 0;
}
.fc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px 10px;
  border-bottom: 1px solid #f1f5f9;
  gap: 8px;
  flex-shrink: 0;
}
.fc-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.fc-brand {
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}
.fc-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: #eff6ff;
  color: #1d4ed8;
  white-space: nowrap;
}
.fc-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.fc-icon-btn {
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #334155;
  border-radius: 9px;
  padding: 5px 9px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.fc-icon-btn:active { background: #e2e8f0; }

.fc-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 12px 16px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.fc-banner {
  border-radius: 12px;
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.45;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.fc-banner.success {
  background: #f0fdf4;
  border: 1px solid #86efac;
  color: #166534;
}
.fc-banner.warn {
  background: #fffbeb;
  border: 1px solid #fcd34d;
  color: #92400e;
}
.fc-banner.error {
  background: #fef2f2;
  border: 1px solid #fca5a5;
  color: #991b1b;
}

.fc-field-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: #475569;
  margin-bottom: 6px;
}
.fc-input, .fc-textarea, .fc-select {
  width: 100%;
  border: 1px solid #cbd5e1;
  border-radius: 11px;
  padding: 10px 12px;
  font-size: 14px;
  color: #0f172a;
  background: #ffffff;
  outline: none;
  font-family: inherit;
}
.fc-input:focus, .fc-textarea:focus, .fc-select:focus {
  border-color: #2563eb;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.14);
}
.fc-textarea {
  resize: vertical;
  min-height: 68px;
  line-height: 1.45;
}

.fc-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.fc-chip {
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #334155;
  border-radius: 999px;
  padding: 7px 13px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}
.fc-chip.is-active {
  border-color: #2563eb;
  background: #2563eb;
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(37, 99, 235, 0.28);
}
.fc-chip.is-add {
  border-style: dashed;
  border-color: #94a3b8;
  color: #475569;
  background: #ffffff;
}
.fc-chip.tag-chip {
  padding: 5px 10px;
  font-size: 12px;
}

.fc-inline-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 8px;
}
.fc-mini-btn {
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #1e293b;
  border-radius: 9px;
  padding: 7px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.fc-mini-btn.primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}
.fc-mini-btn.success {
  background: #16a34a;
  border-color: #16a34a;
  color: #fff;
}
.fc-mini-btn.ai {
  background: #f5f3ff;
  border-color: #c4b5fd;
  color: #6d28d9;
}

.fc-switch-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  color: #334155;
  cursor: pointer;
}
.fc-switch-label input {
  width: 15px;
  height: 15px;
  accent-color: #2563eb;
}

.fc-details {
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 10px 12px;
  background: #f8fafc;
}
.fc-details summary {
  font-size: 12px;
  font-weight: 600;
  color: #475569;
  cursor: pointer;
  user-select: none;
}
.fc-details-body {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fc-preview-box {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  padding: 8px 10px;
  font-size: 12px;
  color: #475569;
  max-height: 120px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.5;
}

.fc-footer {
  padding: 10px 16px 14px;
  border-top: 1px solid #f1f5f9;
  background: #ffffff;
  flex-shrink: 0;
}
.fc-submit-btn {
  width: 100%;
  border: none;
  border-radius: 13px;
  padding: 13px 16px;
  font-size: 15px;
  font-weight: 700;
  color: #ffffff;
  background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
  box-shadow: 0 6px 16px rgba(37, 99, 235, 0.28);
  cursor: pointer;
}
.fc-submit-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}
.fc-submit-btn.is-saved {
  background: linear-gradient(135deg, #16a34a 0%, #15803d 100%);
  box-shadow: 0 6px 16px rgba(22, 163, 74, 0.28);
}

.fc-card {
  border: 1px solid #e2e8f0;
  border-radius: 13px;
  padding: 12px;
  background: #f8fafc;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.fc-card-title {
  font-size: 13px;
  font-weight: 700;
  color: #0f172a;
}
.fc-hint {
  font-size: 11px;
  color: #64748b;
  line-height: 1.45;
}
.fc-btn-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.fc-upload-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: 11px;
  border: 1.5px dashed #3b82f6;
  background: linear-gradient(180deg, #eff6ff 0%, #dbeafe 100%);
  color: #1d4ed8;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  user-select: none;
  transition: background 0.15s ease, transform 0.1s ease;
}
.fc-upload-btn:active {
  transform: scale(0.99);
  background: #bfdbfe;
}
.fc-upload-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #334155;
  border-radius: 9px;
  padding: 7px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
}
.fc-upload-secondary:active {
  background: #f1f5f9;
}
.fc-file-input {
  position: fixed;
  left: -9999px;
  top: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

@keyframes fc-slide-up {
  from { transform: translateY(36px); opacity: 0.4; }
  to { transform: translateY(0); opacity: 1; }
}
@keyframes fc-slide-down {
  from { transform: translateY(-16px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}
`;

function openUrlInNewTab(url: string): void {
  if (typeof GM_openInTab === 'function') {
    GM_openInTab(url, { active: true });
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export class UserscriptApp {
  private host: HTMLDivElement;
  private shadow: ShadowRoot;
  private ballEl: HTMLButtonElement;
  private backdropEl: HTMLDivElement;
  private sheetEl: HTMLDivElement;
  private toastWrapEl: HTMLDivElement;

  private prefs: UserscriptUiPrefs;
  private idleTimer: number | null = null;
  private toastTimer: number | null = null;

  private view: 'clip' | 'settings' = 'clip';
  private isOpen = false;
  private isLoading = false;
  private isSaving = false;
  private isAiRunning = false;
  private showPasteShare = false;
  private pasteShareInput = '';
  private isResolvingShare = false;

  private draft: ClipInput | null = null;
  private categories: string[] = [...DEFAULT_CATEGORY_OPTIONS];
  private tags: string[] = [];
  private selectedCategory = '';
  private selectedClipType: ClipType = '长文';
  private selectedTags: string[] = [];
  private noteText = '';
  private titleText = '';
  private aiSummaryText = '';
  private showAddCategoryInput = false;
  private savedResult: { action: 'created' | 'updated'; linkUrl: string; category?: string } | null =
    null;
  private errorMessage = '';
  private settingsFeedback: { kind: 'success' | 'error' | 'warn'; text: string } | null = null;

  constructor() {
    this.prefs = loadUiPrefs();

    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();

    this.host = document.createElement('div');
    this.host.id = HOST_ID;
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = STYLES;
    this.shadow.appendChild(styleEl);

    this.toastWrapEl = document.createElement('div');
    this.toastWrapEl.className = 'fc-toast-wrap';
    this.shadow.appendChild(this.toastWrapEl);

    this.ballEl = this.createFloatingBall();
    this.shadow.appendChild(this.ballEl);

    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'fc-backdrop';
    this.backdropEl.addEventListener('click', (e) => {
      if (e.target === this.backdropEl) this.closeDrawer();
    });

    this.sheetEl = document.createElement('div');
    this.sheetEl.className = 'fc-sheet';
    this.backdropEl.appendChild(this.sheetEl);
    this.shadow.appendChild(this.backdropEl);

    (document.documentElement || document.body).appendChild(this.host);
    this.syncViewportLayout();
    this.scheduleBallIdle();

    const onViewportChange = () => this.syncViewportLayout();
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);
  }

  /**
   * 构造边缘吸附半透明可拖动浮球（支持触摸与鼠标拖拽）
   */
  private createFloatingBall(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fc-ball';
    btn.title = '收藏当前页面到飞书（可拖动位置）';
    btn.setAttribute('aria-label', '收藏到飞书');
    btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>`;

    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;
    let dragged = false;
    let activePointerId: number | null = null;

    btn.addEventListener('pointerdown', (e) => {
      activePointerId = e.pointerId;
      btn.setPointerCapture(e.pointerId);
      btn.classList.remove('is-idle');
      if (this.idleTimer) window.clearTimeout(this.idleTimer);

      const rect = btn.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      originLeft = rect.left;
      originTop = rect.top;
      dragged = false;
    });

    btn.addEventListener('pointermove', (e) => {
      if (activePointerId !== e.pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dragged && Math.hypot(dx, dy) > 6) {
        dragged = true;
        btn.classList.add('is-dragging');
      }
      if (!dragged) return;

      const maxLeft = Math.max(8, window.innerWidth - 54);
      const maxTop = Math.max(56, window.innerHeight - 68);
      const nextLeft = Math.min(maxLeft, Math.max(8, originLeft + dx));
      const nextTop = Math.min(maxTop, Math.max(56, originTop + dy));
      btn.style.left = `${nextLeft}px`;
      btn.style.top = `${nextTop}px`;
    });

    const finishDrag = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      activePointerId = null;
      btn.classList.remove('is-dragging');
      try {
        btn.releasePointerCapture(e.pointerId);
      } catch {
        // 忽略释放失败
      }

      if (dragged) {
        const rect = btn.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const edge: 'left' | 'right' = centerX < window.innerWidth / 2 ? 'left' : 'right';
        const ratio = Math.min(0.85, Math.max(0.1, rect.top / Math.max(1, window.innerHeight)));
        this.prefs = saveUiPrefs({ ballEdge: edge, ballTopRatio: ratio });
        this.applyBallPosition();
        this.scheduleBallIdle();
      } else {
        void this.openClipDrawer();
      }
    };

    btn.addEventListener('pointerup', finishDrag);
    btn.addEventListener('pointercancel', finishDrag);
    return btn;
  }

  /**
   * 同步抽屉遮罩、抽屉最大高度、顶部 Toast 与浮球到当前真实可视视口（防止 Android 地址栏/软键盘裁切顶部）
   */
  private syncViewportLayout(): void {
    const m = getCurrentViewportMetrics(window);
    this.backdropEl.style.top = `${m.top}px`;
    this.backdropEl.style.left = `${m.left}px`;
    this.backdropEl.style.width = `${m.width}px`;
    this.backdropEl.style.height = `${m.height}px`;
    this.backdropEl.style.paddingTop = `${m.backdropPaddingTop}px`;
    this.sheetEl.style.maxHeight = `${m.sheetMaxHeight}px`;

    this.toastWrapEl.style.top = `${m.toastTop}px`;
    this.toastWrapEl.style.left = `${m.left + 12}px`;
    this.toastWrapEl.style.right = 'auto';
    this.toastWrapEl.style.width = `${Math.max(236, m.width - 24)}px`;

    this.applyBallPosition(m);
  }

  private applyBallPosition(metrics?: ViewportMetrics): void {
    const m = metrics ?? getCurrentViewportMetrics(window);
    const hidden =
      !this.prefs.enableFloatingBall || isHostHidden(window.location.hostname, this.prefs);
    this.ballEl.classList.toggle('is-hidden', hidden);
    this.ballEl.classList.toggle('edge-left', this.prefs.ballEdge === 'left');
    this.ballEl.classList.toggle('edge-right', this.prefs.ballEdge === 'right');

    const minTop = m.top + 56;
    const maxTop = Math.max(minTop, m.top + m.height - 72);
    const topPx = Math.round(
      Math.min(maxTop, Math.max(minTop, m.top + m.height * this.prefs.ballTopRatio))
    );
    const leftPx =
      this.prefs.ballEdge === 'left'
        ? m.left + 8
        : Math.max(m.left + 8, m.left + m.width - 54);
    this.ballEl.style.top = `${topPx}px`;
    this.ballEl.style.left = `${leftPx}px`;
  }

  private scheduleBallIdle(): void {
    if (this.idleTimer) window.clearTimeout(this.idleTimer);
    this.ballEl.classList.remove('is-idle');
    this.idleTimer = window.setTimeout(() => {
      if (!this.isOpen) {
        this.ballEl.classList.add('is-idle');
      }
    }, 2400);
  }

  public showToast(params: {
    kind: 'success' | 'error' | 'info';
    text: string;
    detail?: string;
    category?: string;
    linkUrl?: string;
  }): void {
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastWrapEl.innerHTML = '';

    const box = document.createElement('div');
    box.className = `fc-toast kind-${params.kind}`;

    const body = document.createElement('div');
    body.className = 'fc-toast-body';

    const titleRow = document.createElement('div');
    titleRow.className = 'fc-toast-title';
    const icon = params.kind === 'success' ? '✅' : params.kind === 'error' ? '❌' : '🔖';
    const textSpan = document.createElement('span');
    textSpan.textContent = `${icon} ${params.text}`;
    titleRow.appendChild(textSpan);

    if (params.category) {
      const catSpan = document.createElement('span');
      catSpan.className = 'fc-toast-cat';
      catSpan.textContent = params.category;
      titleRow.appendChild(catSpan);
    }
    body.appendChild(titleRow);

    if (params.detail) {
      const detailEl = document.createElement('div');
      detailEl.className = 'fc-toast-detail';
      detailEl.textContent = params.detail;
      body.appendChild(detailEl);
    }
    box.appendChild(body);

    if (params.linkUrl) {
      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'fc-toast-link';
      linkBtn.textContent = '查看飞书 ↗';
      linkBtn.addEventListener('click', () => openUrlInNewTab(params.linkUrl!));
      box.appendChild(linkBtn);
    }

    this.toastWrapEl.appendChild(box);
    const ttl = params.kind === 'info' ? 2200 : 3800;
    this.toastTimer = window.setTimeout(() => {
      this.toastWrapEl.innerHTML = '';
    }, ttl);
  }

  public toggleCurrentHostVisibility(): void {
    const host = window.location.hostname;
    const { hidden, prefs } = toggleHostHidden(host);
    this.prefs = prefs;
    this.applyBallPosition();
    this.showToast({
      kind: 'info',
      text: hidden ? `已在 ${host} 隐藏悬浮球` : `已在 ${host} 恢复悬浮球`,
      detail: hidden ? '可随时从 Tampermonkey 菜单重新打开或恢复' : undefined,
    });
  }

  public async quickClipWithoutDrawer(): Promise<void> {
    const settings = loadSettings();
    if (!settings) {
      this.showToast({
        kind: 'error',
        text: '尚未配置飞书参数',
        detail: '正在为你打开设置面板',
      });
      this.openSettingsDrawer();
      return;
    }

    const lastCat = settings.preferences.rememberLastCategory ? loadLastSelectedCategory() : '';
    const category = lastCat || settings.preferences.defaultCategory || '';
    this.showToast({
      kind: 'info',
      text: category ? `正在极速收藏到「${category}」…` : '正在极速收藏当前页面…',
    });

    try {
      const clip = await extractCurrentPage(true);
      const res = await saveClipToFeishu(
        { ...clip, category: category || undefined },
        { silent: true }
      );
      this.showToast({
        kind: 'success',
        text: res.action === 'updated' ? '已更新飞书已有记录' : '已成功收录到飞书',
        detail: res.finalTitle,
        category: res.finalCategory,
        linkUrl: res.feishuRecordUrl,
      });
    } catch (err) {
      this.showToast({
        kind: 'error',
        text: '收藏失败',
        detail: formatErrorMessage(err),
      });
    }
  }

  public openSettingsDrawer(): void {
    this.view = 'settings';
    this.settingsFeedback = null;
    this.isOpen = true;
    this.syncViewportLayout();
    this.backdropEl.classList.add('is-open');
    this.render();
  }

  public async openClipDrawer(options: { pasteMode?: boolean } = {}): Promise<void> {
    this.view = 'clip';
    this.isOpen = true;
    this.showPasteShare = Boolean(options.pasteMode);
    this.isLoading = !this.showPasteShare;
    this.savedResult = null;
    this.errorMessage = '';
    this.showAddCategoryInput = false;
    this.noteText = '';
    this.aiSummaryText = '';
    this.categories = loadLocalCategoriesSnapshot();
    this.syncViewportLayout();
    this.backdropEl.classList.add('is-open');
    this.render();

    const settings = loadSettings();
    const remembered =
      !settings || settings.preferences.rememberLastCategory ? loadLastSelectedCategory() : '';
    this.selectedCategory = remembered || settings?.preferences.defaultCategory || '';
    this.selectedTags = settings?.preferences.defaultTags ? [...settings.preferences.defaultTags] : [];

    if (this.showPasteShare) {
      try {
        const meta = await getMetadataOptions(false);
        this.categories = meta.categories;
        this.tags = meta.tags;
      } catch {
        // 保留本地预置分类
      }
      this.render();
      return;
    }

    try {
      const [clip, meta] = await Promise.all([extractCurrentPage(true), getMetadataOptions(false)]);
      this.draft = clip;
      this.titleText = clip.title;
      this.selectedClipType = clip.clipType ?? '长文';
      this.categories = meta.categories;
      this.tags = meta.tags;
    } catch (err) {
      this.errorMessage = formatErrorMessage(err);
    } finally {
      this.isLoading = false;
      this.render();
    }
  }

  public async openPasteShareDrawer(): Promise<void> {
    this.pasteShareInput = '';
    await this.openClipDrawer({ pasteMode: true });
  }

  private async handleResolvePasteShare(): Promise<void> {
    const raw = this.pasteShareInput.trim();
    if (!raw || this.isResolvingShare) return;
    this.isResolvingShare = true;
    this.errorMessage = '';
    this.savedResult = null;
    this.render();

    try {
      const clip = await resolveShareTextViaGm(raw);
      this.draft = clip;
      this.titleText = clip.title;
      this.selectedClipType = clip.clipType ?? '长文';
      this.showToast({
        kind: 'info',
        text: `已识别为【${clip.platform || '网页'} · ${this.selectedClipType}】`,
      });
    } catch (err) {
      this.errorMessage = formatErrorMessage(err);
    } finally {
      this.isResolvingShare = false;
      this.render();
    }
  }

  public closeDrawer(): void {
    this.isOpen = false;
    this.backdropEl.classList.remove('is-open');
    this.scheduleBallIdle();
  }

  private async handleSave(overrideCategory?: string): Promise<void> {
    if (!this.draft || this.isSaving) return;
    const targetCategory = (overrideCategory ?? this.selectedCategory).trim();
    this.selectedCategory = targetCategory;
    this.isSaving = true;
    this.errorMessage = '';
    this.render();

    try {
      const payload: ClipInput = {
        ...this.draft,
        title: this.titleText.trim() || this.draft.title,
        clipType: this.selectedClipType,
        category: targetCategory || undefined,
        tags: this.selectedTags.length > 0 ? this.selectedTags : undefined,
        note: this.noteText.trim() || undefined,
        aiSummary: this.aiSummaryText.trim() || undefined,
      };
      const result = await saveClipToFeishu(payload, { silent: false });
      this.savedResult = {
        action: result.action,
        linkUrl: result.feishuRecordUrl,
        category: result.finalCategory,
      };
      this.showToast({
        kind: 'success',
        text: result.action === 'updated' ? '已更新飞书已有记录' : '已成功收录到飞书',
        detail: result.finalTitle,
        category: result.finalCategory,
        linkUrl: result.feishuRecordUrl,
      });
    } catch (err) {
      const msg = formatErrorMessage(err);
      this.errorMessage = msg;
      this.showToast({ kind: 'error', text: '飞书收录失败', detail: msg });
    } finally {
      this.isSaving = false;
      this.render();
    }
  }

  private async handleAiRefine(): Promise<void> {
    if (!this.draft || this.isAiRunning) return;
    const bodyText = (this.draft.content || this.draft.excerpt || this.titleText).trim();
    if (!bodyText) return;

    this.isAiRunning = true;
    this.errorMessage = '';
    this.render();
    try {
      const enriched = await refineWithAi(this.titleText, bodyText);
      if (enriched.refinedTitle) this.titleText = enriched.refinedTitle;
      if (enriched.suggestedCategory) {
        this.selectedCategory = enriched.suggestedCategory;
        this.categories = mergeUniqueStrings(this.categories, [enriched.suggestedCategory]);
      }
      if (enriched.aiSummary) this.aiSummaryText = enriched.aiSummary;
      if (enriched.suggestedTags?.length) {
        this.selectedTags = mergeUniqueStrings(this.selectedTags, enriched.suggestedTags);
      }
      this.showToast({ kind: 'info', text: 'AI 已提炼核心标题与推荐分类' });
    } catch (err) {
      this.errorMessage = formatErrorMessage(err);
    } finally {
      this.isAiRunning = false;
      this.render();
    }
  }

  private render(): void {
    this.sheetEl.innerHTML = '';
    const handle = document.createElement('div');
    handle.className = 'fc-handle';
    this.sheetEl.appendChild(handle);

    if (this.view === 'settings') {
      this.renderSettingsView();
    } else {
      this.renderClipView();
    }
  }

  private renderClipView(): void {
    const settings = loadSettings();

    // 头部栏
    const header = document.createElement('div');
    header.className = 'fc-header';
    const left = document.createElement('div');
    left.className = 'fc-header-left';
    const brand = document.createElement('span');
    brand.className = 'fc-brand';
    brand.textContent = '🔖 收藏到飞书';
    left.appendChild(brand);
    if (this.draft) {
      const badge = document.createElement('span');
      badge.className = 'fc-badge';
      badge.textContent = `${this.draft.platform || '网页'} · ${this.selectedClipType}`;
      left.appendChild(badge);
    }

    const actions = document.createElement('div');
    actions.className = 'fc-header-actions';

    const pasteToggleBtn = document.createElement('button');
    pasteToggleBtn.type = 'button';
    pasteToggleBtn.className = 'fc-icon-btn';
    pasteToggleBtn.textContent = this.showPasteShare ? '收起口令' : '📋 贴口令';
    pasteToggleBtn.addEventListener('click', () => {
      this.showPasteShare = !this.showPasteShare;
      this.render();
    });

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'fc-icon-btn';
    settingsBtn.textContent = '⚙ 设置';
    settingsBtn.addEventListener('click', () => this.openSettingsDrawer());

    const hideHostBtn = document.createElement('button');
    hideHostBtn.type = 'button';
    hideHostBtn.className = 'fc-icon-btn';
    const hiddenNow = isHostHidden(window.location.hostname, this.prefs);
    hideHostBtn.textContent = hiddenNow ? '👁 恢复浮球' : '🚫 本站隐藏';
    hideHostBtn.addEventListener('click', () => {
      this.toggleCurrentHostVisibility();
      this.render();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'fc-icon-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.closeDrawer());

    actions.append(pasteToggleBtn, settingsBtn, hideHostBtn, closeBtn);
    header.append(left, actions);
    this.sheetEl.appendChild(header);

    // 主体滚动区
    const body = document.createElement('div');
    body.className = 'fc-body';

    if (!settings) {
      const warn = document.createElement('div');
      warn.className = 'fc-banner warn';
      const txt = document.createElement('span');
      txt.textContent = '尚未配置飞书参数，可上传桌面端导出的 JSON 配置文件或手填。';
      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'fc-mini-btn primary';
      goBtn.textContent = '立即配置';
      goBtn.addEventListener('click', () => this.openSettingsDrawer());
      warn.append(txt, goBtn);
      body.appendChild(warn);
    }

    if (this.savedResult) {
      const ok = document.createElement('div');
      ok.className = 'fc-banner success';
      const leftTxt = document.createElement('span');
      const catLabel = this.savedResult.category ? ` · ${this.savedResult.category}` : '';
      leftTxt.textContent =
        this.savedResult.action === 'updated'
          ? `✅ 已更新飞书已有记录${catLabel}`
          : `✅ 已成功收录到飞书${catLabel}`;
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'fc-mini-btn success';
      openBtn.textContent = '查看飞书 ↗';
      openBtn.addEventListener('click', () => openUrlInNewTab(this.savedResult!.linkUrl));
      ok.append(leftTxt, openBtn);
      body.appendChild(ok);
    }

    if (this.errorMessage) {
      const errBanner = document.createElement('div');
      errBanner.className = 'fc-banner error';
      errBanner.textContent = `❌ ${this.errorMessage}`;
      body.appendChild(errBanner);
    }

    if (this.showPasteShare) {
      const pasteCard = document.createElement('div');
      pasteCard.className = 'fc-card';
      const pTitle = document.createElement('div');
      pTitle.className = 'fc-card-title';
      pTitle.textContent = '📋 粘贴抖音 / 小红书分享口令或视频链接';
      const pArea = document.createElement('textarea');
      pArea.className = 'fc-textarea';
      pArea.placeholder = '粘贴完整分享文案或短链（如 v.douyin.com / xhslink.com），自动还原规范视频地址源';
      pArea.value = this.pasteShareInput;
      pArea.addEventListener('input', () => {
        this.pasteShareInput = pArea.value;
      });
      const pBtns = document.createElement('div');
      pBtns.className = 'fc-btn-group';
      const pClipboardBtn = document.createElement('button');
      pClipboardBtn.type = 'button';
      pClipboardBtn.className = 'fc-mini-btn';
      pClipboardBtn.textContent = '读取剪贴板';
      pClipboardBtn.addEventListener('click', async () => {
        try {
          const text = await navigator.clipboard?.readText();
          if (text?.trim()) {
            this.pasteShareInput = text;
            pArea.value = text;
          }
        } catch {
          pArea.focus();
        }
      });
      const pParseBtn = document.createElement('button');
      pParseBtn.type = 'button';
      pParseBtn.className = 'fc-mini-btn primary';
      pParseBtn.disabled = this.isResolvingShare;
      pParseBtn.textContent = this.isResolvingShare ? '正在还原短链…' : '解析并填入卡片';
      pParseBtn.addEventListener('click', () => void this.handleResolvePasteShare());
      pBtns.append(pClipboardBtn, pParseBtn);
      pasteCard.append(pTitle, pArea, pBtns);
      body.appendChild(pasteCard);
    }

    if (this.isLoading) {
      const loading = document.createElement('div');
      loading.className = 'fc-hint';
      loading.style.padding = '24px 0';
      loading.style.textAlign = 'center';
      loading.textContent = '正在提取页面正文与简要核心标题…';
      body.appendChild(loading);
      this.sheetEl.appendChild(body);
      return;
    }

    if (!this.draft) {
      this.sheetEl.appendChild(body);
      return;
    }

    // 收藏类型切换胶囊（支持一键切换为「视频」源）
    const typeRow = document.createElement('div');
    typeRow.className = 'fc-chips';
    for (const t of DEFAULT_CLIP_TYPE_OPTIONS) {
      const tBtn = document.createElement('button');
      tBtn.type = 'button';
      tBtn.className = `fc-chip tag-chip${this.selectedClipType === t ? ' is-active' : ''}`;
      tBtn.textContent = t;
      tBtn.addEventListener('click', () => {
        this.selectedClipType = t;
        this.render();
      });
      typeRow.appendChild(tBtn);
    }
    body.appendChild(typeRow);

    // 1. 核心标题
    const titleWrap = document.createElement('div');
    const titleLabel = document.createElement('div');
    titleLabel.className = 'fc-field-label';
    const titleLeft = document.createElement('span');
    titleLeft.textContent = `核心标题（${this.titleText.trim().length} 字）`;
    titleLabel.appendChild(titleLeft);

    if (settings?.ai.enabled && settings.ai.baseUrl && settings.ai.apiKey) {
      const aiBtn = document.createElement('button');
      aiBtn.type = 'button';
      aiBtn.className = 'fc-mini-btn ai';
      aiBtn.disabled = this.isAiRunning;
      aiBtn.textContent = this.isAiRunning ? 'AI 提炼中…' : '✨ AI 提炼标题与分类';
      aiBtn.addEventListener('click', () => void this.handleAiRefine());
      titleLabel.appendChild(aiBtn);
    }

    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'fc-input';
    titleInput.value = this.titleText;
    titleInput.placeholder = '输入简要核心标题';
    titleInput.addEventListener('input', () => {
      this.titleText = titleInput.value;
      titleLeft.textContent = `核心标题（${this.titleText.trim().length} 字）`;
    });
    titleWrap.append(titleLabel, titleInput);
    body.appendChild(titleWrap);

    // 2. 内容分类大胶囊 + 点分类立即保存快捷开关
    const catWrap = document.createElement('div');
    const catLabel = document.createElement('div');
    catLabel.className = 'fc-field-label';
    const catTitle = document.createElement('span');
    catTitle.textContent = '内容分类（单选）';

    const quickLabel = document.createElement('label');
    quickLabel.className = 'fc-switch-label';
    const quickChk = document.createElement('input');
    quickChk.type = 'checkbox';
    quickChk.checked = this.prefs.quickSaveOnCategoryTap;
    quickChk.addEventListener('change', () => {
      this.prefs = saveUiPrefs({ quickSaveOnCategoryTap: quickChk.checked });
    });
    quickLabel.append(quickChk, document.createTextNode('⚡ 点分类即保存'));
    catLabel.append(catTitle, quickLabel);

    const catChips = document.createElement('div');
    catChips.className = 'fc-chips';
    for (const cat of this.categories) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `fc-chip${this.selectedCategory === cat ? ' is-active' : ''}`;
      chip.textContent = cat;
      chip.addEventListener('click', () => {
        if (this.prefs.quickSaveOnCategoryTap) {
          void this.handleSave(cat);
        } else {
          this.selectedCategory = this.selectedCategory === cat ? '' : cat;
          this.render();
        }
      });
      catChips.appendChild(chip);
    }

    const addCatBtn = document.createElement('button');
    addCatBtn.type = 'button';
    addCatBtn.className = 'fc-chip is-add';
    addCatBtn.textContent = '+ 新建分类';
    addCatBtn.addEventListener('click', () => {
      this.showAddCategoryInput = !this.showAddCategoryInput;
      this.render();
    });
    catChips.appendChild(addCatBtn);

    catWrap.append(catLabel, catChips);

    if (this.showAddCategoryInput) {
      const addRow = document.createElement('div');
      addRow.className = 'fc-inline-row';
      const newCatInput = document.createElement('input');
      newCatInput.type = 'text';
      newCatInput.className = 'fc-input';
      newCatInput.placeholder = '输入新分类名，例如：商业案例';
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'fc-mini-btn primary';
      confirmBtn.textContent = '添加并选中';
      const commitNewCategory = () => {
        const clean = newCatInput.value.trim();
        if (!clean) return;
        addCustomCategory(clean);
        this.categories = mergeUniqueStrings(this.categories, [clean]);
        this.selectedCategory = clean;
        this.showAddCategoryInput = false;
        this.render();
      };
      confirmBtn.addEventListener('click', commitNewCategory);
      newCatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commitNewCategory();
      });
      addRow.append(newCatInput, confirmBtn);
      catWrap.appendChild(addRow);
    }
    body.appendChild(catWrap);

    // 3. 折叠区：标签、个人备注与正文预览
    const details = document.createElement('details');
    details.className = 'fc-details';
    const summary = document.createElement('summary');
    const contentLen = (this.draft?.content || this.draft?.excerpt || '').length;
    const mediaCount = this.draft?.mediaUrls?.length || 0;
    summary.textContent = `展开标签、备注与正文预览（正文 ${contentLen} 字 · 媒体 ${mediaCount} 项）`;
    details.appendChild(summary);

    const detailsBody = document.createElement('div');
    detailsBody.className = 'fc-details-body';

    // 标签区
    const allTags = mergeUniqueStrings(this.tags, this.selectedTags);
    if (allTags.length > 0) {
      const tagChips = document.createElement('div');
      tagChips.className = 'fc-chips';
      for (const tag of allTags) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `fc-chip tag-chip${this.selectedTags.includes(tag) ? ' is-active' : ''}`;
        btn.textContent = `#${tag}`;
        btn.addEventListener('click', () => {
          if (this.selectedTags.includes(tag)) {
            this.selectedTags = this.selectedTags.filter((t) => t !== tag);
          } else {
            this.selectedTags = [...this.selectedTags, tag];
          }
          this.render();
        });
        tagChips.appendChild(btn);
      }
      detailsBody.appendChild(tagChips);
    }

    // 个人备注
    const noteInput = document.createElement('textarea');
    noteInput.className = 'fc-textarea';
    noteInput.placeholder = '个人备注（可选）';
    noteInput.value = this.noteText;
    noteInput.addEventListener('input', () => {
      this.noteText = noteInput.value;
    });
    detailsBody.appendChild(noteInput);

    // 正文预览
    const previewBox = document.createElement('div');
    previewBox.className = 'fc-preview-box';
    const previewText = (this.draft?.excerpt || this.draft?.content || '（未提取到正文，将仅保存标题与链接）').slice(
      0,
      1200
    );
    previewBox.textContent = previewText;
    detailsBody.appendChild(previewBox);

    details.appendChild(detailsBody);
    body.appendChild(details);
    this.sheetEl.appendChild(body);

    // 底部全宽主按钮
    const footer = document.createElement('div');
    footer.className = 'fc-footer';
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = `fc-submit-btn${this.savedResult ? ' is-saved' : ''}`;
    submitBtn.disabled = this.isSaving || !settings;
    if (this.isSaving) {
      submitBtn.textContent = '正在写入飞书多维表格…';
    } else if (this.savedResult) {
      submitBtn.textContent = '✅ 已收录到飞书（点击可再次更新）';
    } else {
      submitBtn.textContent = this.selectedCategory
        ? `保存到飞书 · ${this.selectedCategory}`
        : '保存到飞书';
    }
    submitBtn.addEventListener('click', () => void this.handleSave());
    footer.appendChild(submitBtn);
    this.sheetEl.appendChild(footer);
  }

  private async handleSettingsFileChange(
    fileInput: HTMLInputElement,
    labelEl: HTMLElement,
    defaultLabel: string
  ): Promise<void> {
    const selected = fileInput.files?.[0];
    if (!selected) return;
    labelEl.textContent = '正在读取并校验配置文件…';
    try {
      await importSettingsFromFile(selected);
      const fileName = selected.name || 'feishu-clipper-settings.json';
      this.settingsFeedback = {
        kind: 'success',
        text: `✅ 已从「${fileName}」成功导入全部配置！可点击下方「测试连接」验证。`,
      };
      this.showToast({ kind: 'success', text: '配置文件导入成功', detail: fileName });
    } catch (err) {
      const msg = formatErrorMessage(err);
      this.settingsFeedback = { kind: 'error', text: msg };
      this.showToast({ kind: 'error', text: '配置文件导入失败', detail: msg });
    } finally {
      labelEl.textContent = defaultLabel;
      fileInput.value = '';
      this.render();
    }
  }

  private renderSettingsView(): void {
    const raw = loadRawSettings();
    const feishu = raw?.feishu ?? {
      appId: '',
      appSecret: '',
      appToken: '',
      tableId: '',
      baseUrl: 'https://open.feishu.cn',
    };
    const ai = raw?.ai ?? {
      enabled: false,
      baseUrl: '',
      apiKey: '',
      model: 'deepseek-chat',
      autoRefineTitle: false,
    };
    const currentPrefs = raw?.preferences ?? {
      defaultTags: ['待阅读'],
      defaultCategory: '',
      rememberLastCategory: true,
      enableFloatingButton: true,
      hideFloatingOnTouch: true,
      enableXApiFallback: true,
      enableDesktopNotification: true,
    };

    // 头部栏
    const header = document.createElement('div');
    header.className = 'fc-header';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'fc-icon-btn';
    backBtn.textContent = '← 返回收藏';
    backBtn.addEventListener('click', () => void this.openClipDrawer());

    const title = document.createElement('span');
    title.className = 'fc-brand';
    title.textContent = '⚙ 飞书收藏设置';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'fc-icon-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.closeDrawer());

    header.append(backBtn, title, closeBtn);
    this.sheetEl.appendChild(header);

    const body = document.createElement('div');
    body.className = 'fc-body';

    if (this.settingsFeedback) {
      const fb = document.createElement('div');
      fb.className = `fc-banner ${this.settingsFeedback.kind}`;
      fb.textContent = this.settingsFeedback.text;
      body.appendChild(fb);
    }

    // 卡片 1：一键导入桌面端配置 JSON（纯非媒体文件管理器上传 + 兼容模式 + 剪贴板/文本粘贴）
    const jsonCard = document.createElement('div');
    jsonCard.className = 'fc-card';
    const jsonTitle = document.createElement('div');
    jsonTitle.className = 'fc-card-title';
    jsonTitle.textContent = '📂 上传或粘贴桌面端配置 JSON（最省事）';
    const jsonHint = document.createElement('div');
    jsonHint.className = 'fc-hint';
    jsonHint.textContent =
      '点击下方按钮直达系统文件管理器，在「下载 / 文档 / 微信 / 飞书」目录中选择 feishu-clipper-settings.json 上传；若列表里文件呈灰色不可选，可改点「兼容模式选文件」。';

    // 主入口：纯非媒体文档 MIME/扩展名，避免 Android Edge 误唤起相机与图库弹窗
    const uploadLabel = document.createElement('label');
    uploadLabel.className = 'fc-upload-btn';
    const primaryLabelText = '📂 选择 JSON 配置文件上传';
    const uploadText = document.createElement('span');
    uploadText.textContent = primaryLabelText;
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.className = 'fc-file-input';
    fileInput.accept = SETTINGS_FILE_ACCEPT_PRIMARY;
    fileInput.addEventListener('change', () => {
      void this.handleSettingsFileChange(fileInput, uploadText, primaryLabelText);
    });
    uploadLabel.append(uploadText, fileInput);

    // 辅助操作行：兼容模式文件选择器（覆盖微信/飞书将 .json 标为 application/octet-stream 的机型）+ 剪贴板一键导入
    const uploadAuxRow = document.createElement('div');
    uploadAuxRow.className = 'fc-btn-group';

    const compatLabel = document.createElement('label');
    compatLabel.className = 'fc-upload-secondary';
    const compatLabelText = '🗂 兼容模式选文件（文件变灰点我）';
    const compatText = document.createElement('span');
    compatText.textContent = compatLabelText;
    const compatInput = document.createElement('input');
    compatInput.type = 'file';
    compatInput.className = 'fc-file-input';
    compatInput.accept = SETTINGS_FILE_ACCEPT_COMPAT;
    compatInput.addEventListener('change', () => {
      void this.handleSettingsFileChange(compatInput, compatText, compatLabelText);
    });
    compatLabel.append(compatText, compatInput);

    const pasteImportBtn = document.createElement('button');
    pasteImportBtn.type = 'button';
    pasteImportBtn.className = 'fc-mini-btn';
    pasteImportBtn.textContent = '📋 粘贴剪贴板直接导入';

    uploadAuxRow.append(compatLabel, pasteImportBtn);

    const jsonArea = document.createElement('textarea');
    jsonArea.className = 'fc-textarea';
    jsonArea.placeholder = '备用：也可直接粘贴 { "feishu": { ... } } 配置 JSON 文本';

    pasteImportBtn.addEventListener('click', async () => {
      if (!navigator.clipboard?.readText) {
        jsonArea.focus();
        this.settingsFeedback = {
          kind: 'warn',
          text: '当前页面不支持自动读取剪贴板，请长按下方输入框手动粘贴后点击「从文本导入 JSON」。',
        };
        this.render();
        return;
      }
      try {
        const clipText = await navigator.clipboard.readText();
        if (!clipText.trim()) {
          this.settingsFeedback = { kind: 'warn', text: '剪贴板内容为空，请先复制配置 JSON 文本。' };
          this.render();
          return;
        }
        importSettingsJson(clipText);
        this.settingsFeedback = {
          kind: 'success',
          text: '✅ 已从剪贴板成功导入全部配置！可点击下方「测试连接」验证。',
        };
        this.showToast({ kind: 'success', text: '剪贴板配置导入成功' });
      } catch (err) {
        const msg = formatErrorMessage(err);
        const isPermissionErr = /permission|denied|notallowed/i.test(msg);
        if (isPermissionErr) {
          jsonArea.focus();
          this.settingsFeedback = {
            kind: 'warn',
            text: '浏览器未授予剪贴板读取权限，请长按下方输入框粘贴后点「从文本导入 JSON」。',
          };
        } else {
          this.settingsFeedback = { kind: 'error', text: msg };
          this.showToast({ kind: 'error', text: '剪贴板导入失败', detail: msg });
        }
      }
      this.render();
    });
    const jsonBtns = document.createElement('div');
    jsonBtns.className = 'fc-btn-group';

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'fc-mini-btn primary';
    importBtn.textContent = '从文本导入 JSON';
    importBtn.addEventListener('click', () => {
      try {
        importSettingsJson(jsonArea.value);
        this.settingsFeedback = {
          kind: 'success',
          text: '✅ 已成功导入全部配置！可点击下方「测试连接」验证。',
        };
        this.showToast({ kind: 'success', text: '配置 JSON 导入成功' });
      } catch (err) {
        this.settingsFeedback = { kind: 'error', text: formatErrorMessage(err) };
      }
      this.render();
    });

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'fc-mini-btn';
    downloadBtn.textContent = '⬇ 下载 JSON 文件';
    downloadBtn.addEventListener('click', () => {
      const active = loadSettings();
      if (!active) {
        this.settingsFeedback = { kind: 'warn', text: '当前尚未保存完整飞书配置' };
        this.render();
        return;
      }
      const jsonText = exportSettingsJson(active);
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'feishu-clipper-settings.json';
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      this.showToast({ kind: 'info', text: '已触发下载 feishu-clipper-settings.json' });
    });

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'fc-mini-btn';
    exportBtn.textContent = '复制当前 JSON';
    exportBtn.addEventListener('click', async () => {
      const active = loadSettings();
      if (!active) {
        this.settingsFeedback = { kind: 'warn', text: '当前尚未保存完整飞书配置' };
        this.render();
        return;
      }
      const jsonText = exportSettingsJson(active);
      jsonArea.value = jsonText;
      jsonArea.select();
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(jsonText);
          this.showToast({ kind: 'info', text: '已复制当前配置 JSON 到剪贴板' });
          return;
        }
      } catch {
        // 忽略无剪贴板权限，回退为文本框选中
      }
      this.showToast({ kind: 'info', text: '已生成当前配置 JSON，长按文本框复制即可' });
    });

    jsonBtns.append(importBtn, downloadBtn, exportBtn);
    jsonCard.append(jsonTitle, jsonHint, uploadLabel, uploadAuxRow, jsonArea, jsonBtns);
    body.appendChild(jsonCard);

    // 卡片 2：手动飞书连接配置
    const feishuCard = document.createElement('div');
    feishuCard.className = 'fc-card';
    const feishuTitle = document.createElement('div');
    feishuTitle.className = 'fc-card-title';
    feishuTitle.textContent = '🔗 飞书多维表格直连参数';

    const urlInput = document.createElement('input');
    urlInput.className = 'fc-input';
    urlInput.placeholder = '粘贴飞书多维表格链接，自动识别 App Token 与 Table ID';

    const appIdInput = document.createElement('input');
    appIdInput.className = 'fc-input';
    appIdInput.placeholder = 'App ID（如 cli_xxx）';
    appIdInput.value = feishu.appId || '';

    const appSecretInput = document.createElement('input');
    appSecretInput.type = 'password';
    appSecretInput.className = 'fc-input';
    appSecretInput.placeholder = 'App Secret';
    appSecretInput.value = feishu.appSecret || '';

    const appTokenInput = document.createElement('input');
    appTokenInput.className = 'fc-input';
    appTokenInput.placeholder = 'App Token（/base/ 后的字符串）';
    appTokenInput.value = feishu.appToken || '';

    const tableIdInput = document.createElement('input');
    tableIdInput.className = 'fc-input';
    tableIdInput.placeholder = 'Table ID（table= 后的 tblxxx）';
    tableIdInput.value = feishu.tableId || '';

    const baseUrlSelect = document.createElement('select');
    baseUrlSelect.className = 'fc-select';
    baseUrlSelect.innerHTML = `
      <option value="https://open.feishu.cn">中国版飞书（open.feishu.cn）</option>
      <option value="https://open.larksuite.com">国际版 Lark（open.larksuite.com）</option>
    `;
    baseUrlSelect.value = feishu.baseUrl || 'https://open.feishu.cn';

    urlInput.addEventListener('input', () => {
      const parsed = parseFeishuBitableUrl(urlInput.value);
      if (!parsed) return;
      if (parsed.appToken) appTokenInput.value = parsed.appToken;
      if (parsed.tableId) tableIdInput.value = parsed.tableId;
      if (parsed.baseUrl) baseUrlSelect.value = parsed.baseUrl;
    });

    const getFeishuForm = () => ({
      appId: appIdInput.value.trim(),
      appSecret: appSecretInput.value.trim(),
      appToken: appTokenInput.value.trim(),
      tableId: tableIdInput.value.trim(),
      baseUrl: baseUrlSelect.value,
    });

    // AI 可选折叠区
    const aiDetails = document.createElement('details');
    aiDetails.className = 'fc-details';
    const aiSummary = document.createElement('summary');
    aiSummary.textContent = `✨ 可选 AI 标题提炼配置（${ai.enabled ? '已开启' : '未开启'}）`;
    aiDetails.appendChild(aiSummary);

    const aiBody = document.createElement('div');
    aiBody.className = 'fc-details-body';

    const aiEnableLabel = document.createElement('label');
    aiEnableLabel.className = 'fc-switch-label';
    const aiEnableChk = document.createElement('input');
    aiEnableChk.type = 'checkbox';
    aiEnableChk.checked = Boolean(ai.enabled);
    aiEnableLabel.append(aiEnableChk, document.createTextNode('启用 AI 提炼核心标题与分类'));

    const aiAutoLabel = document.createElement('label');
    aiAutoLabel.className = 'fc-switch-label';
    const aiAutoChk = document.createElement('input');
    aiAutoChk.type = 'checkbox';
    aiAutoChk.checked = Boolean(ai.autoRefineTitle);
    aiAutoLabel.append(aiAutoChk, document.createTextNode('保存前自动用 AI 优化标题'));

    const aiBaseInput = document.createElement('input');
    aiBaseInput.className = 'fc-input';
    aiBaseInput.placeholder = 'AI Base URL（如 https://api.deepseek.com/v1）';
    aiBaseInput.value = ai.baseUrl || '';

    const aiKeyInput = document.createElement('input');
    aiKeyInput.type = 'password';
    aiKeyInput.className = 'fc-input';
    aiKeyInput.placeholder = 'AI API Key';
    aiKeyInput.value = ai.apiKey || '';

    const aiModelInput = document.createElement('input');
    aiModelInput.className = 'fc-input';
    aiModelInput.placeholder = '模型名（如 deepseek-chat）';
    aiModelInput.value = ai.model || 'deepseek-chat';

    aiBody.append(aiEnableLabel, aiAutoLabel, aiBaseInput, aiKeyInput, aiModelInput);
    aiDetails.appendChild(aiBody);

    const feishuBtns = document.createElement('div');
    feishuBtns.className = 'fc-btn-group';

    const saveCfgBtn = document.createElement('button');
    saveCfgBtn.type = 'button';
    saveCfgBtn.className = 'fc-mini-btn primary';
    saveCfgBtn.textContent = '保存配置';
    saveCfgBtn.addEventListener('click', () => {
      try {
        const nextSettings: ExtensionSettings = {
          version: 1,
          feishu: getFeishuForm(),
          preferences: currentPrefs,
          ai: {
            enabled: aiEnableChk.checked,
            baseUrl: aiBaseInput.value.trim() || undefined,
            apiKey: aiKeyInput.value.trim() || undefined,
            model: aiModelInput.value.trim() || 'deepseek-chat',
            autoRefineTitle: aiAutoChk.checked,
          },
        };
        saveSettings(nextSettings);
        this.settingsFeedback = { kind: 'success', text: '✅ 飞书与 AI 配置已保存' };
      } catch (err) {
        this.settingsFeedback = { kind: 'error', text: formatErrorMessage(err) };
      }
      this.render();
    });

    const testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'fc-mini-btn';
    testBtn.textContent = '测试连接';
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      testBtn.textContent = '测试中…';
      try {
        const health = await testFeishuConnection(getFeishuForm());
        if (health.missingFields.length > 0) {
          this.settingsFeedback = {
            kind: 'warn',
            text: `连接成功，但缺少 ${health.missingFields.length} 个字段：${health.missingFields.join('、')}，请点「一键补齐缺失字段」。`,
          };
        } else {
          this.settingsFeedback = {
            kind: 'success',
            text: `✅ 连接正常！全部 15 个标准字段齐全（含「内容分类」）。`,
          };
        }
      } catch (err) {
        this.settingsFeedback = { kind: 'error', text: formatErrorMessage(err) };
      }
      this.render();
    });

    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'fc-mini-btn success';
    syncBtn.textContent = '⚡ 一键补齐缺失字段';
    syncBtn.addEventListener('click', async () => {
      syncBtn.disabled = true;
      syncBtn.textContent = '补齐中…';
      try {
        const report = await syncFeishuFields(getFeishuForm());
        const msgParts: string[] = [];
        if (report.created.length > 0) {
          msgParts.push(`已自动补建字段：${report.created.join('、')}`);
        }
        if (report.updatedOptions?.length > 0) {
          const opts = report.updatedOptions
            .map((u) => `${u.fieldName}(+${u.added.join('、')})`)
            .join('，');
          msgParts.push(`无损补齐单选选项：${opts}`);
        }
        this.settingsFeedback = {
          kind: 'success',
          text:
            msgParts.length > 0
              ? `✅ ${msgParts.join('；')}`
              : '✅ 表格已包含全部 15 个标准字段及「抖音 / 视频」选项，无需补建。',
        };
      } catch (err) {
        this.settingsFeedback = { kind: 'error', text: formatErrorMessage(err) };
      }
      this.render();
    });

    feishuBtns.append(saveCfgBtn, testBtn, syncBtn);
    feishuCard.append(
      feishuTitle,
      urlInput,
      appIdInput,
      appSecretInput,
      appTokenInput,
      tableIdInput,
      baseUrlSelect,
      aiDetails,
      feishuBtns
    );
    body.appendChild(feishuCard);

    // 卡片 3：浮球开关与站点黑名单、自定义分类管理
    const prefCard = document.createElement('div');
    prefCard.className = 'fc-card';
    const prefTitle = document.createElement('div');
    prefTitle.className = 'fc-card-title';
    prefTitle.textContent = '🎈 悬浮球与自定义分类管理';

    const ballToggle = document.createElement('label');
    ballToggle.className = 'fc-switch-label';
    const ballChk = document.createElement('input');
    ballChk.type = 'checkbox';
    ballChk.checked = this.prefs.enableFloatingBall;
    ballChk.addEventListener('change', () => {
      this.prefs = saveUiPrefs({ enableFloatingBall: ballChk.checked });
      this.applyBallPosition();
    });
    ballToggle.append(ballChk, document.createTextNode('在网页边缘显示半透明可拖动浮球'));

    const quickToggle = document.createElement('label');
    quickToggle.className = 'fc-switch-label';
    const quickTapChk = document.createElement('input');
    quickTapChk.type = 'checkbox';
    quickTapChk.checked = this.prefs.quickSaveOnCategoryTap;
    quickTapChk.addEventListener('change', () => {
      this.prefs = saveUiPrefs({ quickSaveOnCategoryTap: quickTapChk.checked });
    });
    quickToggle.append(quickTapChk, document.createTextNode('点选分类胶囊时直接保存（免再点底部按钮）'));

    prefCard.append(prefTitle, ballToggle, quickToggle);

    // 本地自定义分类列表
    const customList = loadCustomCategories();
    if (customList.length > 0) {
      const cHint = document.createElement('div');
      cHint.className = 'fc-hint';
      cHint.textContent = '本地自定义分类（点击可移除）：';
      const cChips = document.createElement('div');
      cChips.className = 'fc-chips';
      for (const item of customList) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'fc-chip tag-chip';
        chip.textContent = `${item} ✕`;
        chip.addEventListener('click', () => {
          removeCustomCategory(item);
          this.render();
        });
        cChips.appendChild(chip);
      }
      prefCard.append(cHint, cChips);
    }

    // 隐藏浮球域名黑名单
    if (this.prefs.hiddenHosts.length > 0) {
      const hHint = document.createElement('div');
      hHint.className = 'fc-hint';
      hHint.textContent = '已隐藏浮球的网站（点击可恢复显示）：';
      const hChips = document.createElement('div');
      hChips.className = 'fc-chips';
      for (const host of this.prefs.hiddenHosts) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'fc-chip tag-chip';
        chip.textContent = `${host} ✕`;
        chip.addEventListener('click', () => {
          this.prefs = saveUiPrefs({
            hiddenHosts: this.prefs.hiddenHosts.filter((h) => h !== host),
          });
          this.applyBallPosition();
          this.render();
        });
        hChips.appendChild(chip);
      }
      prefCard.append(hHint, hChips);
    }

    body.appendChild(prefCard);
    this.sheetEl.appendChild(body);
  }
}
