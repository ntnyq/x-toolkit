import { i18n } from '#i18n'
import { SURFACE_MODE_IDS } from '~/constants/theme'
import { getCommandKey } from './toggles'

/**
 * Clipboard commands use the same feedback for both outcomes.
 */
const COPY_COMMANDS = new Set([
  'clean',
  'markdown',
  'fx',
  'vx',
  'postId',
  'text',
  'authorHandle',
  'authorProfile',
])

/**
 * Announce successful actions that do not open a view or provide their own status.
 * @param id - Command that finished on the current page.
 * @param label - Localized action name for preference changes.
 * @param downloadMessage - Feedback supplied by the download manager.
 * @returns A localized message for commands requiring an announcement.
 */
export function getSuccessMessage(
  id: string,
  label: string,
  downloadMessage?: string,
) {
  if (id === 'download' && downloadMessage) {
    return downloadMessage
  }

  if (COPY_COMMANDS.has(id)) {
    return i18n.t('commandPalette.copied')
  }

  if (id === 'read') {
    return i18n.t('commandPalette.markedRead')
  }

  if (id === 'unread') {
    return i18n.t('commandPalette.markedUnread')
  }

  if (id === 'markAll') {
    return i18n.t('commandPalette.markedAll')
  }

  if (
    [
      ...SURFACE_MODE_IDS,
      'pauseHistory',
      'resumeHistory',
      'pauseCleanup',
      'resumeCleanup',
      'showAds',
      'hideAds',
      'showReplies',
      'hideReplies',
      'revealReading',
      'restoreReading',
    ].includes(id)
  ) {
    return i18n.t('commandPalette.completed', [label])
  }
}

/**
 * Use translated reasons instead of raw browser errors or clipboard contents.
 * @param id - Direction that was actually attempted.
 * @param requestError - Optional download-specific failure.
 * @returns Translated failure for the current command.
 */
export function getFailureMessage(id: string, requestError?: string) {
  let message = i18n.t('errors.actionFailed')

  if (id === 'download') {
    message = requestError || i18n.t('errors.downloadFailed')
  } else if (COPY_COMMANDS.has(id)) {
    message = i18n.t('commandPalette.copyFailed')
  } else if (
    id.startsWith('settings')
    || [
      'shortcuts',
      'changelog',
      'help',
      'history',
      'bookmarks',
      'archive',
      'visibility',
      'note',
    ].includes(id)
  ) {
    message = i18n.t('commandPalette.openFailed')
  } else if (
    [
      'pauseHistory',
      'pauseCleanup',
      'read',
      'markAll',
      'showAds',
      ...SURFACE_MODE_IDS,
    ].includes(getCommandKey(id))
  ) {
    message = i18n.t('commandPalette.updateFailed')
  }

  return message
}
