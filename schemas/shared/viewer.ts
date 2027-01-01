import * as v from 'valibot'
import { AuthorSchema, UserIdSchema } from './identity'

/**
 * The account operating X, independent of the author being viewed.
 */
export const ViewerSchema = v.strictObject({
  viewerId: UserIdSchema,
  handle: AuthorSchema,
})

/**
 * Verified account identity for a single X document.
 */
export type Viewer = v.InferOutput<typeof ViewerSchema>
