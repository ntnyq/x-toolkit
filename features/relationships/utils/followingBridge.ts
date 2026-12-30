import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { SYNC_FRAGMENT } from '../constants/sync'
import { EvidenceSchema, readFollowingTotal } from './following'
import type { ContentScriptContext } from '#imports'
import type { Viewer } from '~/schemas/browsing-history/model'

/**
 * Queue native pages until the initiating settings page requests them.
 * @param ctx - Current document lifetime.
 * @returns A reader only for dedicated normal-window sync documents.
 */
export function observeFollowing(ctx: ContentScriptContext) {
  if (
    globalThis.location?.origin !== 'https://x.com'
    || location.hash !== SYNC_FRAGMENT
    || browser.extension?.inIncognitoContext
  ) {
    return
  }

  const path = location.pathname
  const pages: v.InferOutput<typeof EvidenceSchema>[] = []
  const totals = new Map<string, number>()
  const FollowingSyncSchema = v.object({
    channel: v.literal(MEDIA_CAPTURE_CHANNEL),
    type: v.literal(RELATIONSHIP_MESSAGES.followingSync),
    evidence: EvidenceSchema,
  })
  let hasFailed = false
  let hasStarted = false

  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== location.origin) {
      return
    }

    const result = v.safeParse(FollowingSyncSchema, event.data)

    if (!result.success) {
      return
    }

    const item = result.output.evidence

    if (item.kind === 'profile') {
      totals.set(item.id, item.total)
    } else if (path.endsWith('/following')) {
      // Bound queued data when the settings tab is suspended.
      if (pages.length >= 20) {
        hasFailed = true
      } else {
        pages.push(item)
      }
    }
  })

  /**
   * Confirm the document is still the requested sync destination.
   * @param requested - Expected pathname from settings.
   * @returns Whether the current tab still belongs to the run.
   */
  function isCurrent(requested: string) {
    return (
      requested === path
      && location.pathname === path
      && location.hash === SYNC_FRAGMENT
    )
  }

  return {
    isCurrent,
    capture(payload: unknown) {
      const item = readFollowingTotal(payload)

      if (item?.kind === 'profile') {
        totals.set(item.id, item.total)
      }
    },
    read(requested: string, viewer?: Viewer) {
      if (!isCurrent(requested) || !viewer) {
        return null
      }

      const profile = `/${viewer.handle}`

      if (path === profile) {
        let total = totals.get(viewer.viewerId)
        // Only accept unabridged numbers from the owner's following link.
        const link = document.querySelector(
          `main a[href="/${viewer.handle}/following" i]`,
        )
        const raw = link?.firstElementChild?.textContent?.trim()

        if (
          total === undefined
          && raw
          && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)
        ) {
          total = Number(raw.replaceAll(',', ''))
        }

        return {
          viewer,
          total,
        }
      }

      if (path === `${profile}/following`) {
        const page = pages.shift()

        hasStarted ||= !!page

        // Scroll only on an authorized poll so closing settings stops the run.
        if (hasStarted && !hasFailed && !document.hidden && !page) {
          window.scrollBy(0, Math.ceil(innerHeight * 0.85))
        }

        return {
          viewer,
          page: hasFailed ? { kind: 'failed' } : page,
        }
      }

      return path === '/home' ? { viewer } : null
    },
  }
}
