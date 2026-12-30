import { createDeferred, hasOwn, isString, isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser, defineBackground } from '#imports'
import { AD_MESSAGES } from '~/features/ad-stats/constants/messages'
import { AI_MESSAGES } from '~/features/ai/constants/messages'
import { registerAiService, updateAiHistory } from '~/features/ai/service'
import { createArchiveManager } from '~/features/archive/utils/archiveManager'
import {
  BOOKMARK_LIBRARY_PATH,
  SOURCE_EXPIRY_ALARM,
} from '~/features/bookmarks/constants'
import { scheduleSourceExpiry } from '~/features/bookmarks/utils/expiry'
import { saveCompletedLinks } from '~/features/bookmarks/utils/repository'
import {
  expireVisits,
  pruneDownloadLinks,
} from '~/features/browsing-history/utils/repository'
import { expireActivity } from '~/features/browsing/utils/clear'
import { expireDuplicates } from '~/features/browsing/utils/duplicateStore'
import { CommandRequestSchema } from '~/features/command-palette/utils/changes'
import { downloadRecords } from '~/features/downloads/utils/downloadRecords'
import {
  createImageDownloadRequest,
  createVideoDownloadRequest,
} from '~/features/downloads/utils/requests'
import { MEME_MESSAGES } from '~/features/memes/constants/messages'
import { NOTE_MESSAGES } from '~/features/notes/constants'
import { NoteFrameRequestSchema } from '~/features/notes/utils/frame'
import { PREFERENCE_DESTINATIONS } from '~/features/preferences/constants/sections'
import {
  concurrencySetting,
  readDownloadPreferences,
} from '~/features/preferences/utils/downloadPreferences'
import { RELATIONSHIP_MESSAGES } from '~/features/relationships/constants/messages'
import { UpdateSchema } from '~/features/relationships/utils/model'
import { saveRelationships } from '~/features/relationships/utils/storage'
import { readVideoTitlePreferences } from '~/features/video-title/utils/preferences'
import { registerVisibilityService } from '~/features/visibility/background'
import { VISIBILITY_MESSAGES } from '~/features/visibility/constants/checks'
import { RECOVERY_PREFIX } from '~/features/visibility/constants/report'
import { CheckSchema } from '~/features/visibility/utils/checks'
import {
  removeRecovery,
  restoreRecoveryAlarms,
  updateRecovery,
} from '~/features/visibility/utils/recoveryStorage'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import {
  ClearDownloadsRequestSchema,
  DownloadActionRequestSchema,
  GetDownloadsRequestSchema,
} from '~/schemas/download/action'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import {
  DownloadRequestsSchema,
  DownloadSubmissionSchema,
} from '~/schemas/download/request'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import {
  FileJobSchema,
  FileTaskMessageSchema,
  GetFileJobRequestSchema,
} from '~/schemas/fileJob/request'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { PageMediaSnapshotSchema } from '~/schemas/media/snapshot'
import { GifDownloadFormatSchema } from '~/schemas/preference/download'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { REPLAY_MESSAGES } from '~/schemas/replay/messageTypes'
import {
  HlsChoicesRequestSchema,
  HlsTaskMessageSchema,
} from '~/schemas/replay/queue'
import {
  GetBroadcastReplayRequestSchema,
  GetHlsVideoRequestSchema,
  OpenBroadcastReplayRequestSchema,
  OpenHlsVideoRequestSchema,
} from '~/schemas/replay/request'
import { HlsVideoIdentitySchema, HlsVideoSchema } from '~/schemas/replay/video'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { ForceSchema } from '~/schemas/shared/message'
import { RecordSchema } from '~/schemas/shared/object'
import { isAllowedSender } from '~/utils/extension/sender'
import { logger } from '~/utils/logger'
import { normalizeBroadcastReplay } from '~/utils/replay/broadcast'
import {
  extractPostIdFromUrl,
  isBroadcastId,
  isXUrl,
  normalizeMediaId,
} from '~/utils/video/identity'
import { normalizeVideoUrl } from '~/utils/video/variants'
import { handleAdStats } from './adStats'
import {
  createHistoryReservationHandler,
  handleHistory,
} from './browsingHistory'
import { updateCommand } from './commandPreferences'
import { createDownloadManager } from './downloadManager'
import { fileTasks, getGifPageUrl, getImageAccessPageUrl } from './fileTasks'
import { inspectHlsChoices } from './hlsChoices'
import { getMemeKey, handleMeme } from './memes'
import {
  DefaultsSchema,
  PostBarUpdateSchema,
  saveDefaults,
  updatePostBar,
} from './preferences'
import { saveReadingPreference } from './readingPreferences'
import type { DownloadRecord } from '~/features/downloads/types'
import type { HlsVideoIdentity } from '~/schemas/replay/video'

