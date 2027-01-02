import { isString } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { AD_MESSAGES } from '~/features/ad-stats/constants/messages'
import { AI_MESSAGES } from '~/features/ai/constants/messages'
import { NOTE_MESSAGES } from '~/features/notes/constants'
import { RELATIONSHIP_MESSAGES } from '~/features/relationships/constants/messages'
import { VISIBILITY_MESSAGES } from '~/features/visibility/constants/checks'
import { ArchiveRequestSchema } from '~/schemas/archive/messages'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { HistoryRequestSchema } from '~/schemas/browsing-history/messages'
import { CircleCommandSchema } from '~/schemas/interaction-circle/messages'
import {
  CIRCLE_MESSAGES,
  CIRCLE_QUERY_PORT_PREFIX,
} from '~/schemas/interaction-circle/messageTypes'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { RecordSchema } from '~/schemas/shared/object'
import { handleAdStats } from './adStats'
import { handleHistory } from './browsingHistory'
import { createFollowingManager, RELATIONSHIP_JOB_TYPES } from './following'
import { handleBookmarks } from './handlers/bookmarks'
import {
  handleDownloads,
  isPopupOrContentRequestType,
} from './handlers/downloads'
import { handleNoteFrame } from './handlers/notes'
import { handlePreferences } from './handlers/preferences'
import { handleRelationshipUpdate } from './handlers/relationships'
import { handleTasks } from './handlers/tasks'
import { handleVisibility } from './handlers/visibility'
import { createCircleManager } from './interactionCircle'
import { saveReadingPreference } from './readingPreferences'
import type { createArchiveManager } from '~/features/archive/utils/archiveManager'
import type { DownloadManager } from './handlers/context'

/**
 * Only extension commands may reach the circle manager.
 */
const CIRCLE_COMMANDS = new Set<string>(
  CircleCommandSchema.options.map(option => option.entries.type.literal),
)
/**
 * Exclude profile requests sent to content scripts.
 */
const ARCHIVE_COMMANDS = new Set<string>(
  ArchiveRequestSchema.options.map(option => option.entries.type.literal),
)
/**
 * Select and locate share a validator. Tab commands and notifications use separate schemas.
 */
const HISTORY_COMMANDS = new Set<string>(
  HistoryRequestSchema.options.flatMap(({ entries: { type } }) =>
    type.type === 'literal' ? [type.literal] : [...type.options],
  ),
)

/**
 * Route preference writes to their shared sender and payload checks.
 */
const PREFERENCE_WRITE_TYPES = new Set<string>([
  PREFERENCE_MESSAGES.updateCommand,
  PREFERENCE_MESSAGES.updatePostBar,
  AI_MESSAGES.clearHistory,
  AI_MESSAGES.rememberLanguage,
  AI_MESSAGES.saveDefaults,
])

/**
 * Register synchronous dispatch so unclaimed messages remain available to other listeners.
 * @param manager - Single queue shared by all extension surfaces.
 * @param archive - Active archive service.
 */
export function registerMessageRouter(
  manager: DownloadManager,
  archive: ReturnType<typeof createArchiveManager>,
) {
  const handleRelationshipJob = createFollowingManager()
  const handleCircle = createCircleManager()

  // Reuse the validated command handler so a port cannot cancel another tab's reader.
  browser.runtime.onConnect.addListener(port => {
    const { sender, name } = port

    if (!sender || !name.startsWith(CIRCLE_QUERY_PORT_PREFIX)) {
      return
    }

    const requestId = name.slice(CIRCLE_QUERY_PORT_PREFIX.length)

    port.onDisconnect.addListener(() => {
      handleCircle({ type: CIRCLE_MESSAGES.cancelQuery, requestId }, sender)
    })
  })
  browser.runtime.onMessage.addListener(
    (message: unknown, sender, sendResponse) => {
      if (!v.is(RecordSchema, message)) {
        return
      }

      const type = message['type']
      const context = { type, message, sender, sendResponse }

      if (typeof type === 'string' && RELATIONSHIP_JOB_TYPES.has(type)) {
        handleRelationshipJob(message, sender)
          .then(sendResponse)
          .catch(() => sendResponse(false))

        return true
      }

      if (typeof type === 'string' && CIRCLE_COMMANDS.has(type)) {
        handleCircle(message, sender)
          .then(sendResponse)
          .catch(() => sendResponse({ ok: false, error: 'storage' }))

        return true
      }

      if (typeof type === 'string' && PREFERENCE_WRITE_TYPES.has(type)) {
        return handlePreferences(context)
      }

      // Route the editor only to the isolated script in its own regular tab.
      if (
        type === NOTE_MESSAGES.claimNoteFrame
        || type === NOTE_MESSAGES.closeNoteFrame
      ) {
        return handleNoteFrame(context)
      }

      if (
        type === BOOKMARK_MESSAGES.openBookmarks
        || type === BOOKMARK_MESSAGES.bookmarkDownload
      ) {
        return handleBookmarks(context, manager)
      }

      if (type === PREFERENCE_MESSAGES.saveReading) {
        saveReadingPreference(message, sender)
          .then(sendResponse)
          .catch(() => sendResponse(false))

        return true
      }

      if (
        type === AD_MESSAGES.recordHiddenAds
        || type === AD_MESSAGES.clearAdStats
      ) {
        handleAdStats(message, sender).then(sendResponse)

        return true
      }

      if (
        type === VISIBILITY_MESSAGES.captureReply
        || type === VISIBILITY_MESSAGES.open
      ) {
        return handleVisibility(context)
      }

      if (type === RELATIONSHIP_MESSAGES.updateRelationships) {
        return handleRelationshipUpdate(context)
      }

      if (isString(type) && HISTORY_COMMANDS.has(type)) {
        handleHistory(message, sender, manager.getHistorySnapshot)
          .then(sendResponse)
          .catch(() => sendResponse(null))

        return true
      }

      if (isString(type) && ARCHIVE_COMMANDS.has(type)) {
        archive.handleArchiveMessage(message, sender).then(sendResponse)

        return true
      }

      return isPopupOrContentRequestType(type)
        ? handleDownloads({ ...context, type }, manager)
        : handleTasks(context, manager)
    },
  )

  return handleCircle
}
