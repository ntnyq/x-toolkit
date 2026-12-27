import { getAdPostId } from './promoted'
import type { AdMatch } from '~/features/ad-stats/model'

/**
 * Separate review highlighting from the marker that hides ordinary cleanup rows.
 */
export const REVIEW_ATTRIBUTE = 'data-x-toolkit-ad-review'

/**
 * @param report - Sends counts only, never page identities.
 * @returns Reconciliation scoped to the lifetime of this X document.
 */
export function createAdReview(report?: (matches: AdMatch[]) => void) {
  const seen = new Set<string>()
  const anonymous = new WeakMap<Element, AdMatch>()
  const highlighted = new Set<Element>()

  /**
   * Remove stale outlines before a virtualized row is reused.
   */
  function clear() {
    for (const row of highlighted) {
      row.removeAttribute(REVIEW_ATTRIBUTE)
    }

    highlighted.clear()
  }

  /**
   * @param ads - Classified ad rows for the current scan.
   * @param hidden - Other cleanup rules take precedence over review.
   * @param reviewing - Outline ad matches instead of hiding them.
   */
  function reconcile(
    ads: Map<Element, AdMatch>,
    hidden: Set<Element>,
    reviewing: boolean,
  ) {
    const matches: AdMatch[] = []

    for (const row of highlighted) {
      if (!reviewing || !ads.has(row)) {
        row.removeAttribute(REVIEW_ATTRIBUTE)
        highlighted.delete(row)
      }
    }

    for (const [row, match] of ads) {
      if (reviewing) {
        if (row.getAttribute(REVIEW_ATTRIBUTE) !== match) {
          row.setAttribute(REVIEW_ATTRIBUTE, match)
        }

        highlighted.add(row)
        continue
      }

      // A recommendation or the entire sidebar may already be suppressed.
      let parent: Element | null = row

      while (parent && !hidden.has(parent)) {
        parent = parent.parentElement
      }

      if (parent) {
        continue
      }

      hidden.add(row)
      const article = row.querySelector('article')
      const path =
        article?.parentElement?.dataset['href']
        ?? article
          ?.querySelector('a[href*="/status/"] time')
          ?.closest('a')
          ?.getAttribute('href')
      const id = getAdPostId(row) ?? path?.match(/\/status\/(\d+)/)?.[1]

      if (id) {
        if (seen.has(id)) {
          continue
        }

        seen.add(id)

        // Bound memory on long-running tabs while covering backscroll.
        if (seen.size > 5000) {
          seen.delete(seen.values().next().value!)
        }
      } else {
        if (anonymous.get(row) === match) {
          continue
        }

        anonymous.set(row, match)
      }

      matches.push(match)
    }

    // Keep each message within the background schema's batch limit.
    for (let i = 0; i < matches.length; i += 256) {
      report?.(matches.slice(i, i + 256))
    }
  }

  return {
    clear,
    reconcile,
  }
}
