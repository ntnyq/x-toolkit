import { isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser, defineBackground } from '#imports'
import { downloadRecords } from '~/features/downloads/downloadRecords'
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
  GetFileJobRequestSchema,
  matchesFileJobPage,
} from '~/schemas/fileJob/request'
import {
  GetBroadcastReplayRequestSchema,
  OpenBroadcastReplayRequestSchema,
} from '~/schemas/replay/request'
import { ForceSchema } from '~/schemas/shared/message'
import { RecordSchema } from '~/schemas/shared/object'
import { isAllowedSender } from '~/utils/extension/sender'
import { logger } from '~/utils/logger'
import { normalizeBroadcastReplay } from '~/utils/replay/broadcast'
import { isBroadcastId, isXUrl } from '~/utils/video/identity'
import { normalizeVideoUrl } from '~/utils/video/variants'
import { dispatchDownloads } from './dispatchDownloads'
import { createDownloadManager } from './downloadManager'
import type { DownloadRequest } from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'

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
  'open-broadcast-replay-v1': OpenBroadcastReplayRequestSchema,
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

  const manager = createDownloadManager({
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
        browser.storage.session.remove(key),
        browser.tabs.remove(id),
      ])

      throw error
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

        if (request.type === 'open-settings') {
          await browser.runtime.openOptionsPage()

          return {
            ok: true,
          }
        }

        if (request.type === 'open-broadcast-replay-v1') {
          const { broadcastId } = request
          const isPopup = sender.url === popupUrl
          const sourceTab = isPopup
            ? (
                await browser.tabs.query({ active: true, currentWindow: true })
              )[0]
            : sender.tab

          if (
            isUndefined(sourceTab?.id)
            || !isXUrl(isPopup ? sourceTab.url : sender.url)
          ) {
            return {
              ok: false,
              error: 'invalidRequest',
            }
          }

          const replay = await readCapturedReplay(
            sourceTab.id,
            broadcastId,
          ).catch(() => undefined)

          if (!replay) {
            return {
              ok: false,
              error: 'invalidRequest',
            }
          }

          await browser.tabs.create({
            url: `${replayPageUrl}#${sourceTab.id}/${broadcastId}`,
          })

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

        if (request.type === 'download-action') {
          return manager.performAction(request.downloadId, request.action)
        }

        const { force, ...submission } = request

        return dispatchDownloads(
          submission.type === 'download-videos'
            ? submission.requests
            : submission,
          force === true,
          manager,
          openFileJob,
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
