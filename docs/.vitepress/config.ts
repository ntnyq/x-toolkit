import { defineConfig } from 'vitepress'
import {
  getSiteCode,
  getSiteUrl,
  LANGUAGE_NAMES,
  LOCALES,
} from '../../constants/languages.ts'
import { REPOSITORY_URL } from '../../constants/project.ts'
import labels from './labels.json' with { type: 'json' }
import type { DefaultTheme } from 'vitepress'
import type { Locale } from '../../constants/languages.ts'

type Labels = typeof labels.root

function createTheme(locale: Locale, text: Labels): DefaultTheme.Config {
  const prefix = locale === 'en' ? '/' : `/${getSiteCode(locale)}/`
  const page = (label: keyof Labels, path: string) => ({
    text: text[label],
    link: prefix + path,
  })
  const start = page('start', 'guide/getting-started')
  const local = page('local', 'development/local')
  const policy = page('policy', 'privacy-policy')
  const archives = page('archives', 'guide/archives')
  const themes = page('themes', 'themes')
  const player = page('player', 'guide/player')
  const reading = page('reading', 'guide/reading')
  const cleanup = page('cleanup', 'guide/cleanup')

  return {
    nav: [
      {
        text: text.guide,
        link: start.link,
        activeMatch: `^${prefix}guide/`,
      },
      {
        text: text.feature,
        items: [
          page('photos', 'guide/downloads#photos-and-covers'),
          page('quality', 'guide/downloads#video-quality-and-gifs'),
          page('replay', 'guide/troubleshooting#replay'),
          page('batch', 'guide/downloads#batch-selection'),
          page('history', 'guide/downloads#history-and-duplicates'),
          page('filename', 'guide/downloads#filenames-and-save-locations'),
          page('circle', 'guide/getting-started#interaction-circle'),
          page('visits', 'guide/getting-started#browsing-history'),
          archives,
          player,
          page('relationships', 'guide/relationships'),
          page('backup', 'guide/backup'),
          page('bookmarks', 'guide/bookmarks'),
          page('notes', 'guide/notes'),
          page('visibility', 'guide/visibility'),
          reading,
          page('ai', 'guide/ai'),
          cleanup,
          themes,
        ],
      },
      {
        text: text.development,
        link: local.link,
        activeMatch: `^${prefix}development/`,
      },
      { text: text.privacy, link: policy.link },
      {
        text: text.website,
        link: getSiteUrl(locale),
      },
    ],
    sidebar: [
      {
        text: text.userGuide,
        items: [
          start,
          page('downloads', 'guide/downloads'),
          archives,
          themes,
          player,
          page('relationships', 'guide/relationships'),
          page('backup', 'guide/backup'),
          page('bookmarks', 'guide/bookmarks'),
          page('notes', 'guide/notes'),
          page('visibility', 'guide/visibility'),
          reading,
          page('ai', 'guide/ai'),
          cleanup,
          page('troubleshooting', 'guide/troubleshooting'),
          page('permissions', 'guide/permissions'),
          policy,
        ],
      },
      {
        text: text.development,
        items: [
          local,
          page('docs', 'development/docs'),
          page('releases', 'development/releases'),
        ],
      },
    ],
    outline: { label: text.outline },
    docFooter: { prev: text.prev, next: text.next },
    darkModeSwitchLabel: text.appearance,
    lightModeSwitchTitle: text.light,
    darkModeSwitchTitle: text.dark,
    sidebarMenuLabel: text.sidebar,
    returnToTopLabel: text.top,
    langMenuLabel: text.language,
    navMenuLabel: text.nav,
    mobileMenuLabel: text.menu,
    extraMenuLabel: text.extra,
    skipToContentLabel: text.skip,
  }
}

const languages = LOCALES.map(locale => {
  const code = locale === 'en' ? 'root' : getSiteCode(locale)

  return {
    locale,
    code,
    text: labels[code],
  }
})

export default defineConfig({
  title: labels.root.title,
  description: labels.root.description,
  cleanUrls: true,
  head: [['link', { rel: 'icon', href: '/toolkit.svg' }]],
  sitemap: { hostname: 'https://x-toolkit-docs.ntnyq.dev' },
  // The policy is included by language. Historical design notes stay on GitHub.
  srcExclude: [
    'PRIVACY.md',
    'hls-feasibility.md',
    'interface-cleanup.md',
    'player-enhancements.md',
    'profile-archive.md',
  ],
  themeConfig: {
    logo: '/toolkit.svg',
    socialLinks: [{ icon: 'github', link: REPOSITORY_URL }],
    search: {
      provider: 'local',
      options: {
        locales: Object.fromEntries(
          languages.map(({ code, text }) => [
            code,
            {
              translations: {
                button: {
                  buttonText: text.search,
                  buttonAriaLabel: text.searchDocs,
                },
                modal: {
                  displayDetails: text.details,
                  resetButtonTitle: text.reset,
                  backButtonTitle: text.back,
                  noResultsText: text.noResults,
                  footer: {
                    selectText: text.select,
                    navigateText: text.navigate,
                    closeText: text.close,
                  },
                },
              },
            },
          ]),
        ),
      },
    },
  },
  locales: Object.fromEntries(
    languages.map(({ code, text, locale }) => [
      code,
      {
        label: LANGUAGE_NAMES[locale],
        lang: locale,
        title: text.title,
        description: text.description,
        themeConfig: createTheme(locale, text),
      },
    ]),
  ),
})
