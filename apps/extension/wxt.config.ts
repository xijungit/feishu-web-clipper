// WXT 浏览器插件构建配置（兼容 Chrome / Edge / Kiwi / Mises 与 Firefox / Firefox Android）
import { defineConfig } from 'wxt';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  outDir: '.output',
  vite: () => ({
    plugins: [preact(), tailwindcss()],
  }),
  zip: {
    name: 'feishu-web-clipper',
  },
  manifest: ({ browser }) => {
    const isFirefox = browser === 'firefox';

    return {
      name: 'Feishu Web Clipper - 飞书网页收藏',
      short_name: '飞书剪藏',
      description: '零服务器直连飞书多维表格：支持 X.com 深度抓取、通用文章正文提取与划词静默剪藏',
      default_locale: undefined,
      permissions: ['activeTab', 'scripting', 'contextMenus', 'storage', 'notifications'],
      host_permissions: [
        'https://open.feishu.cn/*',
        'https://api.fxtwitter.com/*',
        'https://api.vxtwitter.com/*',
        'https://cdn.syndication.twimg.com/*',
        'https://v.douyin.com/*',
        'https://www.douyin.com/*',
        'https://www.iesdouyin.com/*',
        'https://xhslink.com/*',
        'http://xhslink.com/*',
        'https://www.xiaohongshu.com/*',
      ],
      optional_host_permissions: ['https://*/*'],
      commands: {
        _execute_action: {
          suggested_key: {
            default: 'Alt+Shift+S',
            mac: 'Alt+Shift+S',
          },
          description: '打开飞书网页收藏预览卡片',
        },
      },
      icons: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        96: 'icon/96.png',
        128: 'icon/128.png',
      },
      // Firefox 及 Firefox Android 必须提供固定插件 ID 与数据收集声明，以便 AMO 私有签名
      ...(isFirefox
        ? {
            browser_specific_settings: {
              gecko: {
                id: 'feishu-web-clipper@local.dev',
                strict_min_version: '109.0',
                data_collection_permissions: {
                  required: ['none'],
                },
              },
              gecko_android: {
                strict_min_version: '120.0',
              },
            },
          }
        : {}),
    };
  },
});
