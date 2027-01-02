import { isUndefined } from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { createVideoTitleResolver } from '~/features/video-title/utils/filename'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import type {
  DownloadRecord,
  DownloadRequest,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { QueueAdmissionOptions } from './operations'
import type { DownloadManagerPorts } from './types'

/**
 * Resolve filename preferences once and remove transient title context before matching.
 * @param ports - Preference and task adapters.
 * @param requests - Incoming batch in FIFO order.
 * @param options - Archive and retry overrides.
 * @returns Preferences and a per-request normalizer for this batch.
 */
export async function prepareDownloadBatch(
  ports: DownloadManagerPorts,
  requests: DownloadRequest[],
  options: QueueAdmissionOptions,
) {
  const { archive, retryRecord } = options
  const preferences = {
    ...(await ports.readPreferences()),
    ...archive?.settings,
    ...(options.gifDownloadFormat
      ? { gifDownloadFormat: options.gifDownloadFormat }
      : {}),
  }

  if (retryRecord?.directory) {
    preferences.filenameTemplate =
      retryRecord.filenameTemplate ?? preferences.filenameTemplate
    preferences.saveAs = retryRecord.saveAs ?? preferences.saveAs
  }

  let resolveTitle: ReturnType<typeof createVideoTitleResolver> | undefined

  if (
    !archive
    && !retryRecord
    && requests.some(
      item =>
        item.type === DOWNLOAD_MESSAGES.downloadVideo
        && item.kind !== MEDIA_KINDS.animatedGif
        && item.videoTitleContext,
    )
  ) {
    try {
      const policy = await ports.readVideoTitlePreferences?.()

      if (policy?.enabled) {
        resolveTitle = createVideoTitleResolver(policy)
      }
    } catch {
      // Storage and model failures leave the regular template in effect.
    }
  }

  /**
   * @param submitted - Source request before removal of transient post content.
   * @returns Persistable identity and optional title-derived filename.
   */
  function normalizeRequest(submitted: DownloadRequest) {
    let request = submitted
    let titleFilename: string | undefined

    if (submitted.type === DOWNLOAD_MESSAGES.downloadVideo) {
      // Never retain the post preview in records, file tasks or responses.
      const { videoTitleContext, ...identity } = submitted

      request = identity

      if (
        submitted.kind !== MEDIA_KINDS.animatedGif
        && !retryRecord?.directory
      ) {
        if (
          retryRecord
          && /^[^\\/<>:"|?*\p{Cc}]+\.mp4$/iu.test(retryRecord.filename)
          && !retryRecord.filename.includes('..')
        ) {
          titleFilename = retryRecord.filename
        } else if (videoTitleContext && resolveTitle) {
          try {
            titleFilename = resolveTitle(submitted)?.filename
          } catch {
            // A single malformed post must not interrupt its batch.
          }
        }
      }
    }

    return {
      request,
      titleFilename,
    }
  }

  /**
   * Attach file jobs only after reservation succeeds.
   * @param downloadRecords - Queue including previously waiting permission requests.
   * @param added - Newly admitted records.
   * @param images - Image requests by reserved ID.
   * @param gifs - Conversion requests by reserved ID.
   * @returns Whether the caller must persist task page assignments.
   */
  async function prepareFileTasks(
    downloadRecords: DownloadRecord[],
    added: Set<DownloadRecord>,
    images: Map<number, ImageDownloadRequest>,
    gifs: Map<number, DownloadRequest>,
  ) {
    const files = ports.files

    // Reserve the whole batch in submission order before opening any task surface.
    async function prepareGroup(
      group: Map<number, DownloadRequest>,
      prepare: () => Promise<number | undefined>,
    ) {
      if (!group.size) {
        return
      }

      const tasks = [...added].filter(record => group.has(record.id))

      try {
        const tabId = await prepare()

        for (const task of tasks) {
          task.taskTabId = tabId

          if (group === images && !isUndefined(tabId)) {
            task.progress = { phase: DOWNLOAD_PHASES.permission }
          }
        }
      } catch {
        for (const task of tasks) {
          task.state = DOWNLOAD_STATES.interrupted
          task.error = 'actionFailed'
        }
      }
    }

    if (files && (images.size || gifs.size)) {
      await prepareGroup(images, async () => {
        await files.storeImageRequests(images)

        if (await files.hasImagePermission()) {
          return
        }

        const waiting = downloadRecords.find(
          item =>
            item.request.type === FILE_JOB_MESSAGES.fileTask
            && item.request.kind !== MEDIA_KINDS.animatedGif
            && item.state === DOWNLOAD_STATES.queued
            && item.progress?.phase === DOWNLOAD_PHASES.permission
            && !isUndefined(item.taskTabId),
        )

        return waiting?.taskTabId ?? files.openImageAccessPage()
      })
      await prepareGroup(gifs, () =>
        files.openGifJobPage(
          gifs,
          preferences,
          archive || retryRecord?.directory
            ? [...added]
                .filter(record => gifs.has(record.id))
                .map(record => record.directory ?? '')
            : undefined,
        ),
      )

      return true
    }

    return false
  }

  return {
    preferences,
    normalizeRequest,
    prepareFileTasks,
  }
}
