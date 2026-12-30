import { LOCAL_WINDOW_MS, MAX_LOCAL_CHECKS } from '../constants/checks'
import { findLocalTarget, getInitialTarget } from './local'
import { createCheckObserver } from './observe'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { ReplySort } from '../constants/automatic'
import type { Check } from './checks'

/**
 * Accumulate pagination only within the same short-lived document observation.
 * Page cursors remain in the page world and are never persisted.
 *
 * @param manual - Optional fixed target for a manually opened tab.
 * @returns Passive handler for already completed X requests.
 */
export function createPassiveObserver(manual?: Check) {
  const observers = new Map<
    string,
    { started: number; observe: ReturnType<typeof createCheckObserver> }
  >()

  return (
    href: string,
    url: URL | ReplySort,
    payload: unknown,
    sequence: number,
    viewer?: Viewer,
    expansionSequence?: number,
  ) => {
    const target =
      manual
      ?? (typeof url === 'string'
        ? getInitialTarget(href)
        : findLocalTarget(href, url, payload))

    if (!target) {
      return
    }

    const key = `${target.kind}/${target.target}`
    const now = Date.now()
    let entry = observers.get(key)

    if (!entry || now - entry.started >= LOCAL_WINDOW_MS) {
      entry = { started: now, observe: createCheckObserver(target) }
    }

    const result = entry.observe(
      url,
      payload,
      sequence,
      viewer,
      expansionSequence,
    )

    if (result) {
      observers.delete(key)
      observers.set(key, entry)
      const first = observers.keys().next().value

      if (first && observers.size > MAX_LOCAL_CHECKS) {
        observers.delete(first)
      }
    }

    return result
  }
}
