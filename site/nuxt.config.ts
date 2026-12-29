import tailwindcss from '@tailwindcss/vite'
import { getSiteCode, LANGUAGE_NAMES, LOCALES } from '../constants/languages.ts'
import { SITE_URL } from '../constants/project.ts'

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
    locales: LOCALES.map(locale => {
      const code = getSiteCode(locale)
      const region = { en: 'en-US', ja: 'ja-JP', ko: 'ko-KR' }

      return {
        code,
        file: `${code}.json`,
        name: LANGUAGE_NAMES[locale],
        language:
          locale === 'zh-CN' || locale === 'zh-TW' ? locale : region[locale],
      }
    }),
  },
  vite: {
    plugins: [tailwindcss()],
  },
})