/**
 * Logger for extension lifecycle, runtime messages, and background operations.
 */
const log = logger.withTag('background')

/**
 * Route only known library requests to the sender and payload checks.
 */
const MEME_MESSAGE_TYPES = new Set<string>(Object.values(MEME_MESSAGES))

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
 * Payloads accepted from the popup or an X content script. Tab-bound job
 * lookups have their own sender checks before this dispatch table.
 */
const popupAndContentSchemas = {
  [NOTE_MESSAGES.openProfileNote]: v.strictObject({
    type: v.literal(NOTE_MESSAGES.openProfileNote),
    author: AuthorSchema,
  }),
  [PREFERENCE_MESSAGES.openSettings]: v.object({
    type: v.literal(PREFERENCE_MESSAGES.openSettings),
    section: v.optional(v.picklist(PREFERENCE_DESTINATIONS)),
    force: ForceSchema,
  }),
  [REPLAY_MESSAGES.openHlsVideo]: OpenHlsVideoRequestSchema,
  [REPLAY_MESSAGES.openBroadcastReplay]: OpenBroadcastReplayRequestSchema,
  [REPLAY_MESSAGES.getHlsChoices]: HlsChoicesRequestSchema,
  [DOWNLOAD_MESSAGES.downloadHls]: DownloadSubmissionSchema,
  [DOWNLOAD_MESSAGES.downloadVideo]: DownloadSubmissionSchema,
  [DOWNLOAD_MESSAGES.downloadImage]: DownloadSubmissionSchema,
  [DOWNLOAD_MESSAGES.downloadVideos]: DownloadSubmissionSchema,
  [DOWNLOAD_MESSAGES.getDownloads]: GetDownloadsRequestSchema,
  [DOWNLOAD_MESSAGES.clearDownloads]: ClearDownloadsRequestSchema,
  [DOWNLOAD_MESSAGES.downloadAction]: DownloadActionRequestSchema,
}

function isPopupOrContentRequestType(
  type: unknown,
): type is keyof typeof popupAndContentSchemas {
  return isString(type) && hasOwn(popupAndContentSchemas, type)
}

/**
 * Rebuild a closed file task only from the same post, position and media kind.
 *
 * @param source - Stored identity of the original file task.
 * @param result - Unvalidated media snapshot returned by the source tab.
 */
function resolveFileRetry(
  source: Extract<
    DownloadRecord['request'],
    { type: typeof FILE_JOB_MESSAGES.fileTask }
  >,
  result: unknown,
) {
  const snapshot = v.safeParse(PageMediaSnapshotSchema, result)
  const post = snapshot.success
    ? snapshot.output.posts.find(item => item.id === source.postId)
    : undefined
  const media = post?.media[source.mediaIndex - 1]

  if (!post || !media || !isUndefined(media.unavailableReason)) {
    return
  }

  if (source.kind === 'animated_gif') {
    const variant = media.variants[0]

    if (
      media.kind === source.kind
      && variant
      && normalizeMediaId(media.id) === source.mediaId
    ) {
      return createVideoDownloadRequest(post, source.mediaIndex, variant)
    }

    return
  }

  const image = createImageDownloadRequest(post, source.mediaIndex)

  return image?.kind === source.kind
    && (!source.mediaId || image.mediaId === source.mediaId)
    ? image
    : undefined
}

/**
 * Registers extension lifecycle handlers and dispatches validated download messages to their task owners.
 */
