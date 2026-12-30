import * as v from 'valibot'
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { RelativePathSchema } from '~/schemas/archive/model'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { IMAGE_SIZES } from '~/utils/video/images'

/**
 * Non-negative safe integer for progress counts, byte sizes and browser IDs.
 */
const CountSchema = v.pipe(SafeIntegerSchema, v.minValue(0))

/**
 * X rendition label for the image actually downloaded after any fallback.
 */
export const ImageSizeSchema = v.picklist(IMAGE_SIZES)

/**
 * Fetching counts HLS segments or GIF frames. Both counts can be zero
 * until the total is known, and completed work cannot exceed that total.
 */
export const TaskProgressSchema = v.pipe(
  v.variant('phase', [
    v.object({
      phase: v.picklist([
        DOWNLOAD_PHASES.waiting,
        DOWNLOAD_PHASES.validating,
        DOWNLOAD_PHASES.assembling,
        DOWNLOAD_PHASES.saving,
        DOWNLOAD_PHASES.permission,
      ]),
    }),
    v.object({
      phase: v.literal(DOWNLOAD_PHASES.fetching),
      completed: CountSchema,
      total: CountSchema,
    }),
  ]),
  v.check(
    progress =>
      progress.phase !== DOWNLOAD_PHASES.fetching
      || progress.completed <= progress.total,
  ),
)

/**
 * An active task reports its phase. Completion includes the filename and
 * byte size, interruption supplies an error, and cancellation needs no details.
 */
export const TaskUpdateSchema = v.variant('state', [
  v.object({
    state: v.literal(DOWNLOAD_STATES.inProgress),
    progress: TaskProgressSchema,
  }),
  v.object({
    state: v.literal(DOWNLOAD_STATES.complete),
    filename: v.pipe(v.string(), v.nonEmpty(), v.maxLength(256)),
    bytes: CountSchema,
    savedId: v.optional(CountSchema),
    savedPath: v.optional(RelativePathSchema),
  }),
  v.object({
    state: v.literal(DOWNLOAD_STATES.interrupted),
    error: v.pipe(v.string(), v.maxLength(1024)),
  }),
  v.object({ state: v.literal(DOWNLOAD_STATES.cancelled) }),
])

/**
 * Progress or terminal result accepted by the background download manager.
 */
export type TaskUpdate = v.InferOutput<typeof TaskUpdateSchema>
