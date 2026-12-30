import * as v from 'valibot'
import {
  ArchiveFileRecordSchema,
  DirectorySchema,
  RelativePathSchema,
} from '~/schemas/archive/model'
import { FilenameTemplateSchema } from '~/schemas/preference/download'
import { FiniteNumberSchema, SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'
import { DOWNLOAD_MESSAGES } from './messageTypes'
import {
  FileTaskIdentitySchema,
  HlsDownloadRequestSchema,
  StoredVideoRequestSchema,
} from './request'
import { DownloadStateSchema } from './status'
import { ImageSizeSchema, TaskProgressSchema } from './task'

/**
 * A stored task needs an ID, a request or file identity and a fallback filename.
 */
const RecordEntries = {
  /**
   * Identifies the requested archive output across tasks for one account.
   */
  archiveKey: v.optional(ArchiveFileRecordSchema.entries.key),
  /**
   * Verified relative path when the saved directory and extension match
   * the suggested archive destination.
   */
  savedPath: v.optional(RelativePathSchema),
  /**
   * Archive submission IDs awaiting the result of this shared download.
   */
  archiveRefs: v.optional(v.array(v.pipe(v.string(), v.uuid()))),
  /**
   * Whether only archive tasks depend on this download.
   */
  archiveOwned: v.optional(v.boolean()),
  directory: v.optional(DirectorySchema),
  broadcastId: v.optional(v.pipe(v.string(), v.regex(/^[\w-]{1,40}$/))),
  /**
   * Browser download ID for a file saved by an extension task.
   */
  savedId: v.optional(SafeIntegerSchema),
  /**
   * Negative queue ID or the browser ID assigned to a direct MP4 download.
   */
  id: SafeIntegerSchema,
  request: v.union([
    StoredVideoRequestSchema,
    HlsDownloadRequestSchema,
    FileTaskIdentitySchema,
  ]),
  /**
   * Source tab that holds the captured HLS playlist.
   */
  sourceTabId: v.optional(SafeIntegerSchema),
  /**
   * Extension tab assigned to process the queued task.
   */
  taskTabId: v.optional(SafeIntegerSchema),
  /**
   * Distinguishes converter documents that reuse the same tab after a reload.
   */
  gifPageId: v.optional(v.pipe(v.string(), v.uuid())),
  claimed: v.optional(v.boolean()),
  filenameTemplate: v.optional(FilenameTemplateSchema),
  progress: v.optional(TaskProgressSchema),
  /**
   * SHA-256 digest of the image URL or GIF identity for duplicate detection.
   */
  fileKey: v.optional(v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))),
  imageSize: v.optional(ImageSizeSchema),
  filename: v.string(),
  /**
   * Original queue ID retained after a native download receives its browser ID.
   */
  queueId: v.optional(v.pipe(SafeIntegerSchema, v.maxValue(-1))),
  state: v.optional(DownloadStateSchema),
  starting: v.optional(v.boolean()),
  startedAt: v.optional(FiniteNumberSchema),
  saveAs: v.optional(v.boolean()),
  bytesReceived: v.optional(FiniteNumberSchema),
  totalBytes: v.optional(FiniteNumberSchema),
  displayFilename: v.optional(v.string()),
  error: v.optional(v.string()),
}

/**
 * Only direct MP4 downloads can replace the negative queue ID with a browser ID.
 */
export const DownloadRecordSchema = v.pipe(
  RecordSchema,
  v.object(RecordEntries),
  v.check(
    record =>
      record.request.type === DOWNLOAD_MESSAGES.downloadVideo || record.id < 0,
  ),
)

/**
 * Recover damaged optional fields independently when reading older snapshots.
 * The manager resolves absent queue IDs and states from the signed task ID.
 */
export const StoredDownloadRecordSchema = v.pipe(
  RecordSchema,
  v.object({
    ...RecordEntries,
    fileKey: v.fallback(RecordEntries.fileKey, undefined),
    imageSize: v.fallback(RecordEntries.imageSize, undefined),
    queueId: v.fallback(RecordEntries.queueId, undefined),
    state: v.fallback(RecordEntries.state, undefined),
    /**
     * Whether the manager was still starting the download when interrupted.
     * @default false
     */
    starting: v.fallback(v.boolean(), false),
    /**
     * Start time in epoch milliseconds, or zero for an unknown start time.
     * @default 0
     */
    startedAt: v.fallback(FiniteNumberSchema, 0),
    /**
     * Whether to prompt for a save location.
     * @default false
     */
    saveAs: v.fallback(v.boolean(), false),
    /**
     * Bytes reported as received in the last stored progress update.
     * @default 0
     */
    bytesReceived: v.fallback(FiniteNumberSchema, 0),
    /**
     * Expected size in bytes. A negative value indicates an unknown size.
     * @default -1
     */
    totalBytes: v.fallback(FiniteNumberSchema, -1),
    displayFilename: v.fallback(RecordEntries.displayFilename, undefined),
    error: v.fallback(RecordEntries.error, undefined),
  }),
  v.check(
    record =>
      record.request.type === DOWNLOAD_MESSAGES.downloadVideo || record.id < 0,
  ),
)
