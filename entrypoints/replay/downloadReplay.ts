import { noop } from '@ntnyq/utils'
import { buildFilename } from '~/features/preferences/filename'
import { saveBlob } from '~/utils/download/saveBlob'
import { ReplayStorageError } from '~/utils/replay/errors'
import {
  computeReplayStorageBudget,
  isReplayQuotaError,
} from '~/utils/replay/storage'
import { assembleReplay } from './assembleReplay'
import { stageReplay } from './stageReplay'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { HlsSource } from '~/schemas/replay/video'
import type {
  ReplayQualityPreference,
  ReplayRendition,
  ReplayRenditionRetry,
} from '~/utils/replay/playlist'
import type { ReplayFetchingProgress } from './stageReplay'

/**
 * Lock name and OPFS directory shared by all replay task pages.
 */
const REPLAY_WORKSPACE_NAME = 'broadcast-replay'

/**
 * Progress reported to the replay task page.
 */
export type ReplayProgress =
  | { phase: 'waiting' | 'validating' | 'assembling' | 'saving' }
  | ReplayFetchingProgress

/**
 * Reads the input size budget from the browser's origin storage estimate.
 *
 * @param staged - Whether the estimate already includes the staged media.
 * @returns The input size budget in bytes.
 * @throws {ReplayStorageError} When the estimate is unavailable or invalid.
 */
async function readStorageBudget(staged = false) {
  try {
    return computeReplayStorageBudget(
      await navigator.storage.estimate(),
      staged,
    )
  } catch (error) {
    throw new ReplayStorageError(undefined, { cause: error })
  }
}

/**
 * Removes the replay workspace while the caller holds the exclusive lock.
 *
 * @param root - The root of the origin private file system.
 * @throws When an existing replay workspace cannot be removed.
 */
async function removeTemporaryFiles(root: FileSystemDirectoryHandle) {
  try {
    await root.removeEntry(REPLAY_WORKSPACE_NAME, { recursive: true })
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'NotFoundError') {
      throw error
    }
  }
}

/**
 * Downloads a captured HLS video or replay, assembles an MP4, and saves it through the browser.
 * The exclusive lock protects the temporary files until the native download settles.
 *
 * @param source - Validated media metadata and captured playlist URL.
 * @param quality - Preferred playback quality for rendition selection.
 * @param preferences - Filename template and browser save prompt preferences.
 * @param signal - Signal used to cancel the task and its active operations.
 * @param onProgress - Callback for phase changes and media segment counts.
 * @param retry - Exact alternative rendition to try after a previous failure.
 * @param rendition - Exact quality selected in the media list.
 * @returns A promise that resolves after the browser reports a completed download.
 * @throws {ReplayStorageError} When temporary storage is unavailable or insufficient.
 * @throws When the task is aborted or a playlist, media, or save operation fails.
 */
export async function downloadReplay(
  source: HlsSource,
  quality: ReplayQualityPreference,
  preferences: Pick<DownloadPreferences, 'saveAs' | 'filenameTemplate'>,
  signal: AbortSignal,
  onProgress: (progress: ReplayProgress) => void,
  retry?: ReplayRenditionRetry,
  rendition?: ReplayRendition,
) {
  onProgress({ phase: 'waiting' })

  return navigator.locks.request(
    REPLAY_WORKSPACE_NAME,
    { signal },
    async () => {
      signal.throwIfAborted()
      onProgress({ phase: 'validating' })
      const root = await navigator.storage.getDirectory()

      // A previously closed or crashed task page may have left temporary files.
      await removeTemporaryFiles(root)

      try {
        const inputBudgetBytes = await readStorageBudget()

        if (!inputBudgetBytes) {
          throw new ReplayStorageError()
        }

        const directory = await root.getDirectoryHandle(REPLAY_WORKSPACE_NAME, {
          create: true,
        })

        const { video, audio, audioRequired, variant, stagedBytes } =
          await stageReplay(source.playlist, directory, {
            quality,
            inputBudgetBytes,
            signal,
            onProgress,
            retry,
            rendition,
          })

        const remainingBudgetBytes = await readStorageBudget(true)

        if (stagedBytes > remainingBudgetBytes) {
          throw new ReplayStorageError()
        }

        onProgress({ phase: 'assembling' })
        const result = await assembleReplay(video, audio, directory, signal, {
          audioRequired,
          retry: variant?.retry,
        })

        try {
          const filename = buildFilename(
            'post' in source
              ? {
                  postId: source.post.broadcastId,
                  mediaIndex: 1,
                  author: source.post.author,
                  createdAt: source.post.createdAt,
                }
              : source,
            preferences.filenameTemplate,
            variant,
          )

          onProgress({ phase: 'saving' })
          await saveBlob(result.file, filename, preferences.saveAs, signal)

          return {
            filename,
            bytes: result.file.size,
          }
        } finally {
          await result.dispose().catch(noop)
        }
      } catch (error) {
        if (isReplayQuotaError(error)) {
          throw new ReplayStorageError(undefined, { cause: error })
        }

        throw error
      } finally {
        // Retry leftover cleanup when the next task starts.
        await removeTemporaryFiles(root).catch(noop)
      }
    },
  )
}
