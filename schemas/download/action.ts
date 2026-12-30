import * as v from 'valibot'
import { DOWNLOAD_ACTIONS } from '~/features/downloads/constants'
import { PostIdSchema } from '~/schemas/shared/identity'
import { ForceSchema } from '~/schemas/shared/message'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'
import { DOWNLOAD_MESSAGES } from './messageTypes'

/**
 * Operations supported by the background download manager.
 */
export const DownloadActionSchema = v.picklist(Object.values(DOWNLOAD_ACTIONS))

/**
 * Target a queued or native download by its signed integer ID.
 */
export const DownloadActionRequestSchema = v.pipe(
  RecordSchema,
  v.object({
    type: v.literal(DOWNLOAD_MESSAGES.downloadAction),
    force: ForceSchema,
    action: DownloadActionSchema,
    downloadId: SafeIntegerSchema,
  }),
)

/**
 * Omitting the post filter requests all extension-owned downloads.
 */
export const GetDownloadsRequestSchema = v.pipe(
  RecordSchema,
  v.object({
    type: v.literal(DOWNLOAD_MESSAGES.getDownloads),
    force: ForceSchema,
    postId: v.optional(PostIdSchema),
  }),
)

/**
 * An omitted list selects all terminal records. An empty list selects none.
 */
export const ClearDownloadsRequestSchema = v.pipe(
  RecordSchema,
  v.object({
    type: v.literal(DOWNLOAD_MESSAGES.clearDownloads),
    force: ForceSchema,
    includeLegacy: v.exactOptional(v.boolean()),
    ids: v.optional(v.array(SafeIntegerSchema)),
  }),
)
