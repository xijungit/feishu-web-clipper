// 油猴脚本入口：挂载移动端贴边吸附浮球，并注册 Tampermonkey 扩展菜单命令
import { UserscriptApp } from './ui.js';

function bootstrap(): void {
  // 防止重复初始化（如 SPA 或二次注入场景）
  const win = window as unknown as { __FEISHU_CLIPPER_US_INIT__?: boolean };
  if (win.__FEISHU_CLIPPER_US_INIT__) return;
  if (!/^https?:$/i.test(window.location.protocol)) return;
  win.__FEISHU_CLIPPER_US_INIT__ = true;

  const app = new UserscriptApp();

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('🔖 收藏当前页面到飞书（选分类面板）', () => {
      void app.openClipDrawer();
    });
    GM_registerMenuCommand('📋 粘贴口令/链接收藏（抖音/小红书）', () => {
      void app.openPasteShareDrawer();
    });
    GM_registerMenuCommand('⚡ 极速收藏（用上次/默认分类）', () => {
      void app.quickClipWithoutDrawer();
    });
    GM_registerMenuCommand('⚙ 飞书收藏设置 / 导入 JSON', () => {
      app.openSettingsDrawer();
    });
    GM_registerMenuCommand('👁 在当前网站显示/隐藏悬浮球', () => {
      app.toggleCurrentHostVisibility();
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
