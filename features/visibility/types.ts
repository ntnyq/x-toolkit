import type * as v from 'valibot'
import type { SnapshotSchema } from './utils/profile'

/**
 * Profile identity and the existing sample used when the timeline is unavailable.
 */
export type Snapshot = v.InferOutput<typeof SnapshotSchema>
