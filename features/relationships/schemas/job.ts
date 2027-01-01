import * as v from 'valibot'
import { UserIdSchema } from '~/schemas/shared/identity'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { SYNC_STATES } from '../constants/job'
import { SyncPreferencesSchema } from './syncPreferences'

/**
 * Keep lightweight progress separate from the locally stored pages.
 */
export const FollowingJobSchema = v.object({
  count: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  elapsedMs: v.optional(v.pipe(v.number(), v.minValue(0))),
  expectedId: v.optional(UserIdSchema),
  id: v.pipe(v.string(), v.uuid()),
  // Only transient interruptions need a reason in the resume prompt.
  pauseReason: v.optional(v.picklist(['network', 'timeout'])),
  preferences: SyncPreferencesSchema,
  startedAt: v.number(),
  state: v.picklist(Object.values(SYNC_STATES)),
  total: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  viewer: v.optional(ViewerSchema),
  stage: v.optional(
    v.object({
      path: v.string(),
      tabId: v.number(),
      warnAt: v.number(),
    }),
  ),
})

/**
 * Validated progress shared by settings and the toolbar popup.
 */
export type FollowingJob = v.InferOutput<typeof FollowingJobSchema>
