// 移动端可视视口与底部抽屉安全高度计算模块（解决 Android Edge 地址栏与软键盘导致的顶部裁切问题）

export interface ViewportRect {
  /** 当前可视视口相对布局视口顶部的偏移量（px） */
  top: number;
  /** 当前可视视口相对布局视口左侧的偏移量（px） */
  left: number;
  /** 当前真实可视宽度（px） */
  width: number;
  /** 当前真实可视高度（px） */
  height: number;
}

export interface ViewportMetrics extends ViewportRect {
  /** 遮罩层顶部安全留白（px），确保抽屉头部始终完整暴露且不与系统栏/地址栏冲突 */
  backdropPaddingTop: number;
  /** 底部抽屉最大可用高度（px），严格满足 backdropPaddingTop + sheetMaxHeight <= height */
  sheetMaxHeight: number;
  /** 顶部 Toast 距离布局视口顶部的定位偏移（px） */
  toastTop: number;
  /** 是否处于矮视口状态（如软键盘弹出或横屏） */
  isCompactHeight: boolean;
}

/**
 * 根据当前可视视口尺寸计算抽屉与提示条的安全几何参数
 */
export function computeViewportMetrics(rect: ViewportRect): ViewportMetrics {
  const safeTop = Number.isFinite(rect.top) ? Math.max(0, Math.round(rect.top)) : 0;
  const safeLeft = Number.isFinite(rect.left) ? Math.max(0, Math.round(rect.left)) : 0;
  const safeWidth =
    Number.isFinite(rect.width) && rect.width > 0 ? Math.max(260, Math.round(rect.width)) : 390;
  const safeHeight =
    Number.isFinite(rect.height) && rect.height > 0 ? Math.max(240, Math.round(rect.height)) : 700;

  const isCompactHeight = safeHeight < 520;

  // 常规竖屏顶部预留约 14%（至少 72px，上限 140px）缓冲，使抽屉舒适落在下半屏、顶栏绝不被截断；
  // 软键盘弹出或横屏矮视口时压缩留白但仍保留至少 16px，确保返回/关闭按钮可见。
  const backdropPaddingTop = isCompactHeight
    ? Math.min(28, Math.max(16, Math.round(safeHeight * 0.06)))
    : Math.min(140, Math.max(72, Math.round(safeHeight * 0.14)));

  const availableHeight = Math.max(180, safeHeight - backdropPaddingTop);
  const sheetMaxHeight = isCompactHeight
    ? availableHeight
    : Math.min(680, availableHeight);

  const toastTop = safeTop + (isCompactHeight ? 12 : 20);

  return {
    top: safeTop,
    left: safeLeft,
    width: safeWidth,
    height: safeHeight,
    backdropPaddingTop,
    sheetMaxHeight,
    toastTop,
    isCompactHeight,
  };
}

/**
 * 读取浏览器当前的真实可视视口（优先 window.visualViewport，回退 window.innerWidth/innerHeight）
 */
export function readCurrentViewportRect(win: Window = window): ViewportRect {
  const vv = win.visualViewport;
  if (vv && Number.isFinite(vv.width) && vv.width > 0 && Number.isFinite(vv.height) && vv.height > 0) {
    return {
      top: vv.offsetTop || 0,
      left: vv.offsetLeft || 0,
      width: vv.width,
      height: vv.height,
    };
  }

  return {
    top: 0,
    left: 0,
    width: win.innerWidth || document.documentElement?.clientWidth || 390,
    height: win.innerHeight || document.documentElement?.clientHeight || 700,
  };
}

export function getCurrentViewportMetrics(win: Window = window): ViewportMetrics {
  return computeViewportMetrics(readCurrentViewportRect(win));
}
