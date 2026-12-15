import { isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser, defineBackground } from '#imports'
import { downloadRecords } from '~/features/downloads/downloadRecords'
import {
  createImageDownloadRequest,
  createVideoDownloadRequest,
} from '~/features/downloads/requests'
import {
  concurrencySetting,
  readDownloadPreferences,
} from '~/features/preferences/downloadPreferences'
import {
  ClearDownloadsRequestSchema,
  DownloadActionRequestSchema,
  GetDownloadsRequestSchema,
} from '~/schemas/download/action'
import { DownloadSubmissionSchema } from '~/schemas/download/request'
import {
  FileJobSchema,
  FileTaskMessageSchema,
  GetFileJobRequestSchema,
  matchesFileJobPage,
} from '~/schemas/fileJob/request'
import { PageMediaSnapshotSchema } from '~/schemas/media/snapshot'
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
import { ForceSchema } from '~/schemas/shared/message'
import { RecordSchema } from '~/schemas/shared/object'
import { isAllowedSender } from '~/utils/extension/sender'
import { logger } from '~/utils/logger'
import { normalizeBroadcastReplay } from '~/utils/replay/broadcast'
import { isBroadcastId, isXUrl, normalizeMediaId } from '~/utils/video/identity'
import { normalizeVideoUrl } from '~/utils/video/variants'
import { dispatchDownloads } from './dispatchDownloads'
import { createDownloadManager } from './downloadManager'
import { inspectHlsChoices } from './hlsChoices'
import type {
  DownloadRecord,
  DownloadRequest,
} from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { HlsVideoIdentity } from '~/schemas/replay/video'

/**
 * Logger for extension lifecycle, runtime messages, and background operations.
 */
const log = logger.withTag('background')

/**
 * Payloads accepted from the popup or an X content script. Tab-bound job
 * lookups have their own sender checks before this dispatch table.
 */
const popupAndContentSchemas = {
  'open-settings': v.object({
    type: v.literal('open-settings'),
    force: ForceSchema,
  }),
  'open-hls-video-v1': OpenHlsVideoRequestSchema,
  'open-broadcast-replay-v1': OpenBroadcastReplayRequestSchema,
  'get-hls-choices': HlsChoicesRequestSchema,
  'download-hls': DownloadSubmissionSchema,
  'download-video': DownloadSubmissionSchema,
  'download-image': DownloadSubmissionSchema,
  'download-videos': DownloadSubmissionSchema,
  'get-downloads': GetDownloadsRequestSchema,
  'clear-downloads': ClearDownloadsRequestSchema,
  'download-action': DownloadActionRequestSchema,
}

function isPopupOrContentRequestType(
  type: unknown,
): type is keyof typeof popupAndContentSchemas {
  return typeof type === 'string' && Object.hasOwn(popupAndContentSchemas, type)
}

