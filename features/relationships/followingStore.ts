import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { Member } from './following'

/**
 * Evidence from complete scans within a continuous following period.
 */
export type FollowBackHistory = 'formerlyMutual' | 'neverObserved' | 'unknown'

/**
 * Retain the last successful scan and independent exceptions for each viewer.
 */
export interface FollowingSnapshot extends Viewer {
  /**
   * Time of successful completion in milliseconds.
   */
  at: number
  /**
   * All unique accounts including uncertain relationships.
   */
  members: Member[]
  /**
   * Per-ID evidence independent of change log rotation. Missing IDs have no history.
   */
  followBackById?: Record<string, FollowBackHistory>
  /**
   * Newest detections first. Older snapshots have no history.
   */
  changes?: FollowingChange[]
  /**
   * Native actions remain separate from differences between complete scans.
   */
  operations?: UnfollowOperation[]
  /**
   * Explicit exceptions survive renames and later list changes.
   */
  allowed: Pick<Member, 'id' | 'handle'>[]
}

/**
 * Bounded local history per viewer, independent of the size of the current list.
 */
const HISTORY_LIMIT = 1000

/**
 * A pending entry remains unconfirmed if the settings page closes mid-request.
 */
export interface UnfollowOperation extends Pick<Member, 'id' | 'handle'> {
  /**
   * Unique attempt, reused when recording its final outcome.
   */
  token: string
  /**
   * Attempt time in milliseconds.
   */
  at: number
  /**
   * Only a matching response can confirm success.
   */
  outcome: 'unconfirmed' | 'success' | 'failed' | 'limited' | 'skipped'
}

/**
 * A difference between two complete lists, dated at detection time.
 */
export interface FollowingChange extends Pick<Member, 'id' | 'handle'> {
  /**
   * Completion time of the newer sync in milliseconds.
   */
  at: number
  /**
   * Membership changes and confirmed transitions of the reverse relationship.
   */
  kind: 'added' | 'removed' | 'followedBack' | 'stoppedFollowing'
}

/**
 * Recover positive evidence from older versions without inferring history from silence.
 * @param snapshot - Most recent complete scan for this viewer.
 * @returns Evidence since the last membership change, keyed by stable user ID.
 */
export function getFollowBackHistory(snapshot: FollowingSnapshot) {
  if (snapshot.followBackById) {
    return snapshot.followBackById
  }

  const history: Record<string, FollowBackHistory> = {}

  // Events are newest first. A removal or addition starts a separate observation period.
  for (const { id, kind } of snapshot.changes ?? []) {
    history[id] ??=
      kind === 'stoppedFollowing' || kind === 'followedBack'
        ? 'formerlyMutual'
        : 'unknown'
  }

  return history
}

/**
 * Carry mutual evidence across unknown observations, but require consecutive
 * explicit outgoing observations for the no-follow-back label.
 * @param previous - Prior complete snapshot for the same viewer.
 * @param current - Newly verified list, excluding local history fields.
 * @returns Only evidence for users still followed by this viewer.
 */
function buildFollowBackHistory(
  previous: FollowingSnapshot | undefined,
  current: Pick<FollowingSnapshot, 'at' | 'members'>,
) {
  const history: Record<string, FollowBackHistory> = {}

  if (!previous) {
    return history
  }

  const prior = getFollowBackHistory(previous)
  const members = new Map(previous.members.map(item => [item.id, item.status]))

  for (const { id, status } of current.members) {
    const old = members.get(id)

    if (!old || status === 'mutual') {
      continue
    }

    if (old === 'mutual' || prior[id] === 'formerlyMutual') {
      history[id] = 'formerlyMutual'
    } else if (
      old === 'outgoing'
      && status === 'outgoing'
      && (previous.at < current.at || prior[id] === 'neverObserved')
    ) {
      history[id] = 'neverObserved'
    }
  }

  return history
}

/**
 * Compare by stable ID so changes of handle or ordering create no events.
 * @param previous - Last completed snapshot, absent on the initial baseline.
 * @param current - Successfully validated replacement list.
 * @returns The newest changes followed by earlier history.
 */
