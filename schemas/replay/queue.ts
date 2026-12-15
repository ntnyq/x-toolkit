import * as v from 'valibot'
import { MAX_VIDEO_VARIANTS } from '~/constants/video'
import { VideoVariantSchema } from '~/schemas/media/variant'
import {
  FilenameTemplateSchema,
  QualityPreferenceSchema,
} from '~/schemas/preference/download'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { HlsVideoIdentitySchema, HlsVideoSchema } from './video'

const CountSchema = v.pipe(SafeIntegerSchema, v.minValue(0))

/** Only public rendition metadata crosses the selection boundary. */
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
  video: HlsVideoSchema,
  quality: QualityPreferenceSchema,
  rendition: v.optional(HlsRenditionSchema),
  filenameTemplate: FilenameTemplateSchema,
  saveAs: v.boolean(),
})

export const TaskProgressSchema = v.pipe(
  v.variant('phase', [
    v.object({
      phase: v.picklist([
        'waiting',
        'validating',
        'assembling',
        'saving',
        'permission',
      ]),
    }),
    v.object({
      phase: v.literal('fetching'),
      completed: CountSchema,
      total: CountSchema,
    }),
  ]),
  v.check(
    progress =>
      progress.phase !== 'fetching' || progress.completed <= progress.total,
  ),
)

export const TaskUpdateSchema = v.variant('state', [
  v.object({ state: v.literal('in_progress'), progress: TaskProgressSchema }),
  v.object({
    state: v.literal('complete'),
    filename: v.pipe(v.string(), v.nonEmpty(), v.maxLength(256)),
    bytes: CountSchema,
  }),
  v.object({
    state: v.literal('interrupted'),
    error: v.pipe(v.string(), v.maxLength(1024)),
  }),
  v.object({ state: v.literal('cancelled') }),
])

export const HlsTaskMessageSchema = v.variant('type', [
  v.strictObject({ type: v.literal('claim-hls-job') }),
  v.strictObject({
    type: v.literal('update-hls-job'),
    update: TaskUpdateSchema,
  }),
])

export type TaskUpdate = v.InferOutput<typeof TaskUpdateSchema>
export type HlsJob = v.InferOutput<typeof HlsJobSchema>
