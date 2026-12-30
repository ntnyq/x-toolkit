import type { DownloadState } from './types'

/**
 * Commands accepted by the background download manager.
 */
export const DOWNLOAD_ACTIONS = {
  /**
   * Stop a pending or active transfer.
   */
  cancel: 'cancel',
  /**
   * Suspend a transfer.
   */
  pause: 'pause',
  /**
   * Continue a paused transfer.
   */
  resume: 'resume',
  /**
   * Queue another attempt.
   */
  retry: 'retry',
} as const

/**
 * States shared by the download queue and its history.
 */
export const DOWNLOAD_STATES = {
  /**
   * Cancelled by the user.
   */
  cancelled: 'cancelled',
  /**
   * Transfer finished successfully.
   */
  complete: 'complete',
  /**
   * Transfer in progress.
   */
  inProgress: 'in_progress',
  /**
   * Stopped before completion.
   */
  interrupted: 'interrupted',
  /**
   * The saved file or browser record is unavailable.
   */
  missing: 'missing',
  /**
   * Suspended by the user.
   */
  paused: 'paused',
  /**
   * Waiting for a transfer slot.
   */
  queued: 'queued',
} as const

/**
 * Transfers that still occupy a queue or history slot.
 */
export const ACTIVE_DOWNLOAD_STATES: readonly DownloadState[] = [
  DOWNLOAD_STATES.queued,
  DOWNLOAD_STATES.inProgress,
  DOWNLOAD_STATES.paused,
]

/**
 * Maximum number of distinct media items accepted in one download request.
 */
export const MAX_DOWNLOAD_BATCH_SIZE = 100

/**
 * Maximum completed, interrupted, cancelled, or missing records retained in history.
 */
export const MAX_TERMINAL_RECORDS = 200

/**
 * Maximum unfinished downloads retained by the queue.
 */
export const MAX_OUTSTANDING_DOWNLOADS = 1000

/**
 * Interval in milliseconds between download progress refreshes.
 */
export const DOWNLOAD_REFRESH_INTERVAL_MS = 1000

/**
 * Translation keys for every browser or extension download state.
 */
export const DOWNLOAD_STATE_LABELS: Record<
  DownloadState,
  | 'download.state.queued'
  | 'download.state.downloading'
  | 'download.state.paused'
  | 'download.state.complete'
  | 'download.state.interrupted'
  | 'download.state.cancelled'
  | 'download.state.missing'
> = {
  [DOWNLOAD_STATES.cancelled]: 'download.state.cancelled',
  [DOWNLOAD_STATES.complete]: 'download.state.complete',
  [DOWNLOAD_STATES.inProgress]: 'download.state.downloading',
  [DOWNLOAD_STATES.interrupted]: 'download.state.interrupted',
  [DOWNLOAD_STATES.missing]: 'download.state.missing',
  [DOWNLOAD_STATES.paused]: 'download.state.paused',
  [DOWNLOAD_STATES.queued]: 'download.state.queued',
}

/**
 * Queue history groups HLS and MP4 transfers under the same video filter.
 */
export const HISTORY_MEDIA_TYPES = {
  /**
   * Include every transfer.
   */
  all: 'all',
  /**
   * Converted GIF files.
   */
  gif: 'gif',
  /**
   * Photos and poster images.
   */
  image: 'image',
  /**
   * Direct video downloads and HLS transfers.
   */
  video: 'video',
} as const

/**
 * History filter choices in display order, including the unfiltered view.
 */
export const HISTORY_TYPES = [
  HISTORY_MEDIA_TYPES.all,
  HISTORY_MEDIA_TYPES.video,
  HISTORY_MEDIA_TYPES.image,
  HISTORY_MEDIA_TYPES.gif,
] as const

/**
 * Progress phases accepted from replay and file conversion pages.
 */
export const DOWNLOAD_PHASES = {
  /**
   * Combining staged tracks.
   */
  assembling: 'assembling',
  /**
   * Loading segments or frames.
   */
  fetching: 'fetching',
  /**
   * Waiting for access to the media host.
   */
  permission: 'permission',
  /**
   * Saving the completed file.
   */
  saving: 'saving',
  /**
   * Checking source media.
   */
  validating: 'validating',
  /**
   * Waiting for a workspace.
   */
  waiting: 'waiting',
} as const

/**
 * Outcome of submitting a download request.
 */
export const SUBMISSION_RESULTS = {
  /**
   * Another matching request needs confirmation.
   */
  duplicate: 'duplicate',
  /**
   * The submission failed.
   */
  failed: 'failed',
  /**
   * The queue accepted the request.
   */
  queued: 'queued',
} as const

/**
 * Previous attempts eligible for another download without explicit overwrite.
 */
export const RETRYABLE_DOWNLOAD_STATES: ReadonlySet<DownloadState> = new Set([
  DOWNLOAD_STATES.cancelled,
  DOWNLOAD_STATES.interrupted,
  DOWNLOAD_STATES.missing,
])
