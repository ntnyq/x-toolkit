import { isArray } from '@ntnyq/utils'
import * as v from 'valibot'
import { PostIdSchema } from '~/schemas/shared/identity'
import { MediaIndexSchema } from '~/schemas/shared/media'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * Both individual tasks and entire submissions can fail before dispatch.
 */
const DownloadFailureSchema = v.object({
  ok: v.literal(false),
  error: v.string(),
})

/**
 * Every accepted download has a queue or native ID, including file tasks.
 */
export const EnqueueResultSchema = v.pipe(
  RecordSchema,
  v.variant('ok', [
    v.object({
      ok: v.literal(true),
      downloadId: SafeIntegerSchema,
      conversion: v.optional(v.never()),
    }),
    DownloadFailureSchema,
  ]),
)

/**
 * A single submission and each item in a batch report the same enqueue result.
 */
export const DownloadResponseSchema = EnqueueResultSchema

/**
 * Preserve the identity of malformed results so a broken duplicate still
 * invalidates the other reply for the same request.
 */
export const DownloadBatchResultSchema = v.pipe(
  RecordSchema,
  v.object({
    postId: PostIdSchema,
    mediaIndex: MediaIndexSchema,
    result: v.fallback(v.optional(DownloadResponseSchema), undefined),
  }),
)

/**
 * The submission limit applies to requests. Extra replies must not hide
 * valid results or prevent duplicate detection for a full batch.
 */
export const DownloadBatchResponseSchema = v.pipe(
  RecordSchema,
  v.variant('ok', [
    v.object({
      ok: v.literal(true),
      results: v.custom<unknown[]>(isArray),
    }),
    DownloadFailureSchema,
  ]),
)

/**
 * A malformed progress entry should not hide other tasks in the snapshot.
 */
export const GetDownloadsResponseSchema = v.pipe(
  RecordSchema,
  v.variant('ok', [
    v.object({
      ok: v.literal(true),
      downloads: v.custom<unknown[]>(isArray),
    }),
    DownloadFailureSchema,
  ]),
)

/**
 * Retrying can report a replacement ID. Other actions only acknowledge success.
 */
export const DownloadActionResponseSchema = v.pipe(
  RecordSchema,
  v.variant('ok', [
    v.object({
      ok: v.literal(true),
      downloadId: v.optional(SafeIntegerSchema),
    }),
    DownloadFailureSchema,
  ]),
)

/**
 * Accept a bare acknowledgement or a non-negative count of removed records.
 */
export const ClearDownloadsResponseSchema = v.pipe(
  RecordSchema,
  v.variant('ok', [
    v.object({
      ok: v.literal(true),
      removed: v.optional(v.pipe(SafeIntegerSchema, v.minValue(0))),
    }),
    DownloadFailureSchema,
  ]),
)
