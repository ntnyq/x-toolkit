import tailwindcss from '@tailwindcss/vite'

const SITE_URL = 'https://x-toolkit.ntnyq.dev'
const SHARE_IMAGE = `${SITE_URL}/og-image.png`

export default defineNuxtConfig({
  compatibilityDate: '2026-12-18',
  css: ['~/assets/main.css'],
  experimental: {},
  modules: ['@nuxtjs/i18n'],
  app: {
    head: {
      meta: [
        { content: 'ntnyq', name: 'author' },
        { content: 'website', property: 'og:type' },
        { content: SHARE_IMAGE, property: 'og:image' },
        { content: 'image/png', property: 'og:image:type' },
        { content: '1200', property: 'og:image:width' },
        { content: '630', property: 'og:image:height' },
        { content: 'summary_large_image', name: 'twitter:card' },
        { content: '@ntnyq', name: 'twitter:site' },
        { content: '@ntnyq', name: 'twitter:creator' },
        { content: SHARE_IMAGE, name: 'twitter:image' },
      ],
    },
  },
  devtools: {
    enabled: false,
  },
  future: {
    compatibilityVersion: 5,
  },
  i18n: {
    baseUrl: SITE_URL,
    defaultLocale: 'en',
    strategy: 'no_prefix',
    locales: [
      {
        code: 'en',
        file: 'en.json',
        language: 'en-US',
        name: 'English',
      },
      {
        code: 'zh',
        file: 'zh.json',
        language: 'zh-CN',
        name: '简体中文',
      },
      {
        code: 'zh-TW',
        file: 'zh-TW.json',
        language: 'zh-TW',
        name: '繁體中文',
      },
      { code: 'ja', file: 'ja.json', language: 'ja-JP', name: '日本語' },
      { code: 'ko', file: 'ko.json', language: 'ko-KR', name: '한국어' },
    ],
  },
  vite: {
    plugins: [tailwindcss()],
  },
})
