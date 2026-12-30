import { noop } from '@ntnyq/utils'
import { DOWNLOAD_PHASES } from '~/features/downloads/constants'
import { buildFilename } from '~/features/preferences/utils/filename'
import { saveBlob } from '~/utils/download/saveBlob'
import { ReplayStorageError } from '~/utils/replay/errors'
import {
  computeReplayStorageBudget,
  isReplayQuotaError,
} from '~/utils/replay/storage'
import { assembleReplay } from './assembleReplay'
import { stageReplay } from './stageReplay'
import type { DownloadSaveOptions } from '~/features/downloads'
import type { HlsSource } from '~/schemas/replay/video'
import type { ReplaySelectionOptions } from '~/utils/replay/playlist'
import type { ReplayFetchingProgress } from './stageReplay'

/**
 * Lock name and OPFS directory shared by all replay task pages.
 */
const REPLAY_WORKSPACE_NAME = 'broadcast-replay'

/**
 * Progress reported to the replay task page.
 */
export type ReplayProgress =
  | {
      phase:
        | typeof DOWNLOAD_PHASES.waiting
        | typeof DOWNLOAD_PHASES.validating
        | typeof DOWNLOAD_PHASES.assembling
        | typeof DOWNLOAD_PHASES.saving
    }
  | ReplayFetchingProgress

interface ReplayDownloadOptions
  extends DownloadSaveOptions, ReplaySelectionOptions {
  /**
   * Cancels the task and its active operations.
   */
  signal: AbortSignal
  /**
   * Reports phase changes and media segment counts.
   *
   * @param progress - Current replay phase or segment download counts.
   */
  onProgress: (progress: ReplayProgress) => void
}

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
 * @param options - Rendition selection, save settings, cancellation, and progress reporting.
 * @returns The filename, size in bytes, and browser download ID when available.
 * @throws {ReplayStorageError} When temporary storage is unavailable or insufficient.
 * @throws When the task is aborted or a playlist, media, or save operation fails.
 */
export async function downloadReplay(
  source: HlsSource,
  options: ReplayDownloadOptions,
) {
  const {
    quality,
    filenameTemplate,
    saveAs,
    directory = '',
    signal,
    onProgress,
    retry,
    rendition,
  } = options

  onProgress({ phase: DOWNLOAD_PHASES.waiting })

  return navigator.locks.request(
    REPLAY_WORKSPACE_NAME,
    { signal },
    async () => {
      signal.throwIfAborted()
      onProgress({ phase: DOWNLOAD_PHASES.validating })
      const root = await navigator.storage.getDirectory()

      // A previously closed or crashed task page may have left temporary files.
      await removeTemporaryFiles(root)

      try {
        const inputBudgetBytes = await readStorageBudget()

        if (!inputBudgetBytes) {
          throw new ReplayStorageError()
        }

        const workspace = await root.getDirectoryHandle(REPLAY_WORKSPACE_NAME, {
          create: true,
        })

        const { video, audio, audioRequired, variant, stagedBytes } =
          await stageReplay(source.playlist, workspace, {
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

        onProgress({ phase: DOWNLOAD_PHASES.assembling })
        const result = await assembleReplay(video, {
          audio,
          directory: workspace,
          signal,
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
            filenameTemplate,
            { dimensions: variant },
          )

          onProgress({ phase: DOWNLOAD_PHASES.saving })
          const saved = await saveBlob(result.file, {
            filename: directory + filename,
            saveAs,
            signal,
          })

          return {
            filename: saved?.filename ?? filename,
            ...(saved?.savedPath ? { savedPath: saved.savedPath } : {}),
            ...(saved ? { savedId: saved.id } : {}),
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
