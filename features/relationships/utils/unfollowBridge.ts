import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { UNFOLLOW_FRAGMENT } from '../constants/sync'
import { UnfollowEvidenceSchema } from './unfollow'
import type { ContentScriptContext } from '#imports'
import type { Viewer } from '~/schemas/browsing-history/model'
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
  const profiles = new Map<string, string>()
  let reviewedButton: HTMLButtonElement | undefined
  let hasOpened = false
  let committedAt = 0
  let result: 'limited' | 'failed' | 'success' | undefined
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
      profiles.set(item.id, item.eligible ? item.handle : '')
    } else if (item.kind === 'success') {
      if (
        committedAt
        && item.at >= committedAt
        && item.id === target
        && !result
      ) {
        result = 'success'
      }
    } else {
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

    if (phase === 'check') {
      return current
    }

    if (!current || id === request.viewer.viewerId) {
      return 'failed'
    }

    if (result) {
      return result
    }

    if (phase === 'result' || !viewer || !profiles.has(id)) {
      return phase === 'commit' ? 'failed' : 'wait'
    }

    if (
      viewer.viewerId !== request.viewer.viewerId
      || viewer.handle !== request.viewer.handle
      || profiles.get(id) !== handle
      || committedAt
    ) {
      return 'failed'
    }

    const confirm = document.querySelectorAll<HTMLButtonElement>(
      '[data-testid="confirmationSheetConfirm"]',
    )

    if (!hasOpened) {
      if (phase !== 'prepare' || confirm.length) {
        return 'failed'
      }

      const buttons = document.querySelectorAll<HTMLButtonElement>(
        `main [data-testid="primaryColumn"] button[data-testid="${id}-unfollow"]`,
      )
      const button = buttons[0]

      if (!button || button.disabled) {
        return 'wait'
      }

      if (
        buttons.length !== 1
        || button.closest('article,[data-testid="UserCell"]')
      ) {
        return 'failed'
      }

      target = id
      hasOpened = true
      button.click()

      return 'wait'
    }

    const button = confirm[0]

    if (!button || button.disabled) {
      return phase === 'commit' ? 'failed' : 'wait'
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
      return 'failed'
    }

    if (phase === 'prepare') {
      reviewedButton = button

      return 'ready'
    }

    // A replaced dialog needs its own review, even if it mentions the same handle.
    if (button !== reviewedButton) {
      return 'failed'
    }

    committedAt = Date.now()
    button.click()

    return 'wait'
  }
}
