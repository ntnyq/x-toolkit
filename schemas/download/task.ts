import * as v from 'valibot'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { IMAGE_SIZES } from '~/utils/video/images'

const CountSchema = v.pipe(SafeIntegerSchema, v.minValue(0))

export const ImageSizeSchema = v.picklist(IMAGE_SIZES)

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
    savedId: v.optional(CountSchema),
  }),
  v.object({
    state: v.literal('interrupted'),
    error: v.pipe(v.string(), v.maxLength(1024)),
  }),
  v.object({ state: v.literal('cancelled') }),
])

export type TaskUpdate = v.InferOutput<typeof TaskUpdateSchema>
