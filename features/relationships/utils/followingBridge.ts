import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { SYNC_FRAGMENT } from '../constants/sync'
import { MAX_FOLLOWING_PAGES } from '../constants/syncPreferences'
import { EvidenceSchema, readFollowingTotal } from './following'
import type { ContentScriptContext } from '#imports'
import type { Viewer } from '~/schemas/shared/viewer'
import type { ScrollPreferences } from '../schemas/syncPreferences'
import type { Continuation } from './continuation'

/**
 * Queue native pages until the background manager requests them.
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
  let wake: (() => void) | undefined

  ctx.onInvalidated(() => wake?.())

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
      // Bound queued data when the worker is suspended.
      if (pages.length >= MAX_FOLLOWING_PAGES) {
        hasFailed = true
      } else {
        pages.push(item)
      }

      wake?.()
    }
  })

  /**
   * Confirm the document is still the requested sync destination.
   * @param requested - Expected pathname from the sync manager.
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
    /**
     * Read one navigation stage and drain the pages captured during a scroll.
     * @param requested - Path authorized by the sync manager.
     * @param getViewer - Check the signed-in account again after waiting.
     * @param scroll - Validated timing and distance for this request.
     * @param continuation - Verified transition to a saved cursor after checking the first page.
     * @returns A stage response, or null when the document is no longer available.
     */
    async read(
      requested: string,
      getViewer: (() => Viewer | undefined) | undefined,
      scroll: ScrollPreferences,
      continuation?: Continuation,
    ) {
      const viewer = getViewer?.()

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
        if (wake) {
          return null
        }

        if (
          continuation
          && hasStarted
          && !hasFailed
          && continuation.viewer.viewerId === viewer.viewerId
          && continuation.viewer.handle === viewer.handle
        ) {
          // A string payload also crosses Firefox's isolated-world boundary.
          window.dispatchEvent(
            new CustomEvent(RELATIONSHIP_MESSAGES.continueFollowing, {
              detail: JSON.stringify(continuation),
            }),
          )
        }

        const { adaptive, intervalMs, screens } = scroll
        // Allow one CSS pixel for fractional scroll offsets.
        const atEnd =
          window.scrollY + innerHeight
          >= document.documentElement.scrollHeight - 1

        // Let the worker pace hidden tabs so throttled page timers cannot block a read.
        const deferToSettings = document.hidden

        // Scroll only once per authorized read. Drain any backlog before moving on.
        if (
          hasStarted
          && !hasFailed
          && (scroll.background || !document.hidden)
          && !pages.length
          && (!adaptive || !atEnd)
        ) {
          window.scrollBy(0, Math.ceil(innerHeight * screens))
        }

        if (!deferToSettings && !hasFailed && (!adaptive || !pages.length)) {
          // Recheck the document at the configured interval even when rendering
          // trails the network response and the list still appears exhausted.
          await new Promise<void>(resolve => {
            const finish = () => {
              wake = undefined
              resolve()
            }
            const timer = setTimeout(finish, intervalMs)

            wake = () => {
              if (adaptive || ctx.isInvalid) {
                clearTimeout(timer)
                finish()
              }
            }
          })
        }

        const current = getViewer?.()

        if (ctx.isInvalid || !isCurrent(requested) || !current) {
          return null
        }

        hasStarted ||= pages.length > 0

        return {
          viewer: current,
          deferToSettings,
          pages: hasFailed ? [{ kind: 'failed' }] : pages.splice(0),
        }
      }

      return path === '/home' ? { viewer } : null
    },
  }
}
