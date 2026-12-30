import { openDB } from 'idb'
import { RELATIONSHIP_DIRECTIONS } from '../constants/directory'
import { FOLLOW_BACK_HISTORY, FOLLOWING_CHANGES } from '../constants/following'
import type { DBSchema } from 'idb'
import type {
  FollowBackHistory,
  FollowingChange,
  FollowingSnapshot,
  UnfollowOperation,
} from '../types/following'
import type { Member } from './following'

/**
 * Bounded local history per viewer, independent of the size of the current list.
 */
const HISTORY_LIMIT = 1000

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
      kind === FOLLOWING_CHANGES.stoppedFollowing
      || kind === FOLLOWING_CHANGES.followedBack
        ? FOLLOW_BACK_HISTORY.formerlyMutual
        : FOLLOW_BACK_HISTORY.unknown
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

    if (!old || status === RELATIONSHIP_DIRECTIONS.mutual) {
      continue
    }

    if (
      old === RELATIONSHIP_DIRECTIONS.mutual
      || prior[id] === FOLLOW_BACK_HISTORY.formerlyMutual
    ) {
      history[id] = FOLLOW_BACK_HISTORY.formerlyMutual
    } else if (
      old === RELATIONSHIP_DIRECTIONS.outgoing
      && status === RELATIONSHIP_DIRECTIONS.outgoing
      && (previous.at < current.at
        || prior[id] === FOLLOW_BACK_HISTORY.neverObserved)
    ) {
      history[id] = FOLLOW_BACK_HISTORY.neverObserved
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
      changes.push({
        id,
        handle,
        at: current.at,
        kind: FOLLOWING_CHANGES.added,
      })
    } else if (
      old.status !== status
      && old.status !== RELATIONSHIP_DIRECTIONS.unknown
      && status !== RELATIONSHIP_DIRECTIONS.unknown
    ) {
      changes.push({
        id,
        handle,
        at: current.at,
        kind:
          status === RELATIONSHIP_DIRECTIONS.mutual
            ? FOLLOWING_CHANGES.followedBack
            : FOLLOWING_CHANGES.stoppedFollowing,
      })
    }
  }

  for (const { id, handle } of remaining.values()) {
    changes.push({
      id,
      handle,
      at: current.at,
      kind: FOLLOWING_CHANGES.removed,
    })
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

    if (
      member.status === RELATIONSHIP_DIRECTIONS.outgoing
      && !allowed.has(member.id)
    ) {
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
