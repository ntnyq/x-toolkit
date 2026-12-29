/**
 * Variants for the active language in the temporary editor.
 */
export const REGIONS: Record<string, string[]> = {
  en: ['en-US', 'en-GB', 'en-AU'],
  es: ['es-ES', 'es-419'],
  ja: ['日本語（口語）', '日本語（敬語）'],
  pt: ['pt-BR', 'pt-PT'],
  zh: ['zh-CN', 'zh-TW', 'zh-HK'],
}

/**
 * Language codes offered in addition to free text.
 */
export const LANGUAGES =
  'en ja ko zh-CN zh-TW zh-HK ar bg bn ca cs da de el es et fa fi fr he hi hr hu id it lt lv ms nl no pl pt ro ru sk sl sr sv ta th tr uk ur vi en-US en-GB en-AU es-ES es-419 pt-BR pt-PT'.split(
    ' ',
  )
