import * as v from 'valibot'
import { FiniteNumberSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * Stored docking edge and coordinates in CSS pixels. Viewport clamping
 * happens when the launcher is restored or the window changes size.
 */
export const FloatingPositionSchema = v.pipe(
  RecordSchema,
  v.object({
    edge: v.picklist(['left', 'right', 'top', 'bottom']),
    x: FiniteNumberSchema,
    y: FiniteNumberSchema,
  }),
)
