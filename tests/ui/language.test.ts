import { expect, test, vi } from 'vitest'
import { watchEffect } from 'vue'
import {
  getDocsUrl,
  getSiteUrl,
  resolveSiteLocale,
} from '../../constants/languages'
import { i18n } from '../../locales/index'
import pkg from '../../package.json'
import {
  activeLocale,
  languagePreference,
  resolveBrowserLocale,
  saveLanguage,
  watchLanguage,
} from '../../utils/language'

const { get, set, getUILanguage, listeners } = vi.hoisted(() => ({
  get: vi.fn<() => Promise<Record<string, unknown>>>(),
  set: vi.fn<() => Promise<void>>(),
  getUILanguage: vi.fn<() => string>(),
  listeners: new Set<
    (changes: Record<string, { newValue: unknown }>, area: string) => void
  >(),
}))

vi.mock('#imports', () => ({
  browser: {
    i18n: { getUILanguage, getMessage: (key: string) => `browser:${key}` },
    storage: {
      local: { get, set },
      onChanged: {
        addListener: listeners.add.bind(listeners),
        removeListener: listeners.delete.bind(listeners),
      },
    },
  },
}))

test('resolves reserved message keys through the browser', () => {
  expect(i18n.t('@@ui_locale')).toBe('browser:@@ui_locale')
  expect(i18n.t('@@bidi_dir')).toBe('browser:@@bidi_dir')
})

test('matches regional browser languages and honors explicit Chinese scripts', () => {
  expect(resolveBrowserLocale(['fr-FR', 'zh_HK'])).toBe('zh-TW')
  expect(resolveBrowserLocale(['zh-Hans-TW'])).toBe('zh-CN')
  expect(resolveBrowserLocale(['zh-Hant-CN'])).toBe('zh-TW')
  expect(resolveBrowserLocale(['ja-JP', 'en-GB'])).toBe('ja')
  expect(resolveBrowserLocale(['ko-KR'])).toBe('ko')
  expect(resolveBrowserLocale(['de-DE'])).toBe('en')
})

test('loads the saved locale and reacts to local, external and browser language changes', async () => {
  const window = new EventTarget()

  vi.stubGlobal('window', window)
  vi.stubGlobal('navigator', { languages: ['en-US'] })
  getUILanguage.mockReturnValue('ja-JP')
  get.mockResolvedValue({ language: 'zh-CN' })
  set.mockResolvedValue(undefined)

  const { ready, stop } = watchLanguage()

  await ready
  expect(i18n.t('settings.language')).toBe('界面语言')

  const render = vi.fn(() => i18n.t('settings.language'))
  const stopRender = watchEffect(render, { flush: 'sync' })

  await saveLanguage('ko')
  expect(set).toHaveBeenCalledWith({ language: 'ko' })
  expect(render).toHaveLastReturnedWith('표시 언어')

  for (const listener of listeners) {
    listener({ language: { newValue: 'auto' } }, 'sync')
    expect(activeLocale.value).toBe('ko')
    listener({ language: { newValue: 'invalid' } }, 'local')
  }

  expect(languagePreference.value).toBe('auto')
  expect(render).toHaveLastReturnedWith('表示言語')

  getUILanguage.mockReturnValue('en-GB')
  window.dispatchEvent(new Event('languagechange'))
  expect(render).toHaveLastReturnedWith('Interface language')
  expect(i18n.t('selection.summary', [1, 3, 2])).toBe(
    'Selected 1 of 3 items across 2 posts',
  )

  set.mockRejectedValueOnce(new Error('write failed'))
  await expect(saveLanguage('zh-TW')).rejects.toThrow('write failed')
  expect(languagePreference.value).toBe('auto')
  expect(activeLocale.value).toBe('en')

  stopRender()
  stop()
  expect(listeners.size).toBe(0)
})

test.each([
  ['en', 'en', ''],
  ['zh-CN', 'zh', 'zh/'],
  ['zh-TW', 'zh-TW', 'zh-TW/'],
  ['ja', 'ja', 'ja/'],
  ['ko', 'ko', 'ko/'],
] as const)(
  'links %s to matching guides and website assets',
  (locale, code, path) => {
    expect(getDocsUrl(locale)).toBe(`https://x-toolkit-docs.ntnyq.dev/${path}`)
    expect(getSiteUrl(locale)).toBe(new URL(code, pkg.homepage).href)
    expect(resolveSiteLocale(code)).toBe(locale)
  },
)
