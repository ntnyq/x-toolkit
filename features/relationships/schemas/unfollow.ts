import * as v from 'valibot'
import { UNFOLLOW_RANGES } from '../constants/unfollow'

/**
 * Validate integer settings before using them to schedule native actions.
 * @param range - Inclusive minimum and maximum.
 * @returns Numeric validator for one field.
 */
function integerInRange(range: readonly [number, number]) {
  const [min, max] = range

  return v.pipe(v.number(), v.integer(), v.minValue(min), v.maxValue(max))
}

/**
 * A batch uses one validated snapshot of these preferences.
 */
export const UnfollowPreferencesSchema = v.object({
  autoSync: v.boolean(),
  continueOnFailure: v.boolean(),
  intervalSeconds: integerInRange(UNFOLLOW_RANGES.intervalSeconds),
  limit: integerInRange(UNFOLLOW_RANGES.limit),
  loadSeconds: integerInRange(UNFOLLOW_RANGES.loadSeconds),
  resultSeconds: integerInRange(UNFOLLOW_RANGES.resultSeconds),
})

/**
 * Shared settings for the directory, review and execution.
 */
export type UnfollowPreferences = v.InferOutput<
  typeof UnfollowPreferencesSchema
>