function getFollowingChanges(
  previous: undefined | FollowingSnapshot,
  current: Pick<FollowingSnapshot, 'at' | 'members'>,
) {
  if (!previous) {
    return []
  }

  const remaining = new Map(previous.members.map(member => [member.id, member]))
  const changes: FollowingChange[] = []

  for (const { id, handle, status } of current.members) {
    const old = remaining.get(id)

    remaining.delete(id)

    if (!old) {
      changes.push({ id, handle, at: current.at, kind: 'added' })
    } else if (
      old.status !== status
      && old.status !== 'unknown'
      && status !== 'unknown'
    ) {
      changes.push({
        id,
        handle,
        at: current.at,
        kind: status === 'mutual' ? 'followedBack' : 'stoppedFollowing',
      })
    }
  }

  for (const { id, handle } of remaining.values()) {
    changes.push({ id, handle, at: current.at, kind: 'removed' })
  }

  return changes.concat(previous.changes ?? []).slice(0, HISTORY_LIMIT)
}

/**
 * Count the full snapshot before excluding allowlisted IDs from the visible list.
 * @param snapshot - Selected viewer's latest completed sync, if available.
 * @returns Independent direction counts and the remaining non-followers.
 */
export function getFollowingSummary(snapshot?: FollowingSnapshot) {
  const allowed = new Set(snapshot?.allowed.map(item => item.id))
  const counts = { mutual: 0, outgoing: 0, unknown: 0 }
  const visible: Member[] = []

  for (const member of snapshot?.members ?? []) {
    counts[member.status]++

    if (member.status === 'outgoing' && !allowed.has(member.id)) {
      visible.push(member)
    }
  }

  return {
    counts,
    visible,
  }
}

/**
 * One atomic record per signed-in account.
 */
interface FollowingDatabase extends DBSchema {
  /**
   * Viewer ID to latest verified list.
   */
  accounts: { key: string; value: FollowingSnapshot }
}

/**
 * Open extension-local storage only in settings.
 * @returns The account database.
 */
async function openFollowing() {
  return openDB<FollowingDatabase>('xtk-following', 1, {
    upgrade(db) {
      db.createObjectStore('accounts', { keyPath: 'viewerId' })
    },
  })
}

/**
 * Load saved account views, newest first.
 * @returns Available snapshots.
 */
export async function readSnapshots() {
  const db = await openFollowing()

  try {
    return (await db.getAll('accounts')).sort((a, b) => b.at - a.at)
  } finally {
    db.close()
  }
}

/**
 * Serialize concurrent whitelist edits and list replacements in IndexedDB.
 * @param viewerId - Account selected in settings.
 * @param change - Completed scan, membership edit or explicit deletion.
 */
export async function updateSnapshot(
  viewerId: string,
  change:
    | Omit<
        FollowingSnapshot,
        'allowed' | 'changes' | 'operations' | 'followBackById'
      >
    | UnfollowOperation
    | { id: string; allow: boolean }
    | { ids: string[]; allow: boolean }
    | null,
) {
  const db = await openFollowing()

  try {
    const tx = db.transaction('accounts', 'readwrite')
    const old = await tx.store.get(viewerId)

    if (!change) {
      await tx.store.delete(viewerId)
    } else if ('members' in change) {
      if (change.viewerId !== viewerId) {
        throw new Error('Account mismatch')
      }

      // A completed scan can wait for the settings write lock behind a newer scan.
      if (old && change.at < old.at) {
        await tx.done

        return
      }

      const handles = new Map(
        change.members.map(item => [item.id, item.handle]),
      )
      const allowed = (old?.allowed ?? []).map(({ id, handle }) => ({
        id,
        handle: handles.get(id) ?? handle,
      }))

      const changes = getFollowingChanges(old, change)
      const followBackById = buildFollowBackHistory(old, change)

      await tx.store.put({
        viewerId,
        handle: change.handle,
        at: change.at,
        members: change.members,
        ...(Object.keys(followBackById).length ? { followBackById } : {}),
        ...(old?.operations ? { operations: old.operations } : {}),
        allowed,
        ...(changes.length ? { changes } : {}),
      })
    } else if ('outcome' in change) {
      if (!old) {
        throw new Error('Account removed')
      }

      old.operations = [
        change,
        ...(old.operations ?? []).filter(item => item.token !== change.token),
      ].slice(0, HISTORY_LIMIT)
      await tx.store.put(old)
    } else if (old) {
      // Resolve the entire selection against the latest list in the same transaction.
      const ids = new Set('ids' in change ? change.ids : [change.id])

      if (change.allow) {
        for (const item of old.allowed) {
          ids.delete(item.id)
        }

        for (const { id, handle } of old.members) {
          if (ids.has(id)) {
            old.allowed.push({ id, handle })
          }
        }
      } else {
        old.allowed = old.allowed.filter(item => !ids.has(item.id))
      }

      await tx.store.put(old)
    }

    await tx.done
  } finally {
    db.close()
  }
}