/** Rebuild a closed file task only from the same post, position and media kind. */
function resolveFileRetry(
  source: Extract<DownloadRecord['request'], { type: 'file-task' }>,
  result: unknown,
) {
  const snapshot = v.safeParse(PageMediaSnapshotSchema, result)
  const post = snapshot.success
    ? snapshot.output.posts.find(item => item.id === source.postId)
    : undefined
  const media = post?.media[source.mediaIndex - 1]

  if (!post || !media || media.unavailableReason !== undefined) {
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

  return image?.kind === source.kind ? image : undefined
}

/**
 * Registers extension lifecycle handlers and dispatches validated download messages to their task owners.
 */
export default defineBackground(() => {
  async function resumeDownload(id: number) {
    let onChanged:
      | Parameters<typeof browser.downloads.onChanged.addListener>[0]
      | undefined
    const started = new Promise<void>(resolve => {
      onChanged = delta => {
        if (delta.id === id && delta.state?.current === 'in_progress') {
          resolve()
        }
      }

      browser.downloads.onChanged.addListener(onChanged)
    })

    try {
      // Firefox may keep the resume promise pending until the transfer finishes.
      await Promise.race([started, browser.downloads.resume(id)])
    } finally {
      if (onChanged) {
        browser.downloads.onChanged.removeListener(onChanged)
      }
    }
  }

  const queueUrl = (id: number) =>
    `${browser.runtime.getURL('/replay.html')}#queue/${id}`

  const manager = createDownloadManager({
    async fileAction(id, action) {
      const response: unknown = await browser.runtime
        .sendMessage({ type: 'file-task-action', id, action })
        .catch(() => undefined)

      return v.is(v.object({ ok: v.literal(true) }), response)
    },
    async ownsFileTab(tabId, image) {
      return (
        (await browser.tabs.get(tabId).catch(() => undefined))?.url
        === browser.runtime.getURL(image ? '/image.html' : '/gif.html')
      )
    },
    async openHls(id, sourceTabId, request) {
      if (
        !(await readCapturedVideo(sourceTabId, request).catch(() => undefined))
      ) {
        throw new Error('sourceUnavailable')
      }

      const granted = await browser.permissions.contains({
        origins: ['https://video.twimg.com/*'],
      })
      const tab = await browser.tabs.create({
        url: queueUrl(id),
        active: !granted,
      })

      if (tab.id === undefined) {
        throw new Error('actionFailed')
      }

      return tab.id
    },
    async ownsHlsTab(id, tabId) {
      return (
        (await browser.tabs.get(tabId).catch(() => undefined))?.url
        === queueUrl(id)
      )
    },
    async cancelHls(id) {
      await browser.runtime
        .sendMessage({ type: 'cancel-queue-task', id })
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
    writeRecords: records => downloadRecords.setValue(records),
    readPreferences: readDownloadPreferences,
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

  browser.downloads.onChanged.addListener(delta => refreshQueue(delta.id))
  browser.downloads.onErased.addListener(id => refreshQueue(id))
  concurrencySetting.watch(() => refreshQueue())
  refreshQueue()

  const popupUrl = browser.runtime.getURL('/popup.html')
  const replayPageUrl = browser.runtime.getURL('/replay.html')
  const gifPageUrl = browser.runtime.getURL('/gif.html')
  const imagePageUrl = browser.runtime.getURL('/image.html')

  browser.tabs.onRemoved.addListener(tabId => {
    manager
      .releaseTab(tabId)
      .catch(error => log.warn('Could not release tab tasks', error))
    browser.storage.session
      .remove([`gifJob:${tabId}`, `imageJob:${tabId}`])
      .catch(error => {
        log.warn('Could not remove media task', error)
      })
  })

  /**
   * Transfers each group of images or GIFs to its own reloadable task page.
   *
   * @param requests - Validated requests for a single task type.
   * @param preferences - Filename and save-dialog preferences captured for this job.
   */
  async function openFileJob(
    requests: DownloadRequest[],
    preferences: DownloadPreferences,
  ) {
    // Reserve a tab ID so the job is already available when the converter loads.
    const { id } = await browser.tabs.create({
      url: 'about:blank',
      active: false,
    })

    if (isUndefined(id)) {
      throw new Error('actionFailed')
    }

    const isImageJob = requests[0]?.type === 'download-image'
    const key = isImageJob ? `imageJob:${id}` : `gifJob:${id}`

    try {
      await browser.storage.session.set({
        [key]: {
          requests,
          queueIds: await manager.trackFiles(
            id,
            requests,
            preferences.filenameTemplate,
          ),
          filenameTemplate: preferences.filenameTemplate,
          saveAs: preferences.saveAs,
        },
      })
      await browser.tabs.update(id, {
        url: isImageJob ? imagePageUrl : gifPageUrl,
        active: true,
      })
    } catch (error) {
      await Promise.allSettled([
        manager.releaseTab(id),
        browser.storage.session.remove(key),
        browser.tabs.remove(id),
      ])

      throw error
    }
  }

  async function readCapturedVideo(
    tabId: number,
    { postId, mediaIndex, mediaId }: HlsVideoIdentity,
  ) {
    const response: unknown = await browser.tabs.sendMessage(
      tabId,
      { type: 'get-captured-hls-video', postId, mediaIndex, mediaId },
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
      { type: 'get-captured-broadcast-replay', broadcastId },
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

      if (!isPopupOrContentRequestType(type)) {
        const file = v.safeParse(FileTaskMessageSchema, message)

        if (file.success) {
          const tabId = sender.tab?.id

          if (
            sender.id !== browser.runtime.id
            || tabId === undefined
            || (sender.url !== gifPageUrl && sender.url !== imagePageUrl)
          ) {
            sendResponse({ ok: false, error: 'invalidSender' })

            return
          }

          const { id, update, retry } = file.output

          manager
            .updateTask(
              tabId,
              id,
              update,
              sender.url === gifPageUrl ? 'gif' : 'image',
              retry,
            )
            .then(result =>
              sendResponse({
                ok: result === true,
                waiting: result === 'waiting',
              }),
            )
            .catch(() => sendResponse({ ok: false }))

          return true
        }

        const task = v.safeParse(HlsTaskMessageSchema, message)

        if (task.success) {
          const tabId = sender.tab?.id
          const id = Number(sender.url?.split('#queue/')[1])

          if (
            sender.id !== browser.runtime.id
            || tabId === undefined
            || !Number.isSafeInteger(id)
            || id >= 0
            || sender.url !== queueUrl(id)
          ) {
            sendResponse({ ok: false, error: 'invalidSender' })

            return
          }

          const payload = task.output

          async function handleTask(owner: number) {
            if (payload.type === 'update-hls-job') {
              return {
                ok: await manager.updateTask(owner, id, payload.update),
              }
            }

            const job = await manager.claimHls(id, owner)

            if (!job) {
              return {
                ok: false,
              }
            }

            const video = await readCapturedVideo(
              job.sourceTabId,
              job.request,
            ).catch(() => undefined)

            if (!video) {
              await manager.updateTask(owner, id, {
                state: 'interrupted',
                error: 'sourceUnavailable',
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
            || extra !== undefined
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

        if (!v.is(GetFileJobRequestSchema, message)) {
          return
        }

        const tabId = sender.tab?.id
        const isImageJob = type === 'get-image-job'

        if (
          sender.id !== browser.runtime.id
          || sender.url !== (isImageJob ? imagePageUrl : gifPageUrl)
          || isUndefined(tabId)
        ) {
          sendResponse({ ok: false, error: 'invalidSender' })

          return
        }

        const key = isImageJob ? `imageJob:${tabId}` : `gifJob:${tabId}`

        browser.storage.session
          .get(key)
          .then(items => {
            const job = v.safeParse(FileJobSchema, items[key])

            if (!job.success || !matchesFileJobPage(job.output, isImageJob)) {
              sendResponse({ ok: false })

              return
            }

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

        if (request.type === 'get-hls-choices') {
          const tabId = await getSourceTabId()
          const video =
            tabId === undefined
              ? undefined
              : await readCapturedVideo(tabId, request)

          return video ? inspectHlsChoices(video.playlist) : []
        }

        if (request.type === 'open-settings') {
          await browser.runtime.openOptionsPage()

          return {
            ok: true,
          }
        }

        if (
          request.type === 'open-broadcast-replay-v1'
          || request.type === 'open-hls-video-v1'
        ) {
          const tabId = await getSourceTabId()

          if (tabId === undefined) {
            return {
              ok: false,
              error: 'invalidRequest',
            }
          }

          const isVideo = request.type === 'open-hls-video-v1'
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

        if (request.type === 'get-downloads') {
          return {
            ok: true,
            downloads: await manager.list(request.postId),
          }
        }

        if (request.type === 'clear-downloads') {
          return {
            ok: true,
            removed: await manager.clearHistory(request.ids),
          }
        }

        if (request.type === 'download-action' && request.action === 'retry') {
          const source = await manager.retrySource(request.downloadId)

          if (source) {
            const tabId = await getSourceTabId()

            if (source.type === 'file-task') {
              const result =
                tabId === undefined
                  ? undefined
                  : await browser.tabs
                      .sendMessage(
                        tabId,
                        { type: 'get-page-videos' },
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

              await openFileJob([original], await readDownloadPreferences())

              return {
                ok: true,
              }
            }

            if (
              tabId !== undefined
              && (await readCapturedVideo(tabId, source).catch(() => undefined))
            ) {
              return manager.performAction(
                request.downloadId,
                request.action,
                tabId,
              )
            }
          }
        }

        if (request.type === 'download-action') {
          return manager.performAction(request.downloadId, request.action)
        }

        const { force, ...submission } = request

        const needsTab =
          submission.type === 'download-videos'
            ? submission.requests.some(item => item.type === 'download-hls')
            : submission.type === 'download-hls'
        const sourceTabId = needsTab ? await getSourceTabId() : undefined

        return dispatchDownloads(
          submission.type === 'download-videos'
            ? submission.requests
            : submission,
          force === true,
          manager,
          openFileJob,
          sourceTabId,
        )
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
      await browser.tabs.sendMessage(tab.id, { type: 'toggle-panel' })
    } catch {
      // An already-open tab needs a refresh after installation.
    }
  })

  browser.runtime.onInstalled.addListener(
    async ({ reason, previousVersion }) => {
      try {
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
