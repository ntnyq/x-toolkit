import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'X Toolkit',
  description:
    'Learn how to download media, search your local browsing history and archive profiles on X (Twitter).',
  cleanUrls: true,
  head: [
    [
      'link',
      {
        rel: 'icon',
        href: '/toolkit.svg',
      },
    ],
  ],
  sitemap: {
    hostname: 'https://x-toolkit-docs.ntnyq.dev',
  },

  // The policy is included by language. Historical design notes stay on GitHub.
  srcExclude: ['PRIVACY.md', 'hls-feasibility.md', 'profile-archive.md'],

  themeConfig: {
    logo: '/toolkit.svg',
    socialLinks: [
      {
        icon: 'github',
        link: 'https://github.com/ntnyq/x-toolkit',
      },
    ],
    search: {
      provider: 'local',
      options: {
        locales: {
          zh: {
            translations: {
              button: { buttonText: '搜索', buttonAriaLabel: '搜索文档' },
              modal: {
                displayDetails: '显示详细信息',
                resetButtonTitle: '清空搜索',
                backButtonTitle: '返回',
                noResultsText: '未找到相关内容',
                footer: {
                  selectText: '选择',
                  navigateText: '切换',
                  closeText: '关闭',
                },
              },
            },
          },
        },
      },
    },
  },

  locales: {
    root: {
      label: 'English',
      lang: 'en',
      themeConfig: {
        nav: [
          {
            text: 'Guide',
            link: '/guide/getting-started',
            activeMatch: '^/guide/',
          },
          {
            text: 'Development',
            link: '/development/local',
            activeMatch: '^/development/',
          },
          { text: 'Privacy', link: '/privacy-policy' },
        ],
        sidebar: [
          {
            text: 'User guide',
            items: [
              { text: 'Getting started', link: '/guide/getting-started' },
              { text: 'Downloads and history', link: '/guide/downloads' },
              { text: 'Profile archives', link: '/guide/archives' },
              { text: 'Themes', link: '/themes' },
              { text: 'Troubleshooting', link: '/guide/troubleshooting' },
              { text: 'Permissions', link: '/guide/permissions' },
              { text: 'Privacy policy', link: '/privacy-policy' },
            ],
          },
          {
            text: 'Development',
            items: [
              { text: 'Local development', link: '/development/local' },
              { text: 'Documentation', link: '/development/docs' },
              { text: 'Release notes', link: '/development/releases' },
            ],
          },
        ],
      },
    },
    zh: {
      label: '简体中文',
      lang: 'zh-CN',
      title: 'X 工具箱',
      description:
        '了解如何在 X（Twitter）上下载媒体、搜索本地浏览历史和归档用户主页。',
      themeConfig: {
        nav: [
          {
            text: '使用指南',
            link: '/zh/guide/getting-started',
            activeMatch: '^/zh/guide/',
          },
          {
            text: '开发指南',
            link: '/zh/development/local',
            activeMatch: '^/zh/development/',
          },
          { text: '隐私政策', link: '/zh/privacy-policy' },
        ],
        sidebar: [
          {
            text: '使用指南',
            items: [
              { text: '快速开始', link: '/zh/guide/getting-started' },
              { text: '下载与记录', link: '/zh/guide/downloads' },
              { text: '主页归档', link: '/zh/guide/archives' },
              { text: '外观主题', link: '/zh/themes' },
              { text: '常见问题', link: '/zh/guide/troubleshooting' },
              { text: '扩展权限', link: '/zh/guide/permissions' },
              { text: '隐私政策', link: '/zh/privacy-policy' },
            ],
          },
          {
            text: '开发指南',
            items: [
              { text: '本地开发', link: '/zh/development/local' },
              { text: '文档维护', link: '/zh/development/docs' },
              { text: '更新日志', link: '/zh/development/releases' },
            ],
          },
        ],
        outline: { label: '本页目录' },
        docFooter: { prev: '上一页', next: '下一页' },
        darkModeSwitchLabel: '外观',
        lightModeSwitchTitle: '切换到浅色模式',
        darkModeSwitchTitle: '切换到深色模式',
        sidebarMenuLabel: '目录',
        returnToTopLabel: '返回顶部',
        langMenuLabel: '切换语言',
        navMenuLabel: '主导航',
        mobileMenuLabel: '菜单',
        extraMenuLabel: '更多选项',
        skipToContentLabel: '跳至正文',
      },
    },
  },
})
