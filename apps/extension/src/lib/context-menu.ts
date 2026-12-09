// 右键二级分类菜单的 ID 约定、规格生成与点击动作解析（纯函数，便于单测）
import { DEFAULT_CATEGORY_OPTIONS } from '@clipper/shared';

export const MENU_ROOT_PAGE = 'feishu-clip-page-root';
export const MENU_ROOT_SELECTION = 'feishu-clip-selection-root';
export const MENU_OPEN_POPUP = 'feishu-clip-open-popup';
export const MENU_CLIP_PAGE_DEFAULT = 'feishu-clip-page-default';
export const MENU_CLIP_SELECTION_DEFAULT = 'feishu-clip-selection-default';
export const MENU_PAGE_CATEGORY_PREFIX = 'feishu-clip-page-cat:';
export const MENU_SELECTION_CATEGORY_PREFIX = 'feishu-clip-selection-cat:';

const MENU_PAGE_SEP_ACTIONS = 'feishu-clip-page-sep-actions';
const MENU_SELECTION_SEP_ACTIONS = 'feishu-clip-selection-sep-actions';

/** 右键子菜单最多展示的分类数量，防止菜单过长超出屏幕 */
export const MAX_CONTEXT_MENU_CATEGORIES = 25;

export type ContextMenuContext = 'page' | 'link' | 'selection';

export interface ContextMenuItemSpec {
  id: string;
  parentId?: string;
  title?: string;
  type?: 'normal' | 'separator';
  contexts: [ContextMenuContext, ...ContextMenuContext[]];
}

export type ParsedContextMenuAction =
  | { kind: 'open_popup' }
  | { kind: 'clip_page'; category?: string }
  | { kind: 'clip_selection'; category?: string }
  | { kind: 'unknown' };

/**
 * 归一化并去重分类列表（若为空则回退预置 5 个默认分类）
 */
export function normalizeMenuCategories(categories: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const source = categories.length > 0 ? categories : DEFAULT_CATEGORY_OPTIONS;

  for (const raw of source) {
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= MAX_CONTEXT_MENU_CATEGORIES) break;
  }

  return result.length > 0 ? result : [...DEFAULT_CATEGORY_OPTIONS];
}

/**
 * 生成右键二级菜单的完整声明列表（包含页面收藏子菜单与划词摘录子菜单）
 */
export function buildContextMenuSpecs(categories: readonly string[]): ContextMenuItemSpec[] {
  const normalized = normalizeMenuCategories(categories);
  const items: ContextMenuItemSpec[] = [];

  // 1) 页面/链接右键父菜单
  items.push({
    id: MENU_ROOT_PAGE,
    title: '🔖 收藏当前页面到飞书',
    contexts: ['page', 'link'],
  });

  for (const cat of normalized) {
    items.push({
      id: `${MENU_PAGE_CATEGORY_PREFIX}${encodeURIComponent(cat)}`,
      parentId: MENU_ROOT_PAGE,
      title: `📁 ${cat}`,
      contexts: ['page', 'link'],
    });
  }

  items.push({
    id: MENU_PAGE_SEP_ACTIONS,
    parentId: MENU_ROOT_PAGE,
    type: 'separator',
    contexts: ['page', 'link'],
  });

  items.push({
    id: MENU_OPEN_POPUP,
    parentId: MENU_ROOT_PAGE,
    title: '📝 打开弹窗编辑（改标题/标签/备注）',
    contexts: ['page', 'link'],
  });

  items.push({
    id: MENU_CLIP_PAGE_DEFAULT,
    parentId: MENU_ROOT_PAGE,
    title: '⚡ 直接收藏（默认分类）',
    contexts: ['page', 'link'],
  });

  // 2) 划词选中文本右键父菜单
  items.push({
    id: MENU_ROOT_SELECTION,
    title: '✂️ 收藏选中内容到飞书',
    contexts: ['selection'],
  });

  for (const cat of normalized) {
    items.push({
      id: `${MENU_SELECTION_CATEGORY_PREFIX}${encodeURIComponent(cat)}`,
      parentId: MENU_ROOT_SELECTION,
      title: `📁 ${cat}`,
      contexts: ['selection'],
    });
  }

  items.push({
    id: MENU_SELECTION_SEP_ACTIONS,
    parentId: MENU_ROOT_SELECTION,
    type: 'separator',
    contexts: ['selection'],
  });

  items.push({
    id: MENU_CLIP_SELECTION_DEFAULT,
    parentId: MENU_ROOT_SELECTION,
    title: '⚡ 直接摘录（默认分类）',
    contexts: ['selection'],
  });

  return items;
}

/**
 * 解析用户点击的右键菜单 ID 对应的业务动作与目标内容分类
 */
export function parseContextMenuAction(menuItemId: string | number): ParsedContextMenuAction {
  const id = String(menuItemId);

  if (id === MENU_OPEN_POPUP) {
    return { kind: 'open_popup' };
  }
  if (id === MENU_CLIP_PAGE_DEFAULT) {
    return { kind: 'clip_page' };
  }
  if (id === MENU_CLIP_SELECTION_DEFAULT) {
    return { kind: 'clip_selection' };
  }
  if (id.startsWith(MENU_PAGE_CATEGORY_PREFIX)) {
    const encoded = id.slice(MENU_PAGE_CATEGORY_PREFIX.length);
    try {
      const category = decodeURIComponent(encoded).trim();
      return { kind: 'clip_page', category: category || undefined };
    } catch {
      return { kind: 'clip_page' };
    }
  }
  if (id.startsWith(MENU_SELECTION_CATEGORY_PREFIX)) {
    const encoded = id.slice(MENU_SELECTION_CATEGORY_PREFIX.length);
    try {
      const category = decodeURIComponent(encoded).trim();
      return { kind: 'clip_selection', category: category || undefined };
    } catch {
      return { kind: 'clip_selection' };
    }
  }

  return { kind: 'unknown' };
}
