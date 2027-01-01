import type { DOWNLOAD_STATES } from '~/features/downloads/constants'
import type {
  DownloadRecord,
  HlsDownloadRequest,
} from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { VideoTitlePreferences } from '~/schemas/preference/videoTitle'
import type { fileTasks } from '../fileTasks'

/**
 * Subset of the browser download record used to reconcile an owned task.
 */
export interface NativeDownload {
  /**
   * Number of bytes received by the browser so far.
   */
  bytesReceived: number
  /**
   * Browser download identifier returned by the native downloads API.
   */
  id: number
  /**
   * Expected byte count from the browser; negative values mean unknown.
   */
  totalBytes: number
  /**
   * Native interruption code, including USER_CANCELED for user cancellation.
   */
  error?: string
  /**
   * Native filename, which may include a full path or a user-selected name.
   */
  filename?: string
  /**
   * Whether an otherwise active native transfer is paused.
   */
  paused?: boolean
  /**
   * Native transfer state before paused and cancelled states are derived.
   */
  state:
    | typeof DOWNLOAD_STATES.complete
    | typeof DOWNLOAD_STATES.inProgress
    | typeof DOWNLOAD_STATES.interrupted
}

/**
 * Persistence and browser operations supplied by the background entry point.
 */
export interface DownloadManagerPorts {
  /**
   * Session sources, authorization and execution for photos, covers and converted GIFs.
   */
  files?: typeof fileTasks
  /**
   * Requests cancellation of a native browser download.
   *
   * @param id - Browser download identifier to cancel.
   * @returns A promise resolving when the cancellation request is accepted.
   * @throws When the browser rejects the cancellation.
   */
  cancel: (id: number) => Promise<void>
  /**
   * Pauses a native transfer after ownership has been checked.
   *
   * @param id - Native download ID to pause.
   */
  pause: (id: number) => Promise<void>
  /**
   * Reads the download settings used when a new transfer starts.
   *
   * @returns Preferences normalized by the storage adapter.
   * @throws When reading preferences fails.
   */
  readPreferences: () => Promise<DownloadPreferences>
  /**
   * Reads persisted records for downloads owned by this extension.
   *
   * @returns The unvalidated stored value for normalization by the manager.
   * @throws When reading storage fails.
   */
  readRecords: () => Promise<unknown>
  /**
   * Resumes a paused native transfer after a concurrency slot is available.
   *
   * @param id - Native download ID to resume.
   */
  resume: (id: number) => Promise<void>
  /**
   * Looks up a native browser download by its identifier.
   *
   * @param id - Browser download identifier to search for.
   * @param url - Original URL of the extension-owned transfer.
   * @returns Matching native records, or an empty array if ownership cannot be verified.
   * @throws When the browser search fails.
   */
  search: (id: number, url: string) => Promise<NativeDownload[]>
  /**
   * Replaces the persisted set of extension-owned download records.
   *
   * @param records - Complete snapshot of records to persist.
   * @returns A promise resolving when storage has accepted the snapshot.
   * @throws When writing storage fails.
   */
  writeRecords: (records: DownloadRecord[]) => Promise<void>
  cancelHls?: (id: number) => Promise<void>
  ownsHlsTab?: (owner: TaskOwner) => Promise<boolean>
  /**
   * Optional local policy for ordinary MP4 submissions.
   */
  readVideoTitlePreferences?: () => Promise<VideoTitlePreferences>
  /**
   * Starts a native browser download using the supplied save options.
   *
   * @param options - Validated media URL, filename, conflict policy, and save-dialog setting.
   * @param options.url - Validated HTTPS MP4 URL hosted on video.twimg.com.
   * @param options.filename - Safe MP4 basename requested for the download.
   * @param options.conflictAction - Policy that keeps existing files by choosing a unique name.
   * @param options.saveAs - Whether the browser should prompt for a save location.
   * @returns The browser identifier of the accepted download.
   * @throws When the browser rejects the download or the save dialog is cancelled.
   */
  download: (options: {
    /**
     * Requests a unique filename instead of overwriting an existing file.
     */
    conflictAction: 'uniquify'
    /**
     * Safe MP4 basename requested for the new download.
     */
    filename: string
    /**
     * Whether the browser should prompt for a save location.
     */
    saveAs: boolean
    /**
     * Validated HTTPS MP4 URL on video.twimg.com to download.
     */
    url: string
  }) => Promise<number>
  openHls?: (
    request: HlsDownloadRequest,
    options: { id: number; sourceTabId: number; broadcastId?: string },
  ) => Promise<number>
}

/**
 * Browser tab bound to a replay download.
 */
export interface TaskOwner {
  /**
   * Queue record managed by the task page.
   */
  id: number
  /**
   * Browser tab that owns the task.
   */
  tabId: number
}
