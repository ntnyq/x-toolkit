import { extractPostIdFromUrl } from '~/utils/video/identity'
import { REPLY_SORT_ORDER } from '../constants/automatic'
import type { Check } from './checks'

/**
 * Observe the visible bottom independently from X's pagination evidence.
 * Only the isolated content script can record a scroll for the active tab.
 *
 * @param onBottom - Save a settled scroll even when no further response arrives.
 * @returns Per-document callbacks for validated responses, scrolling and teardown.
 */
export function createReplyScrollTracker(onBottom?: (check: Check) => void) {
  let active: Extract<Check, { kind: 'thread' }> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  /**
   * Cancel pending measurements when the thread or sort changes.
   */
  function cancel() {
    clearTimeout(timer)
    timer = undefined
  }

  /**
   * Wait for X's virtualized list to settle after a scroll or an expansion.
   */
  function onScroll() {
    cancel()
    const check = active
    const sort = check?.updatedSort

    if (!check || !sort || check[sort]?.diagnostics?.scrolled) {
      return
    }

    const href = location.href

    timer = setTimeout(() => {
      timer = undefined
      const info = check[sort]?.diagnostics
      const root = document.scrollingElement

      // Scroll offsets are fractional while element dimensions use whole CSS pixels.
      if (
        !info
        || !root
        || document.hidden
        || href !== location.href
        || extractPostIdFromUrl(href) !== check.target
        || root.scrollTop <= 0
        || root.scrollHeight - root.clientHeight - root.scrollTop > 2
        || document.querySelector('main [role="progressbar"]')
      ) {
        return
      }

      info.scrolled = true
      onBottom?.(check)
    }, 600)
  }

  return {
    onScroll,
    cancel,
    /**
     * Carry the other sort's local observation across response snapshots.
     * A new page must settle at the bottom again before it can qualify.
     *
     * @param check - Validated check shared with both report readers.
     */
    update(check: Check) {
      const previous = active

      active = check.kind === 'thread' ? check : undefined
      const sort = active?.updatedSort
      const isPending = timer !== undefined

      cancel()

      if (!active || !sort) {
        return
      }

      const sameThread =
        previous?.target === active.target
        && previous.viewer?.viewerId === active.viewer?.viewerId
      let shouldRecheck = false

      for (const mode of REPLY_SORT_ORDER) {
        const info = active[mode]?.diagnostics

        if (!info) {
          continue
        }

        delete info.scrolled
        const prior = sameThread && previous?.[mode]

        if (!prior || !prior.diagnostics?.scrolled) {
          continue
        }

        if (mode === sort) {
          shouldRecheck = previous?.updatedSort === sort
        } else if (
          prior.ids.length === active[mode]?.ids.length
          && prior.ids.every((id, index) => active?.[mode]?.ids[index] === id)
        ) {
          info.scrolled = true
        }
      }

      if (
        shouldRecheck
        || (isPending && sameThread && previous?.updatedSort === sort)
      ) {
        onScroll()
      }
    },
  }
}
