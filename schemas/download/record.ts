import * as v from 'valibot'
import { FiniteNumberSchema, SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'
import { VideoDownloadRequestSchema } from './request'
import { DownloadStateSchema } from './status'

/**
 * A stored task needs a valid identity, source and fallback filename.
 */
const RecordEntries = {
  id: SafeIntegerSchema,
  request: VideoDownloadRequestSchema,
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
 * Strict shape of an extension-owned MP4 task written by the manager.
 */
export const DownloadRecordSchema = v.pipe(
  RecordSchema,
  v.object(RecordEntries),
)

/**
 * Recover damaged optional fields independently when reading older snapshots.
 * The manager resolves absent queue IDs and states from the signed task ID.
 */
export const StoredDownloadRecordSchema = v.pipe(
  RecordSchema,
  v.object({
    ...RecordEntries,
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
)
