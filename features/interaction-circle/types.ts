import type { CircleCapturePage } from '~/schemas/interaction-circle/model'
import type { readCircle, recoverCircleRuns } from './utils/repository'
import type { openCircleTab } from './utils/tabLifecycle'
import type { createCircleTabOwnership } from './utils/tabOwnership'

/**
 * Worker-scoped evidence of activation and navigation across cleanup attempts.
 */
export type CircleTabOwnership = ReturnType<typeof createCircleTabOwnership>

/**
 * Local ranking, participant details and source coverage after collection.
 */
type Ranking = Awaited<ReturnType<typeof readCircle>>

/**
 * Active scans publish only their identifier and live source counters.
 */
export type CircleResult =
  | (Partial<Ranking>
      & Pick<Ranking, 'runs'> & {
        activeRunId: string
      })
  | (Ranking & { activeRunId?: undefined })

/**
 * Minimal public identity used for either the owner or a ranked peer.
 */
export type CircleProfile = CircleCapturePage['profiles'][number]

/**
 * Export settings that affect both canvases.
 */
export type CirclePicture = {
  background: 'dark' | 'transparent' | 'white'
  profiles: CircleProfile[]
  caption?: [string, string]
}

/**
 * Identity and navigation history bound to one temporary tab.
 */
export type CircleDocumentBinding = NonNullable<
  Awaited<ReturnType<typeof openCircleTab>>
>['binding']

/**
 * Pending portrait or timeline checkpoint with an assigned browser tab.
 */
export type CleanupTab = Awaited<
  ReturnType<typeof recoverCircleRuns>
>[number] & {
  /**
   * Browser ID used to narrow the lookup before comparing checkpoint keys.
   */
  tabId: number
}
