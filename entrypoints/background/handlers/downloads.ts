import { hasOwn, isString, isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_ACTIONS } from '~/features/downloads/constants'
import {
  createImageDownloadRequest,
  createVideoDownloadRequest,
} from '~/features/downloads/utils/requests'
import { NOTE_MESSAGES } from '~/features/notes/constants'
import { PREFERENCE_DESTINATIONS } from '~/features/preferences/constants/sections'
import {
  ClearDownloadsRequestSchema,
  DownloadActionRequestSchema,
  GetDownloadsRequestSchema,
} from '~/schemas/download/action'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { DownloadSubmissionSchema } from '~/schemas/download/request'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { PageMediaSnapshotSchema } from '~/schemas/media/snapshot'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { REPLAY_MESSAGES } from '~/schemas/replay/messageTypes'
import { HlsChoicesRequestSchema } from '~/schemas/replay/queue'
import {
  OpenBroadcastReplayRequestSchema,
  OpenHlsVideoRequestSchema,
} from '~/schemas/replay/request'
import { AuthorSchema } from '~/schemas/shared/identity'
import { ForceSchema } from '~/schemas/shared/message'
import { isAllowedSender } from '~/utils/extension/sender'
import { isXUrl, normalizeMediaId } from '~/utils/video/identity'
import { createHistoryReservationHandler } from '../browsingHistory'
import { inspectHlsChoices } from '../hlsChoices'
import { readCapturedReplay, readCapturedVideo } from './capture'
import type { DownloadRecord } from '~/features/downloads/types'
import type { DownloadManager, MessageContext } from './context'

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

/**
 * @param type - Untrusted message identifier.
 * @returns Whether the popup or content handler owns this request.
 */
export function isPopupOrContentRequestType(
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

  if (source.kind === MEDIA_KINDS.animatedGif) {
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
 * Dispatch popup and content actions after validating the sending surface.
 * @param context - Browser message, original sender and response channel.
 * @param manager - Shared serialized download manager.
 * @returns True only when the response channel must remain open.
 */
export function handleDownloads(
  context: MessageContext & { type: keyof typeof popupAndContentSchemas },
  manager: DownloadManager,
) {
  const { type, message, sender, sendResponse } = context
  const popupUrl = browser.runtime.getURL('/popup.html')
  const replayPageUrl = browser.runtime.getURL('/replay.html')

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
        ? (await browser.tabs.query({ active: true, currentWindow: true }))[0]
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
        removed: await manager.clearHistory(request.ids, request.includeLegacy),
      }
    }

    if (
      request.type === DOWNLOAD_MESSAGES.downloadAction
      && request.action !== DOWNLOAD_ACTIONS.retry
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
}
