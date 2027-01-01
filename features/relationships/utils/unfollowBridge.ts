import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import {
  UNFOLLOW_OUTCOMES,
  UNFOLLOW_PHASES,
  UNFOLLOW_RESULTS,
  UNFOLLOW_SIGNALS,
} from '../constants/following'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { UNFOLLOW_FRAGMENT } from '../constants/sync'
import { UnfollowEvidenceSchema } from './unfollow'
import type { ContentScriptContext } from '#imports'
import type { Viewer } from '~/schemas/shared/viewer'
import type { UnfollowResult } from '../constants/following'
import type { UnfollowRequestSchema } from './unfollow'

/**
 * Observe fresh profile data and native results. Only extension commands can click.
 * @param ctx - Lifetime of the dedicated tab.
 * @returns A single-use controller for a normal X profile document.
 */
export function observeUnfollow(ctx: ContentScriptContext) {
  if (
    globalThis.location?.origin !== 'https://x.com'
    || !location.hash.startsWith(UNFOLLOW_FRAGMENT)
    || browser.extension?.inIncognitoContext
  ) {
    return
  }

  const UnfollowMessageSchema = v.object({
    channel: v.literal(MEDIA_CAPTURE_CHANNEL),
    type: v.literal(RELATIONSHIP_MESSAGES.unfollowEvidence),
    evidence: UnfollowEvidenceSchema,
  })
  // Takeover is permanent even if the tab later returns to the background.
  let detached = !document.hidden

  ctx.addEventListener(document, 'visibilitychange', () => {
    detached ||= !document.hidden
  })

  const profiles = new Map<
    string,
    Extract<v.InferOutput<typeof UnfollowEvidenceSchema>, { kind: 'profile' }>
  >()
  let reviewedButton: HTMLButtonElement | undefined
  let hasOpened = false
  let committedAt = 0
  let result: UnfollowResult | typeof UNFOLLOW_SIGNALS.network | undefined
  let target = ''

  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== location.origin) {
      return
    }

    const parsed = v.safeParse(UnfollowMessageSchema, event.data)

    if (!parsed.success) {
      return
    }

    const item = parsed.output.evidence

    if (item.kind === 'profile') {
      profiles.set(item.id, item)
    } else if (item.kind === UNFOLLOW_RESULTS.success) {
      if (
        committedAt
        && item.at >= committedAt
        && item.id === target
        && !result
      ) {
        result = UNFOLLOW_RESULTS.success
      }
    } else if (!result) {
      result = item.kind
    }
  })

  return (
    request: v.InferOutput<typeof UnfollowRequestSchema>,
    viewer?: Viewer,
  ) => {
    const { phase, id, handle, token } = request
    const current =
      location.href === `https://x.com/${handle}${UNFOLLOW_FRAGMENT}${token}`

    // Keep reading a submitted result without clicking or authorizing cleanup.
    detached ||= !document.hidden

    if (detached && phase !== UNFOLLOW_PHASES.result) {
      return UNFOLLOW_SIGNALS.detached
    }

    if (phase === UNFOLLOW_PHASES.check) {
      return current
    }

    if (!current || id === request.viewer.viewerId) {
      return UNFOLLOW_RESULTS.failed
    }

    if (
      viewer
      && (viewer.viewerId !== request.viewer.viewerId
        || viewer.handle !== request.viewer.handle)
    ) {
      return UNFOLLOW_SIGNALS.viewerChanged
    }

    if (
      result === UNFOLLOW_SIGNALS.network
      || (!result && globalThis.navigator?.onLine === false)
    ) {
      // Only an explicit pre-click refusal can release the durable reservation.
      return phase === UNFOLLOW_PHASES.commit && !committedAt
        ? UNFOLLOW_SIGNALS.offlineBeforeSubmit
        : UNFOLLOW_SIGNALS.network
    }

    if (result) {
      return result
    }

    if (phase === UNFOLLOW_PHASES.result || !viewer || !profiles.has(id)) {
      return phase === UNFOLLOW_PHASES.commit
        ? UNFOLLOW_RESULTS.failed
        : UNFOLLOW_SIGNALS.wait
    }

    const profile = profiles.get(id)

    if (!profile || profile.handle !== handle || committedAt) {
      return UNFOLLOW_RESULTS.failed
    }

    // Never infer an unfollow from a missing button or incomplete relationship data.
    if (profile.following === false || profile.followedBy === true) {
      return UNFOLLOW_OUTCOMES.skipped
    }

    if (
      !profile.eligible
      || profile.following !== true
      || profile.followedBy !== false
    ) {
      return phase === UNFOLLOW_PHASES.prepare
        ? UNFOLLOW_SIGNALS.wait
        : UNFOLLOW_RESULTS.failed
    }

    const confirm = document.querySelectorAll<HTMLButtonElement>(
      '[data-testid="confirmationSheetConfirm"]',
    )

    if (!hasOpened) {
      if (phase !== UNFOLLOW_PHASES.prepare || confirm.length) {
        return UNFOLLOW_RESULTS.failed
      }

      const buttons = document.querySelectorAll<HTMLButtonElement>(
        `main [data-testid="primaryColumn"] button[data-testid="${id}-unfollow"]`,
      )
      const button = buttons[0]

      if (!button || button.disabled) {
        return UNFOLLOW_SIGNALS.wait
      }

      if (
        buttons.length !== 1
        || button.closest('article,[data-testid="UserCell"]')
      ) {
        return UNFOLLOW_RESULTS.failed
      }

      target = id
      hasOpened = true
      button.click()

      return UNFOLLOW_SIGNALS.wait
    }

    const button = confirm[0]

    if (!button || button.disabled) {
      return phase === UNFOLLOW_PHASES.commit
        ? UNFOLLOW_RESULTS.failed
        : UNFOLLOW_SIGNALS.wait
    }

    // Reject unrelated confirmation sheets, including handles with the same prefix.
    const sheet = button.closest(
      '[role="dialog"],[data-testid="confirmationSheetDialog"]',
    )

    if (
      target !== id
      || confirm.length !== 1
      || !sheet?.textContent
        ?.match(/@\w+/g)
        ?.some(value => value.toLowerCase() === `@${handle.toLowerCase()}`)
    ) {
      return UNFOLLOW_RESULTS.failed
    }

    if (phase === UNFOLLOW_PHASES.prepare) {
      reviewedButton = button

      return UNFOLLOW_SIGNALS.ready
    }

    // A replaced dialog needs its own review, even if it mentions the same handle.
    if (button !== reviewedButton) {
      return UNFOLLOW_RESULTS.failed
    }

    committedAt = Date.now()
    button.click()

    return UNFOLLOW_SIGNALS.wait
  }
}