export default defineBackground(() => {
  registerAiService()
  registerVisibilityService()
  const expiryAlarm = 'expire-browsing-history'

  function expireHistory() {
    return Promise.all([
      expireVisits(),
      scheduleSourceExpiry(),
      expireActivity(),
      expireDuplicates(),
      saveRelationships(),
    ]).catch(error => log.warn('Could not expire visits', error))
  }

  async function scheduleExpiry() {
    // Recompute local midnight each day so daylight-saving shifts do not accumulate.
    const midnight = new Date()

    midnight.setHours(24, 0, 0, 0)
    await browser.alarms.create(expiryAlarm, { when: midnight.getTime() })
  }

  browser.runtime.onStartup?.addListener(expireHistory)
  browser.runtime.onStartup?.addListener(() =>
    restoreRecoveryAlarms().catch(() => undefined),
  )
  browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name.startsWith(RECOVERY_PREFIX)) {
      restoreRecoveryAlarms(alarm.name).catch(() => undefined)
    }

    if (alarm.name === SOURCE_EXPIRY_ALARM) {
      scheduleSourceExpiry()
    }

    if (alarm.name === expiryAlarm) {
      expireHistory()
      scheduleExpiry().catch(error =>
        log.warn('Could not schedule history expiry', error),
      )
    }
  })
  // A browser restart may discard the alarm. Leave an existing deadline intact.
  browser.alarms
    .get(expiryAlarm)
    .then(alarm => {
      if (!alarm) {
        return scheduleExpiry()
      }
    })
    .catch(error => log.warn('Could not restore history expiry', error))

  // Compare stable queue identities so byte progress never triggers an IndexedDB sweep.
  let retainedTasks: Map<number, number> | undefined
  // Persist final receipts only once per completion, including after a worker restart.
  let completedTasks = new Set<string>()

  async function resumeDownload(id: number) {
    const started = createDeferred<void>()
    const onChanged: Parameters<
      typeof browser.downloads.onChanged.addListener
    >[0] = delta => {
      if (delta.id === id && delta.state?.current === 'in_progress') {
        started.resolve()
      }
    }

    browser.downloads.onChanged.addListener(onChanged)

    try {
      // Firefox may keep the resume promise pending until the transfer finishes.
      await Promise.race([started.promise, browser.downloads.resume(id)])
    } finally {
      browser.downloads.onChanged.removeListener(onChanged)
    }
  }

  const getReplayQueueUrl = (id: number) =>
    `${browser.runtime.getURL('/replay.html')}#queue/${id}`

  let scheduleArchiveUpdate: (() => void) | undefined
  const manager = createDownloadManager({
    files: fileTasks,
    async openHls(request, { id, sourceTabId, broadcastId }) {
      const source = await (
        broadcastId
          ? readCapturedReplay(sourceTabId, broadcastId)
          : readCapturedVideo(sourceTabId, request)
      ).catch(() => undefined)

      if (!source) {
        throw new Error('sourceUnavailable')
      }

      const granted = await browser.permissions.contains({
        origins: [`https://${new URL(source.playlist).hostname}/*`],
      })
      const tab = await browser.tabs.create({
        url: getReplayQueueUrl(id),
        active: !granted,
      })

      if (isUndefined(tab.id)) {
        throw new Error('actionFailed')
      }

      return tab.id
    },
    async ownsHlsTab({ id, tabId }) {
      return (
        (await browser.tabs.get(tabId).catch(() => undefined))?.url
        === getReplayQueueUrl(id)
      )
    },
    async cancelHls(id) {
      await browser.runtime
        .sendMessage({ type: DOWNLOAD_MESSAGES.cancelQueueTask, id })
        .catch(() => undefined)
    },
    /**
     * Reads the stored download records through the extension storage adapter.
     *
     * @returns A promise resolving to the persisted records.
     * @throws When reading extension storage fails.
     */
    readRecords: () => downloadRecords.getValue(),
    /**
     * Persists the manager's latest owned-download snapshot.
     *
     * @param records - Complete set of owned records to store.
     * @returns A promise resolving after the storage write.
     * @throws When writing extension storage fails.
     */
    async writeRecords(records) {
      await downloadRecords.setValue(records)
      scheduleArchiveUpdate?.()
      const completed = new Set<string>()
      const changes = records.filter(record => {
        if (record.state !== 'complete') {
          return false
        }

        const key = `${String(record.queueId ?? record.id)}/${String(record.startedAt)}`

        completed.add(key)

        return !completedTasks.has(key)
      })

      try {
        await saveCompletedLinks(changes)
        completedTasks = completed
      } catch {
        log.warn('Could not update bookmark download receipts')
      }

      const current = new Map<number, number>()

      for (const record of records) {
        if (record.queueId && record.startedAt) {
          current.set(record.queueId, record.startedAt)
        }
      }

      if (
        !retainedTasks
        || [...retainedTasks].some(([id, time]) => current.get(id) !== time)
      ) {
        try {
          await pruneDownloadLinks(current)
        } catch (error) {
          retainedTasks = undefined
          log.warn('Could not remove obsolete history links', error)

          return
        }
      }

      retainedTasks = current
    },
    readPreferences: readDownloadPreferences,
    readVideoTitlePreferences,
    /**
     * Forwards validated save options to the native downloads API.
     *
     * @param options - Media URL and filename settings selected by the manager.
     * @returns The browser identifier of the new download.
     * @throws When the native API rejects the request.
     */
    download: options => browser.downloads.download(options),
    /**
     * Looks up a native download for the manager's ownership checks.
     *
     * @param id - Browser download identifier to query.
     * @param url - Original URL of the extension-owned transfer.
     * @returns Matching native download records when ownership still matches.
     * @throws When the native search fails.
     */
    async search(id, url) {
      return (await browser.downloads.search({ id })).filter(
        item =>
          item.byExtensionId === browser.runtime.id
          && normalizeVideoUrl(item.url) === url,
      )
    },
    /**
     * Forwards cancellation of an owned download to the browser.
     *
     * @param id - Browser download identifier already checked by the manager.
     * @returns A promise resolving after cancellation is accepted.
     * @throws When the native cancellation fails.
     */
    cancel: id => browser.downloads.cancel(id),
    pause: id => browser.downloads.pause(id),
    resume: resumeDownload,
  })

  /**
   * Advances persisted tasks even when every extension UI is closed.
   *
   * @param id - Optional changed native ID; omitted for startup or preference changes.
   */
  function refreshQueue(id?: number) {
    manager
      .refresh(id)
      .catch(error => log.warn('Could not refresh download queue', error))
  }

  const archive = createArchiveManager(manager, error =>
    log.warn('Archive operation failed', error),
  )

  scheduleArchiveUpdate = archive.scheduleArchiveUpdate
  archive.pauseDisconnectedTasks()
  // Resume pending archive work even when the download queue needs no storage write.
  archive.scheduleArchiveUpdate()
  browser.tabs.onUpdated?.addListener((id, change) => {
    if (change.status === 'complete' || change.url) {
      manager
        .releaseTab(id, true)
        .catch(error =>
          log.warn('Could not check download tab navigation', error),
        )
    }

    if (change.status === 'loading' || change.url) {
      archive.pauseDisconnectedTasks(
        id,
        change.status === 'loading' ? undefined : change.url,
      )
    }
  })
  browser.downloads.onChanged.addListener(delta => refreshQueue(delta.id))
  browser.downloads.onErased.addListener(id => refreshQueue(id))
  concurrencySetting.watch(() => refreshQueue())
  refreshQueue()

  const popupUrl = browser.runtime.getURL('/popup.html')
  const replayPageUrl = browser.runtime.getURL('/replay.html')

  browser.tabs.onRemoved.addListener(tabId => {
    browser.storage.session.remove(getMemeKey(tabId)).catch(() => undefined)
    removeRecovery(RECOVERY_PREFIX + tabId).catch(() => undefined)
    archive.pauseDisconnectedTasks(tabId)
    browser.storage.session
      .remove(`archivePage:${tabId}`)
      .catch(() => undefined)
    manager
      .releaseTab(tabId)
      .catch(error => log.warn('Could not release tab tasks', error))
    browser.storage.session.remove(`gifJob:${tabId}`).catch(error => {
      log.warn('Could not remove media task', error)
    })
  })

  async function readCapturedVideo(
    tabId: number,
    { postId, mediaIndex, mediaId }: HlsVideoIdentity,
  ) {
    const response: unknown = await browser.tabs.sendMessage(
      tabId,
      {
        type: CAPTURE_MESSAGES.getCapturedHlsVideo,
        postId,
        mediaIndex,
        mediaId,
      },
      { frameId: 0 },
    )
    const result = v.safeParse(HlsVideoSchema, response)

    if (
      result.success
      && result.output.postId === postId
      && result.output.mediaIndex === mediaIndex
      && result.output.mediaId === mediaId
    ) {
      return result.output
    }
  }

  async function readCapturedReplay(tabId: number, broadcastId: string) {
    const response: unknown = await browser.tabs.sendMessage(
      tabId,
      { type: CAPTURE_MESSAGES.getCapturedBroadcastReplay, broadcastId },
      { frameId: 0 },
    )
    const replay = normalizeBroadcastReplay(response)

    if (replay?.post.broadcastId === broadcastId) {
      return replay
    }
  }

  browser.runtime.onMessage.addListener(
    (message: unknown, sender, sendResponse) => {
      if (!v.is(RecordSchema, message)) {
        return
      }

      const type = message['type']

      if (typeof type === 'string' && MEME_MESSAGE_TYPES.has(type)) {
        handleMeme(message, sender)
          .then(sendResponse)
          .catch(error =>
            sendResponse({
              status:
                error instanceof DOMException
                && error.name === 'QuotaExceededError'
                  ? 'quota'
                  : 'failed',
            }),
          )

        return true
      }

      if (typeof type === 'string' && PREFERENCE_WRITE_TYPES.has(type)) {
        const options = browser.runtime.getURL('/options.html')
        const page = sender.url?.split('#')[0]
        const isOptions = page === options || page === `${options}?privacy=1`
        const isContent = !!sender.tab && isXUrl(sender.url)

        if (
          sender.id !== browser.runtime.id
          || sender.frameId !== 0
          || (!isOptions && !isContent)
        ) {
          return
        }

        let operation: Promise<boolean>

        if (type === PREFERENCE_MESSAGES.updateCommand) {
          if (
            !v.is(CommandRequestSchema, message)
            || (message.change.action === 'record'
              && (!isContent || sender.tab?.incognito))
            || (message.change.action === 'trigger' && !isOptions)
          ) {
            return
          }

          operation = updateCommand(message.change)
        } else if (
          type === PREFERENCE_MESSAGES.updatePostBar
          && v.is(PostBarUpdateSchema, message)
        ) {
          operation = updatePostBar(message).then(() => true)
        } else if (
          isOptions
          && v.is(
            v.strictObject({ type: v.literal(AI_MESSAGES.clearHistory) }),
            message,
          )
        ) {
          operation = updateAiHistory().then(() => true)
        } else if (
          isContent
          && v.is(
            v.strictObject({
              type: v.literal(AI_MESSAGES.rememberLanguage),
              language: v.pipe(v.string(), v.nonEmpty(), v.maxLength(256)),
            }),
            message,
          )
        ) {
          operation = updateAiHistory(message.language).then(() => true)
        } else if (isContent && v.is(DefaultsSchema, message)) {
          operation = saveDefaults(message)
        } else {
          return
        }

        operation.then(sendResponse).catch(() => sendResponse(false))

        return true
      }

      // Route the editor only to the isolated script in its own regular tab.
      if (
        type === NOTE_MESSAGES.claimNoteFrame
        || type === NOTE_MESSAGES.closeNoteFrame
      ) {
        if (
          sender.id !== browser.runtime.id
          || sender.tab?.id === undefined
          || sender.tab.incognito
          || !sender.frameId
          || sender.url?.split('#')[0] !== browser.runtime.getURL('/note.html')
          || !v.is(NoteFrameRequestSchema, message)
        ) {
          return
        }

        browser.tabs
          .sendMessage(sender.tab.id, message, { frameId: 0 })
          .then(sendResponse)
          .catch(() => sendResponse(null))

        return true
      }

      if (type === BOOKMARK_MESSAGES.openBookmarks) {
        const parsed = v.safeParse(
          v.union([
            v.strictObject({
              type: v.literal(BOOKMARK_MESSAGES.openBookmarks),
            }),
            v.strictObject({
              type: v.literal(BOOKMARK_MESSAGES.openBookmarks),
              author: AuthorSchema,
              viewerId: v.optional(PostIdSchema),
            }),
          ]),
          message,
        )

        if (
          !isAllowedSender(sender, browser.runtime.id, popupUrl)
          || sender.tab?.incognito
          || (sender.tab && sender.frameId !== 0)
          || !parsed.success
        ) {
          return
        }

        const target = parsed.output
        const fragment =
          'author' in target
            ? [`#@${target.author}`, target.viewerId].filter(Boolean).join(':')
            : ''

        browser.tabs
          .create({
            url: browser.runtime.getURL(BOOKMARK_LIBRARY_PATH) + fragment,
          })
          .then(() => sendResponse(true))
          .catch(() => sendResponse(false))

        return true
      }

      if (type === BOOKMARK_MESSAGES.bookmarkDownload) {
        if (
          sender.id !== browser.runtime.id
          || sender.url !== browser.runtime.getURL(BOOKMARK_LIBRARY_PATH)
          || sender.frameId !== 0
          || !sender.tab
          || sender.tab.incognito
        ) {
          return
        }

        const parsed = v.safeParse(
          v.strictObject({
            type: v.literal(BOOKMARK_MESSAGES.bookmarkDownload),
            gifDownloadFormat: GifDownloadFormatSchema,
            requests: DownloadRequestsSchema,
            force: v.boolean(),
          }),
          message,
        )

        if (
          !parsed.success
          || parsed.output.requests.some(
            item => item.type === DOWNLOAD_MESSAGES.downloadHls,
          )
        ) {
          return
        }

        const { requests, gifDownloadFormat, force } = parsed.output

        manager
          .enqueueBatch(requests, { gifDownloadFormat, force })
          .then(sendResponse)
          .catch(() => sendResponse([]))

        return true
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

      if (type === VISIBILITY_MESSAGES.captureReply) {
        const tab = sender.tab
        const tabId = tab?.id

        if (
          sender.id !== browser.runtime.id
          || sender.frameId !== 0
          || !tab
          || tab.incognito
          || tabId === undefined
          || !isXUrl(sender.url)
        ) {
          return
        }

        const parsed = v.safeParse(
          v.strictObject({
            type: v.literal(VISIBILITY_MESSAGES.captureReply),
            check: CheckSchema,
          }),
          message,
        )

        if (
          !parsed.success
          || parsed.output.check.kind !== 'thread'
          || extractPostIdFromUrl(sender.url) !== parsed.output.check.target
        ) {
          return
        }

        updateRecovery(tab.windowId, {
          check: parsed.output.check,
          tabId,
          at: Date.now(),
        })
          .then(() => sendResponse(true))
          .catch(() => sendResponse(false))

        return true
      }

      if (type === VISIBILITY_MESSAGES.open) {
        const popup = sender.url === popupUrl

        if (
          sender.id !== browser.runtime.id
          || (!popup && (!sender.tab || !isXUrl(sender.url)))
          || !v.is(
            v.strictObject({ type: v.literal(VISIBILITY_MESSAGES.open) }),
            message,
          )
        ) {
          return
        }

        // Only pass a browser-issued tab ID. Profile data stays in the source tab.
        const source = popup
          ? browser.tabs
              .query({ active: true, currentWindow: true })
              .then(([tab]) => (isXUrl(tab?.url) ? tab?.id : undefined))
          : Promise.resolve(sender.tab?.id)

        source
          .then(id =>
            browser.tabs.create({
              url:
                browser.runtime.getURL('/visibility.html')
                + (id === undefined ? '' : `#${id}`),
            }),
          )
          .then(() => sendResponse(true))
          .catch(() => sendResponse(false))

        return true
      }

      if (type === RELATIONSHIP_MESSAGES.updateRelationships) {
        if (
          sender.id !== browser.runtime.id
          || !sender.tab
          || sender.tab.incognito
          || !isXUrl(sender.url)
        ) {
          return
        }

        const update = v.safeParse(UpdateSchema, message)

        if (!update.success) {
          return
        }

        saveRelationships(update.output)
          .then(() => sendResponse(true))
          .catch(() => sendResponse(false))

        return true
      }

      if (
        isString(type)
        && type.startsWith('visits-')
        && type !== HISTORY_MESSAGES.changed
      ) {
        handleHistory(message, sender, manager.getHistorySnapshot)
          .then(sendResponse)
          .catch(() => sendResponse(null))

        return true
      }

      if (
        isString(type)
        && (type === ARCHIVE_MESSAGES.open || type.startsWith('archive-'))
      ) {
        archive.handleArchiveMessage(message, sender).then(sendResponse)

        return true
      }

      if (!isPopupOrContentRequestType(type)) {
        if (type === FILE_JOB_MESSAGES.imageAccessGranted) {
          const tabId = sender.tab?.id

          if (
            sender.id !== browser.runtime.id
            || sender.url !== getImageAccessPageUrl()
            || isUndefined(tabId)
            || !v.is(
              v.strictObject({
                type: v.literal(FILE_JOB_MESSAGES.imageAccessGranted),
              }),
              message,
            )
          ) {
            sendResponse({ ok: false, error: 'invalidSender' })

            return
          }

          manager
            .handleImageAccessGranted(tabId)
            .then(ok => sendResponse({ ok }))
            .catch(() => sendResponse({ ok: false }))

          return true
        }

        const file = v.safeParse(FileTaskMessageSchema, message)

        if (file.success) {
          const tabId = sender.tab?.id

          if (
            sender.id !== browser.runtime.id
            || isUndefined(tabId)
            || sender.url !== getGifPageUrl()
          ) {
            sendResponse({ ok: false, error: 'invalidSender' })

            return
          }

          const task = file.output
          const result =
            task.type === FILE_JOB_MESSAGES.releaseGifPage
              ? manager.bindGifPage(tabId, task.pageId, true)
              : task.type === FILE_JOB_MESSAGES.readyFileTask
                ? manager.markGifReady({
                    id: task.id,
                    tabId,
                    pageId: task.pageId,
                    retry: task.retry,
                  })
                : manager.updateTask({
                    id: task.id,
                    tabId,
                    update: task.update,
                    format: 'gif',
                    pageId: task.pageId,
                  })

          result
            .then(ok => sendResponse({ ok }))
            .catch(() => sendResponse({ ok: false }))

          return true
        }

        const task = v.safeParse(HlsTaskMessageSchema, message)

        if (task.success) {
          const tabId = sender.tab?.id
          const id = Number(sender.url?.split('#queue/')[1])

          if (
            sender.id !== browser.runtime.id
            || isUndefined(tabId)
            || !Number.isSafeInteger(id)
            || id >= 0
            || sender.url !== getReplayQueueUrl(id)
          ) {
            sendResponse({ ok: false, error: 'invalidSender' })

            return
          }

          const payload = task.output

          async function handleTask(owner: number) {
            if (payload.type === REPLAY_MESSAGES.updateHlsJob) {
              return {
                ok: await manager.updateTask({
                  id,
                  tabId: owner,
                  update: payload.update,
                }),
              }
            }

            const job = await manager.claimHls({ id, tabId: owner })

            if (!job) {
              return {
                ok: false,
              }
            }

            const video = await (
              job.broadcastId
                ? readCapturedReplay(job.sourceTabId, job.broadcastId)
                : readCapturedVideo(job.sourceTabId, job.request)
            ).catch(() => undefined)

            if (!video) {
              await manager.updateTask({
                id,
                tabId: owner,
                update: {
                  state: 'interrupted',
                  error: 'sourceUnavailable',
                },
              })

              return {
                ok: false,
              }
            }

            return {
              ok: true,
              job: {
                video,
                quality: job.request.quality,
                rendition: job.request.rendition,
                filenameTemplate: job.filenameTemplate,
                directory: job.directory,
                saveAs: job.saveAs,
              },
            }
          }

          handleTask(tabId)
            .then(sendResponse)
            .catch(() => sendResponse({ ok: false }))

          return true
        }

        if (v.is(GetHlsVideoRequestSchema, message)) {
          const [url, route, extra] = sender.url?.split('#', 3) ?? []
          const [, tabId, postId, index, mediaId] =
            route?.match(/^video\/(\d{1,10})\/(\d+)\/(\d+)\/([\w-]+)$/) ?? []
          const identity = v.safeParse(HlsVideoIdentitySchema, {
            postId,
            mediaIndex: Number(index),
            mediaId,
          })

          if (
            sender.id !== browser.runtime.id
            || url !== replayPageUrl
            || !tabId
            || !isUndefined(extra)
            || !identity.success
          ) {
            sendResponse({ ok: false, error: 'invalidSender' })

            return
          }

          readCapturedVideo(Number(tabId), identity.output)
            .then(video =>
              sendResponse(video ? { ok: true, video } : { ok: false }),
            )
            .catch(() => sendResponse({ ok: false }))

          return true
        }

        if (v.is(GetBroadcastReplayRequestSchema, message)) {
          const [url, route] = sender.url?.split('#', 2) ?? []
          const [, tabId, broadcastId] =
            route?.match(/^(\d{1,10})\/([\w-]+)$/) ?? []

          if (
            sender.id !== browser.runtime.id
            || url !== replayPageUrl
            || !tabId
            || !isBroadcastId(broadcastId)
          ) {
            sendResponse({ ok: false, error: 'invalidSender' })

            return
          }

          readCapturedReplay(Number(tabId), broadcastId)
            .then(replay =>
              sendResponse(replay ? { ok: true, replay } : { ok: false }),
            )
            .catch(() => sendResponse({ ok: false }))

          return true
        }

        const lookup = v.safeParse(GetFileJobRequestSchema, message)

        if (!lookup.success) {
          return
        }

        const tabId = sender.tab?.id

        if (
          sender.id !== browser.runtime.id
          || sender.url !== getGifPageUrl()
          || isUndefined(tabId)
        ) {
          sendResponse({ ok: false, error: 'invalidSender' })

          return
        }

        const key = `gifJob:${tabId}`

        browser.storage.session
          .get(key)
          .then(async items => {
            const job = v.safeParse(FileJobSchema, items[key])

            if (!job.success) {
              sendResponse({ ok: false })

              return
            }

            await manager.bindGifPage(tabId, lookup.output.pageId)
            sendResponse({ ok: true, job: job.output })
          })
          .catch(() => sendResponse({ ok: false }))

        return true
      }

      if (!isAllowedSender(sender, browser.runtime.id, popupUrl)) {
        sendResponse({
          ok: false,
          error: 'invalidSender',
        })

        return
      }

      const schema = popupAndContentSchemas[type]

      /**
       * Validates a trusted sender's message payload and dispatches the requested operation.
       *
       * @returns The operation response or an invalid-request result.
       * @throws When a manager operation fails; the outer listener converts it to an error response.
       */
      async function handleMessage() {
        const parsed = v.safeParse(schema, message)

        if (!parsed.success) {
          return {
            ok: false,
            error: 'invalidRequest',
          }
        }

        const request = parsed.output
        const isPopup = sender.url === popupUrl

        async function getSourceTabId() {
          const sourceTab = isPopup
            ? (
                await browser.tabs.query({ active: true, currentWindow: true })
              )[0]
            : sender.tab

          if (isXUrl(isPopup ? sourceTab?.url : sender.url)) {
            return sourceTab?.id
          }
        }

        if (request.type === REPLAY_MESSAGES.getHlsChoices) {
          const tabId = await getSourceTabId()
          const video = isUndefined(tabId)
            ? undefined
            : await readCapturedVideo(tabId, request)

          return video ? inspectHlsChoices(video.playlist) : []
        }

        if (request.type === NOTE_MESSAGES.openProfileNote) {
          const tabId = await getSourceTabId()

          if (isUndefined(tabId) || sender.tab?.incognito) {
            return {
              ok: false,
            }
          }

          await browser.tabs.create({
            url: `${browser.runtime.getURL('/options.html')}#notes/${tabId}/${request.author}`,
          })

          return {
            ok: true,
          }
        }

        if (request.type === PREFERENCE_MESSAGES.openSettings) {
          if (request.section) {
            await browser.tabs.create({
              url:
                request.section === 'changelog'
                  ? browser.runtime.getURL('/changelog.html')
                  : `${browser.runtime.getURL('/options.html')}#${request.section}`,
            })
          } else {
            await browser.runtime.openOptionsPage()
          }

          return {
            ok: true,
          }
        }

        if (
          request.type === REPLAY_MESSAGES.openBroadcastReplay
          || request.type === REPLAY_MESSAGES.openHlsVideo
        ) {
          const tabId = await getSourceTabId()

          if (isUndefined(tabId)) {
            return {
              ok: false,
              error: 'invalidRequest',
            }
          }

          const isVideo = request.type === REPLAY_MESSAGES.openHlsVideo
          const source = await (
            isVideo
              ? readCapturedVideo(tabId, request)
              : readCapturedReplay(tabId, request.broadcastId)
          ).catch(() => undefined)

          if (!source) {
            return {
              ok: false,
              error: 'invalidRequest',
            }
          }

          const route = isVideo
            ? `video/${tabId}/${request.postId}/${request.mediaIndex}/${request.mediaId}`
            : `${tabId}/${request.broadcastId}`

          await browser.tabs.create({ url: `${replayPageUrl}#${route}` })

          return {
            ok: true,
          }
        }

        if (request.type === DOWNLOAD_MESSAGES.getDownloads) {
          return {
            ok: true,
            downloads: await manager.list(request.postId),
          }
        }

        if (request.type === DOWNLOAD_MESSAGES.clearDownloads) {
          return {
            ok: true,
            removed: await manager.clearHistory(
              request.ids,
              request.includeLegacy,
            ),
          }
        }

        if (
          request.type === DOWNLOAD_MESSAGES.downloadAction
          && request.action !== 'retry'
        ) {
          return manager.performAction(request.downloadId, request.action)
        }

        const onReserved = await createHistoryReservationHandler(
          sender,
          request.type === DOWNLOAD_MESSAGES.downloadAction
            ? request.downloadId
            : undefined,
        ).catch(() => undefined)

        if (request.type === DOWNLOAD_MESSAGES.downloadAction) {
          const source = await manager.findRetrySource(request.downloadId)

          if (source) {
            const tabId = await getSourceTabId()

            if (source.type === FILE_JOB_MESSAGES.fileTask) {
              const result = isUndefined(tabId)
                ? undefined
                : await browser.tabs
                    .sendMessage(
                      tabId,
                      { type: CAPTURE_MESSAGES.getPageVideos },
                      { frameId: 0 },
                    )
                    .catch(() => undefined)
              const original = resolveFileRetry(source, result)

              if (!original) {
                return {
                  ok: false,
                  error: 'sourceUnavailable',
                }
              }

              return manager.retryFile(request.downloadId, original, onReserved)
            }

            if (
              !isUndefined(tabId)
              && (await (
                source.type === 'replay'
                  ? readCapturedReplay(tabId, source.broadcastId)
                  : readCapturedVideo(tabId, source)
              ).catch(() => undefined))
            ) {
              return manager.performAction(request.downloadId, request.action, {
                retryTabId: tabId,
                onReserved,
              })
            }
          }

          return manager.performAction(request.downloadId, request.action, {
            onReserved,
          })
        }

        const { force, ...submission } = request

        const needsTab =
          submission.type === DOWNLOAD_MESSAGES.downloadVideos
            ? submission.requests.some(
                item => item.type === DOWNLOAD_MESSAGES.downloadHls,
              )
            : submission.type === DOWNLOAD_MESSAGES.downloadHls
        const sourceTabId = needsTab ? await getSourceTabId() : undefined

        if (submission.type === DOWNLOAD_MESSAGES.downloadVideos) {
          return {
            ok: true,
            results: await manager.enqueueBatch(submission.requests, {
              force,
              onReserved,
              sourceTabId,
            }),
          }
        }

        return manager.enqueueDownload(submission, {
          force,
          sourceTabId,
          onReserved,
        })
      }

      handleMessage()
        .then(sendResponse)
        .catch(error =>
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : 'actionFailed',
          }),
        )

      return true
    },
  )

  browser.commands.onCommand.addListener(async command => {
    if (command !== 'toggleExtension') {
      return
    }

    const [tab] = await browser.tabs.query({
      active: true,
      currentWindow: true,
    })

    if (isUndefined(tab?.id) || !isXUrl(tab.url)) {
      return
    }

    try {
      await browser.tabs.sendMessage(tab.id, {
        type: CAPTURE_MESSAGES.togglePanel,
      })
    } catch {
      // An already-open tab needs a refresh after installation.
    }
  })

  browser.runtime.onInstalled.addListener(
    async ({ reason, previousVersion }) => {
      try {
        if (reason === 'update') {
          await scheduleSourceExpiry()
          await restoreRecoveryAlarms().catch(() => undefined)
        }

        if (reason === 'install') {
          await browser.tabs.create({
            url: browser.runtime.getURL('/welcome.html'),
          })

          return
        }

        if (
          reason !== 'update'
          || import.meta.env.DEV
          || previousVersion === browser.runtime.getManifest().version
        ) {
          return
        }

        await browser.tabs.create({
          url: browser.runtime.getURL('/changelog.html'),
        })
      } catch (error) {
        log.warn('Could not open the extension introduction page', error)
      }
    },
  )
})
