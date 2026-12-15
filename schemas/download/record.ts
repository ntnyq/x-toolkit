import * as v from 'valibot'
import { DirectorySchema } from '~/schemas/archive/model'
import { FilenameTemplateSchema } from '~/schemas/preference/download'
import { FiniteNumberSchema, SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'
import {
  FileTaskIdentitySchema,
  HlsDownloadRequestSchema,
  VideoDownloadRequestSchema,
} from './request'
import { DownloadStateSchema } from './status'
import { ImageSizeSchema, TaskProgressSchema } from './task'

/**
 * A stored task needs a valid identity, source and fallback filename.
 */
const RecordEntries = {
  archiveRefs: v.optional(v.array(v.pipe(v.string(), v.uuid()))),
  archiveOwned: v.optional(v.boolean()),
  directory: v.optional(DirectorySchema),
  broadcastId: v.optional(v.pipe(v.string(), v.regex(/^[\w-]{1,40}$/))),
  savedId: v.optional(SafeIntegerSchema),
  id: SafeIntegerSchema,
  request: v.union([
    VideoDownloadRequestSchema,
    HlsDownloadRequestSchema,
    FileTaskIdentitySchema,
  ]),
  sourceTabId: v.optional(SafeIntegerSchema),
  taskTabId: v.optional(SafeIntegerSchema),
  claimed: v.optional(v.boolean()),
  filenameTemplate: v.optional(FilenameTemplateSchema),
  progress: v.optional(TaskProgressSchema),
  fileKey: v.optional(v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))),
  imageSize: v.optional(ImageSizeSchema),
  filename: v.string(),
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
 * Strict shape of an extension-owned task written by the manager.
 */
export const DownloadRecordSchema = v.pipe(
  RecordSchema,
  v.object(RecordEntries),
  v.check(record => record.request.type === 'download-video' || record.id < 0),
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
    starting: v.fallback(v.boolean(), false),
    startedAt: v.fallback(FiniteNumberSchema, 0),
    saveAs: v.fallback(v.boolean(), false),
    bytesReceived: v.fallback(FiniteNumberSchema, 0),
    totalBytes: v.fallback(FiniteNumberSchema, -1),
    displayFilename: v.fallback(RecordEntries.displayFilename, undefined),
    error: v.fallback(RecordEntries.error, undefined),
  }),
  v.check(record => record.request.type === 'download-video' || record.id < 0),
)
