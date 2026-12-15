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
import { HlsVideoIdentitySchema, HlsVideoSchema } from './video'

/**
 * Only public rendition metadata crosses the selection boundary.
 */
export const HlsRenditionSchema = v.strictObject({
  width: VideoVariantSchema.entries.width,
  height: VideoVariantSchema.entries.height,
  bitrate: v.pipe(SafeIntegerSchema, v.minValue(1)),
})

export const HlsChoicesRequestSchema = v.strictObject({
  type: v.literal('get-hls-choices'),
  ...HlsVideoIdentitySchema.entries,
})

export const HlsChoicesSchema = v.pipe(
  v.array(HlsRenditionSchema),
  v.maxLength(MAX_VIDEO_VARIANTS),
)

export const HlsJobSchema = v.object({
  directory: v.optional(DirectorySchema),
  video: v.union([HlsVideoSchema, BroadcastReplaySchema]),
  quality: QualityPreferenceSchema,
  rendition: v.optional(HlsRenditionSchema),
  filenameTemplate: FilenameTemplateSchema,
  saveAs: v.boolean(),
})

export const HlsTaskMessageSchema = v.variant('type', [
  v.strictObject({ type: v.literal('claim-hls-job') }),
  v.strictObject({
    type: v.literal('update-hls-job'),
    update: TaskUpdateSchema,
  }),
])

export type HlsJob = v.InferOutput<typeof HlsJobSchema>
