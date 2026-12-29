import type * as v from 'valibot'
import type { SampleLimitsSchema } from './utils/automatic'
import type { Check, getViewerComparison } from './utils/checks'
import type { AdvanceSchema } from './utils/controls'
import type { SnapshotSchema } from './utils/profile'
import type { getReplyResult } from './utils/results'

/**
 * One report step. Parent conversations share one document across both orders.
 */
export type Action = v.InferOutput<typeof AdvanceSchema>['action']

/**
 * Profile identity and the existing sample used when the timeline is unavailable.
 */
export type Snapshot = v.InferOutput<typeof SnapshotSchema>

/**
 * Distinguish missing evidence from partial pagination and browser interruptions.
 */
export type Reason =
  | 'identity'
  | 'interrupted'
  | 'limited'
  | 'login'
  | 'noPosts'
  | 'noReplies'
  | 'noSort'
  | 'noSuggestion'
  | 'private'
  | 'stalled'
  | 'timeout'

/**
 * Keep partial observations even if a subsequent page fails.
 */
export type AutomaticReport = {
  /**
   * Step-specific reasons for missing or partial evidence.
   */
  issues: { action: Action; reason: Reason; parent?: string }[]
  /**
   * Requested counts for this run, even if the user edits the form later.
   */
  limits: v.InferOutput<typeof SampleLimitsSchema>
  /**
   * Most recent reply per parent, independent of the search sample size.
   */
  replies: { id: string; parent: string }[]
  /**
   * Latest distinct authored posts used for Latest search.
   */
  samples: Snapshot['signals']['samples']
  /**
   * Both verified orders for the same viewer and parent, including a direct sort retry.
   */
  threads: Extract<Check, { kind: 'thread' }>[]
  /**
   * Latest search and suggestion responses for the target handle.
   */
  search?: Extract<Check, { kind: 'search' }>
}

/**
 * Comparison with another identified viewer, absent when either sort is missing.
 */
export type ViewerComparison = ReturnType<typeof getViewerComparison>

/**
 * Evidence for one sampled reply, shared by local and automatic checks.
 */
export type ReplyResult = ReturnType<typeof getReplyResult>
