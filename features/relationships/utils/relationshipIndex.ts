import {
  expireRelationship,
  getRelationshipExpiry,
  mergeRelationship,
} from './model'
import type { Relationship } from './model'

/**
 * Bound per-tab memory during infinite scrolling.
 */
const MAX_TRACKED_USERS = 2000

/**
 * Account-scoped indexes updated in place without touching the page.
 */
interface RelationshipIndex {
  /**
   * Signed-in viewer excluded from relationship badges.
   */
  account: string
  /**
   * Observations ordered by most recent update.
   */
  users: Map<string, Relationship>
  /**
   * Local button changes that must never be persisted.
   */
  hints: Map<string, { following: boolean; at: number }>
  /**
   * Latest visible observation for each normalized handle.
   */
  byHandle: Map<string, Relationship>
}

/**
 * Reconcile account observations, including handle changes and per-field expiry.
 * @param index - Current viewer's data.
 * @param items - Incoming observations, empty on expiry.
 * @param now - Current wall clock in milliseconds.
 * @returns Handles to repaint and the earliest live field deadline, or Infinity.
 */
export function updateRelationshipIndex(
  index: RelationshipIndex,
  items: Relationship[],
  now: number,
) {
  const { account, users, hints, byHandle } = index
  const changed = new Set<string>()

  for (const item of items) {
    if (item.id === account) {
      continue
    }

    const old = users.get(item.id)
    const updated = mergeRelationship(old, item)

    if (old && old.handle !== updated.handle) {
      changed.add(old.handle.toLowerCase())
    }

    users.delete(item.id)
    users.set(item.id, updated)
  }

  // Bound tab memory during infinite scroll.
  while (users.size > MAX_TRACKED_USERS) {
    const oldest = users.values().next().value!

    changed.add(oldest.handle.toLowerCase())
    users.delete(oldest.id)
    hints.delete(oldest.id)
  }

  let expires = Infinity
  const latest = new Map<string, Relationship>()

  for (const [id, item] of users) {
    const live = expireRelationship(item, now)

    if (!live) {
      users.delete(id)
      hints.delete(id)
      continue
    }

    users.set(id, live)
    const handle = live.handle.toLowerCase()
    const hint = hints.get(id)

    if (
      hint
      && (live.following === undefined
        || (live.followingAt ?? live.at) >= hint.at)
    ) {
      hints.delete(id)
    }

    if ((latest.get(handle)?.at ?? 0) <= live.at) {
      latest.set(
        handle,
        hint && hints.has(id) ? { ...live, following: hint.following } : live,
      )
    }

    expires = Math.min(expires, getRelationshipExpiry(live))
  }

  for (const handle of byHandle.keys()) {
    if (!latest.has(handle)) {
      byHandle.delete(handle)
      changed.add(handle)
    }
  }

  for (const [handle, item] of latest) {
    const old = byHandle.get(handle)

    byHandle.set(handle, item)

    if (
      old?.id !== item.id
      || old.followers !== item.followers
      || old.following !== item.following
      || old.followedBy !== item.followedBy
    ) {
      changed.add(handle)
    }
  }

  return {
    changed,
    expires,
  }
}
