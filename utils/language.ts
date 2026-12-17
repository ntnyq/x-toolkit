import { computed, readonly, shallowRef } from 'vue'
import { browser } from '#imports'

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

/**
 * Language tags with bundled translations.
 */
type Locale = keyof typeof LANGUAGE_NAMES

/**
 * Persisted language selection. Automatic mode follows the browser.
 */
export type LanguagePreference = Locale | 'auto'

/**
 * Local extension-storage key shared by all interface contexts.
 */
const LANGUAGE_KEY = 'language'

/**
 * Writable copy of the persisted selection for this context.
 */
const preference = shallowRef<LanguagePreference>('auto')

/**
 * Monotonic version used to ignore reads superseded by storage changes.
 */
let storageVersion = 0

/**
 * Browser locale resolved for automatic mode.
 */
const browserLocale = shallowRef<Locale>('en')

/**
 * Selected mode, including automatic detection.
 */
export const languagePreference = readonly(preference)

/**
 * Locale used for messages and formatting in the current context.
 */
export const activeLocale = computed(() =>
  preference.value === 'auto' ? browserLocale.value : preference.value,
)

/**
 * Checks whether a value can be stored as a language preference.
 * @param value - Candidate from storage or a form control.
 */
export function isLanguagePreference(
  value: unknown,
): value is LanguagePreference {
  return (
    typeof value === 'string'
    && (value === 'auto' || Object.hasOwn(LANGUAGE_NAMES, value))
  )
}

/**
 * Matches browser language tags in preference order, with English as the fallback.
 * @param languages - Browser UI and preferred language tags.
 * @returns The first supported locale or English if none match.
 */
export function resolveBrowserLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const [primary, ...subtags] = language
      .toLowerCase()
      .replaceAll('_', '-')
      .split('-')

    switch (primary) {
      case 'en':
      case 'ja':
      case 'ko':
        return primary
      case 'zh': {
        // Explicit scripts take precedence over territory conventions.
        const script = subtags.find(tag => tag === 'hans' || tag === 'hant')
        const region = subtags.find(tag => tag.length === 2)
        const traditional =
          script === 'hant'
          || (script === undefined && ['tw', 'hk', 'mo'].includes(region ?? ''))

        return traditional ? 'zh-TW' : 'zh-CN'
      }
    }
  }

  return 'en'
}

/**
 * Reads the browser UI language before trying the browser's preferred languages.
 */
function updateBrowserLocale() {
  browserLocale.value = resolveBrowserLocale([
    browser.i18n?.getUILanguage?.() ?? '',
    ...navigator.languages,
  ])
}

/**
 * Starts localization for one interface context before its first render.
 * @returns Initial storage read and a cleanup callback for invalidated content scripts.
 */
export function watchLanguage() {
  updateBrowserLocale()
  const version = storageVersion
  let isActive = true

  /**
   * Applies language changes made by any extension view and handles preference removal.
   * @param changes - Browser-provided delta for storage keys.
   * @param area - Storage area where the keys changed.
   */
  const onStorageChanged: Parameters<
    typeof browser.storage.onChanged.addListener
  >[0] = (changes, area) => {
    if (area === 'local' && Object.hasOwn(changes, LANGUAGE_KEY)) {
      const value: unknown = changes[LANGUAGE_KEY]?.newValue

      storageVersion++
      preference.value = isLanguagePreference(value) ? value : 'auto'
    }
  }

  browser.storage.onChanged.addListener(onStorageChanged)
  window.addEventListener('languagechange', updateBrowserLocale)

  const ready = browser.storage.local
    .get(LANGUAGE_KEY)
    .then(items => {
      if (isActive && storageVersion === version) {
        const value: unknown = items[LANGUAGE_KEY]

        preference.value = isLanguagePreference(value) ? value : 'auto'
      }
    })
    .catch(() => {
      // Automatic mode remains available when extension storage cannot be read.
    })

  return {
    ready,
    /**
     * Releases this context's browser and storage subscriptions.
     */
    stop() {
      isActive = false
      window.removeEventListener('languagechange', updateBrowserLocale)
      browser.storage.onChanged.removeListener(onStorageChanged)
    },
  }
}

/**
 * Saves the language selection and applies it before the storage event arrives.
 * @param value - Validated selection from the language control.
 * @throws When the preference cannot be written to extension storage.
 */
export async function saveLanguage(value: LanguagePreference) {
  const version = storageVersion

  await browser.storage.local.set({ [LANGUAGE_KEY]: value })

  if (storageVersion === version) {
    storageVersion++
    preference.value = value
  }
}
