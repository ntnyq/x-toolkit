import { isString } from '@ntnyq/utils'
import { watchEffect } from 'vue'
import { i18n } from '#i18n'
import { watchLanguage } from './language'

/**
 * Translates application error codes while preserving native browser details.
 *
 * @param error - Application code, browser error message, or unknown failure value.
 * @returns A localized message, the native error text, or a generic failure label.
 */
export function localizeDownloadError(error: unknown): string {
  switch (error) {
    case 'downloadFailed':
    case 'actionFailed':
    case 'invalidSender':
    case 'invalidRequest':
    case 'foreignDownload':
    case 'finishedDownload':
    case 'retryUnavailable':
    case 'duplicateDownload':
    case 'pauseUnavailable':
    case 'resumeUnavailable':
    case 'queueFull':
      return i18n.t(`errors.${error}`)
    case 'imagePermissionDenied':
      return i18n.t('image.permissionDenied')
    case 'imageFailed':
      return i18n.t('image.failed')
    case 'imageSaveFailed':
      return i18n.t('image.saveFailed')
    case 'sourceUnavailable':
      return i18n.t('video.sourceUnavailable')
    case 'USER_CANCELED':
      return i18n.t('download.cancelled')
    default:
      return isString(error) && error ? error : i18n.t('errors.downloadFailed')
  }
}

/**
 * Sets the document language and title using the resolved translation locale.
 * @param title - Localized tab title, defaulting to the extension name.
 */
export function localizeDocument(title = i18n.t('extension.name')) {
  document.documentElement.lang = i18n.t('extension.language')
  document.title = title
}

/**
 * Loads the saved preference before rendering and keeps document metadata localized.
 * @param getTitle - Optional function returning the tab title in the current locale.
 */
export async function initializeLocalizedDocument(getTitle?: () => string) {
  const { ready } = watchLanguage()

  await ready
  watchEffect(() => localizeDocument(getTitle?.()))
}
