import { SITE_URL } from './project.ts'

/* eslint-disable perfectionist/sort-objects -- Preserve the language menu order. */
/**
 * Supported interface locales and their names in those languages.
 */
export const LANGUAGE_NAMES = {
  /**
   * Default translation catalog.
   */
  en: 'English',
  /**
   * Simplified Chinese.
   */
  'zh-CN': '简体中文',
  /**
   * Traditional Chinese.
   */
  'zh-TW': '繁體中文',
  /**
   * Japanese.
   */
  ja: '日本語',
  /**
   * Korean.
   */
  ko: '한국어',
} as const
/* eslint-enable perfectionist/sort-objects */

/**
 * Language tags with bundled translations.
 */
export type Locale = keyof typeof LANGUAGE_NAMES

/**
 * Extension tags also identify screenshot directories and caption keys.
 */
export const LOCALES = Object.keys(LANGUAGE_NAMES) as Locale[]

/**
 * Website routes and translation files use a shorter Simplified Chinese code.
 * @param locale - Extension language tag.
 * @returns Website locale code without slashes.
 */
export function getSiteCode(locale: Locale) {
  return locale === 'zh-CN' ? 'zh' : locale
}

/**
 * Resolve the extension tag used by a website translation.
 * @param code - Current website locale code.
 * @returns Matching tag or the default English locale.
 */
export function resolveSiteLocale(code: string): Locale {
  return LOCALES.find(locale => getSiteCode(locale) === code) ?? 'en'
}

/**
 * English guides live at the documentation root.
 * @param locale - Selected interface language.
 * @returns Absolute documentation URL with a trailing slash.
 */
export function getDocsUrl(locale: Locale) {
  return `https://x-toolkit-docs.ntnyq.dev/${locale === 'en' ? '' : `${getSiteCode(locale)}/`}`
}

/**
 * Open the homepage through its language selection route.
 * @param locale - Selected interface language.
 * @returns Localized website entry URL.
 */
export function getSiteUrl(locale: Locale) {
  return `${SITE_URL}/${getSiteCode(locale)}`
}
