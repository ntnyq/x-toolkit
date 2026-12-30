import * as v from 'valibot'
import { MAX_VIDEO_VARIANTS } from '~/constants/video'
import { DirectorySchema } from '~/schemas/archive/model'
import { TaskUpdateSchema } from '~/schemas/download/task'
import { VideoVariantSchema } from '~/schemas/media/variant'
import {
  FilenameTemplateSchema,
  QualityPreferenceSchema,
} from '~/schemas/preference/download'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { BroadcastReplaySchema } from './broadcast'
import { REPLAY_MESSAGES } from './messageTypes'
import { HlsVideoIdentitySchema, HlsVideoSchema } from './video'

/**
 * Only public rendition metadata crosses the selection boundary.
 */
export const HlsRenditionSchema = v.strictObject({
  width: VideoVariantSchema.entries.width,
  height: VideoVariantSchema.entries.height,
  bitrate: v.pipe(SafeIntegerSchema, v.minValue(1)),
})

/**
 * Ask the background to inspect the playlist for a captured post video.
 */
export const HlsChoicesRequestSchema = v.strictObject({
  type: v.literal(REPLAY_MESSAGES.getHlsChoices),
  ...HlsVideoIdentitySchema.entries,
})

/**
 * Renditions offered for manual selection. An empty list leaves automatic
 * quality selection available.
 */
export const HlsChoicesSchema = v.pipe(
  v.array(HlsRenditionSchema),
  v.maxLength(MAX_VIDEO_VARIANTS),
)

/**
 * A claimed job pairs the captured playlist with the queued quality and
 * save settings for a post video or broadcast replay.
 */
export const HlsJobSchema = v.object({
  directory: v.optional(DirectorySchema),
  video: v.union([HlsVideoSchema, BroadcastReplaySchema]),
  quality: QualityPreferenceSchema,
  rendition: v.optional(HlsRenditionSchema),
  filenameTemplate: FilenameTemplateSchema,
  saveAs: v.boolean(),
})

/**
 * The task page claims work or reports progress. The background reads
 * the queue ID from the sender's URL.
 */
export const HlsTaskMessageSchema = v.variant('type', [
  v.strictObject({ type: v.literal(REPLAY_MESSAGES.claimHlsJob) }),
  v.strictObject({
    type: v.literal(REPLAY_MESSAGES.updateHlsJob),
    update: TaskUpdateSchema,
  }),
])

/**
 * Validated source and download settings for the HLS task page.
 */
export type HlsJob = v.InferOutput<typeof HlsJobSchema>
