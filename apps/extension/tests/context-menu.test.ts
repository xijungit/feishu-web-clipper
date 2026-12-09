// 右键二级分类菜单规格构建与动作解析单元测试
import { DEFAULT_CATEGORY_OPTIONS } from '@clipper/shared';
import { describe, expect, it } from 'vitest';
import {
  MAX_CONTEXT_MENU_CATEGORIES,
  MENU_CLIP_PAGE_DEFAULT,
  MENU_CLIP_SELECTION_DEFAULT,
  MENU_OPEN_POPUP,
  MENU_PAGE_CATEGORY_PREFIX,
  MENU_ROOT_PAGE,
  MENU_ROOT_SELECTION,
  MENU_SELECTION_CATEGORY_PREFIX,
  buildContextMenuSpecs,
  normalizeMenuCategories,
  parseContextMenuAction,
} from '../src/lib/context-menu.js';

describe('context-menu 右键二级分类菜单', () => {
  it('空分类列表自动回退到 5 个预置默认分类', () => {
    expect(normalizeMenuCategories([])).toEqual([...DEFAULT_CATEGORY_OPTIONS]);
  });

  it('去重、剔除空白并按上限截断分类数量', () => {
    const many = Array.from({ length: 40 }, (_, idx) => `分类${idx + 1}`);
    const normalized = normalizeMenuCategories(['  ', 'AI技术类', 'AI技术类', ...many]);
    expect(normalized).toHaveLength(MAX_CONTEXT_MENU_CATEGORIES);
    expect(normalized[0]).toBe('AI技术类');
  });

  it('生成页面与划词两套完整的二级菜单结构', () => {
    const specs = buildContextMenuSpecs(['AI技术类', '生图提示词类', '自定义/测试:分类']);

    const pageRoot = specs.find((item) => item.id === MENU_ROOT_PAGE);
    const selRoot = specs.find((item) => item.id === MENU_ROOT_SELECTION);
    expect(pageRoot?.parentId).toBeUndefined();
    expect(selRoot?.parentId).toBeUndefined();

    const pageCatItems = specs.filter((item) => item.id.startsWith(MENU_PAGE_CATEGORY_PREFIX));
    const selCatItems = specs.filter((item) => item.id.startsWith(MENU_SELECTION_CATEGORY_PREFIX));
    expect(pageCatItems.map((i) => i.title)).toEqual([
      '📁 AI技术类',
      '📁 生图提示词类',
      '📁 自定义/测试:分类',
    ]);
    expect(selCatItems).toHaveLength(3);

    // 确认弹窗编辑入口与默认收藏入口均挂载在页面父菜单下
    const openPopupItem = specs.find((item) => item.id === MENU_OPEN_POPUP);
    expect(openPopupItem?.parentId).toBe(MENU_ROOT_PAGE);
    const defaultPageItem = specs.find((item) => item.id === MENU_CLIP_PAGE_DEFAULT);
    expect(defaultPageItem?.parentId).toBe(MENU_ROOT_PAGE);
    const defaultSelItem = specs.find((item) => item.id === MENU_CLIP_SELECTION_DEFAULT);
    expect(defaultSelItem?.parentId).toBe(MENU_ROOT_SELECTION);
  });

  it('准确解析各类菜单项点击动作，含特殊字符分类无损编解码', () => {
    expect(parseContextMenuAction(MENU_OPEN_POPUP)).toEqual({ kind: 'open_popup' });
    expect(parseContextMenuAction(MENU_CLIP_PAGE_DEFAULT)).toEqual({ kind: 'clip_page' });
    expect(parseContextMenuAction(MENU_CLIP_SELECTION_DEFAULT)).toEqual({
      kind: 'clip_selection',
    });

    const specialCat = 'AI/Prompt:测试 100%';
    expect(
      parseContextMenuAction(`${MENU_PAGE_CATEGORY_PREFIX}${encodeURIComponent(specialCat)}`)
    ).toEqual({
      kind: 'clip_page',
      category: specialCat,
    });
    expect(
      parseContextMenuAction(`${MENU_SELECTION_CATEGORY_PREFIX}${encodeURIComponent(specialCat)}`)
    ).toEqual({
      kind: 'clip_selection',
      category: specialCat,
    });

    expect(parseContextMenuAction('other-menu-id')).toEqual({ kind: 'unknown' });
  });
});
