import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { MediaIdSchema, PostIdSchema } from '~/schemas/shared/identity'
import { MediaIndexSchema } from '~/schemas/shared/media'
import { FiniteNumberSchema, SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'
import { ImageSizeSchema, TaskProgressSchema } from './task'

/**
 * States reported by the extension queue and the browser download manager.
 */
export const DownloadStateSchema = v.picklist(Object.values(DOWNLOAD_STATES))

/**
 * One progress entry. Legacy records can start at zero milliseconds and
 * negative byte totals indicate that the browser has no size estimate.
 */
export const DownloadStatusSchema = v.pipe(
  RecordSchema,
  v.object({
    id: SafeIntegerSchema,
    format: v.optional(v.picklist(['hls', 'image', 'gif'])),
    progress: v.optional(TaskProgressSchema),
    imageKind: v.optional(v.picklist([MEDIA_KINDS.photo, MEDIA_KINDS.poster])),
    imageSize: v.optional(ImageSizeSchema),
    postId: PostIdSchema,
    mediaIndex: MediaIndexSchema,
    mediaId: v.optional(MediaIdSchema),
    filename: v.string(),
    state: DownloadStateSchema,
    startedAt: FiniteNumberSchema,
    bytesReceived: FiniteNumberSchema,
    totalBytes: FiniteNumberSchema,
    author: v.optional(v.string()),
    createdAt: v.optional(v.string()),
    error: v.optional(v.string()),
  }),
)
