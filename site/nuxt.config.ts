export default defineNuxtConfig({
  compatibilityDate: '2026-12-18',
  css: ['~/assets/main.css'],
  devtools: { enabled: false },
  nitro: { prerender: { routes: ['/', '/zh/'] } },
})
