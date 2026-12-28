import { i18n } from '#i18n'
import { browser } from '#imports'
import type { GeneratedI18nStructure } from '#i18n'
import type { RequestData } from './model'

/**
 * Dynamic labels take no substitutions. Summaries pass arguments to i18n directly.
 */
type AssistantLabel = {
  [
    K in Extract<keyof GeneratedI18nStructure, `ai.${string}`>
  ]: GeneratedI18nStructure[K]['substitutions'] extends 0 ? K : never
}[Extract<keyof GeneratedI18nStructure, `ai.${string}`>]

/**
 * Resolve assistant labels using the active extension locale.
 * @param key - Assistant catalog suffix.
 */
export function label(key: string) {
  if (key === 'localDenied') {
    return [
      i18n.t('ai.localDenied'),
      browser.runtime.getURL('/').slice(0, -1),
    ].join(' ')
  }

  return i18n.t(`ai.${key}` as AssistantLabel) || key
}
/**
 * Open a single cancellable request.
 * @param request - Serializable prompt and saved model identity.
 * @param signal - Editor or settings lifetime.
 * @param progress - Optional streaming preview.
 * @param onModel - Actual serving model, including any fallback.
 */
export function runRequest<T>(
  request: RequestData,
  signal: AbortSignal,
  progress?: (value: string) => void,
  onModel?: (id: string) => void,
) {
  return new Promise<T>((resolve, reject) => {
    const port = browser.runtime.connect({ name: 'ai-reply' })
    const cancel = () => {
      port.disconnect()
      reject(new Error('cancel'))
    }

    signal.addEventListener('abort', cancel, { once: true })
    port.onDisconnect.addListener(() => reject(new Error('network')))
    port.onMessage.addListener(message => {
      if (typeof message.partial === 'string') {
        progress?.(message.partial)

        return
      }

      signal.removeEventListener('abort', cancel)
      port.disconnect()

      if (message.error) {
        reject(
          new Error(message.error === 'timeout' ? 'expired' : message.error),
        )
      } else {
        if (message.model) {
          onModel?.(message.model)
        }

        resolve(message.result)
      }
    })
    port.postMessage(request)
  })
}
/**
 * Language codes offered in addition to free text.
 */
export const LANGUAGES =
  'en ja ko zh-CN zh-TW zh-HK ar bg bn ca cs da de el es et fa fi fr he hi hr hu id it lt lv ms nl no pl pt ro ru sk sl sr sv ta th tr uk ur vi en-US en-GB en-AU es-ES es-419 pt-BR pt-PT'.split(
    ' ',
  )
/**
 * Display a language in its native writing system, retaining custom names.
 * @param code - Language tag or manual target.
 */
export function languageName(code: string) {
  if (code === 'keep' || code === 'auto') {
    return label(code)
  }

  try {
    return new Intl.DisplayNames([code], { type: 'language' }).of(code) || code
  } catch {
    return code
  }
}
