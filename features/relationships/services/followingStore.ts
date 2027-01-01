import { openDB } from 'idb'
import * as v from 'valibot'
import { RELATIONSHIP_DIRECTIONS } from '../constants/directory'
import {
  FOLLOW_BACK_HISTORY,
  FOLLOWING_CHANGES,
  HISTORY_LIMIT,
  UNFOLLOW_OUTCOMES,
} from '../constants/following'
import { BatchCheckpointSchema } from '../schemas/batch'
import { FollowingJobSchema } from '../schemas/job'
import { EvidenceSchema } from '../utils/following'
import type { DBSchema } from 'idb'
import type { BatchCheckpoint } from '../schemas/batch'
import type { FollowingJob } from '../schemas/job'
import type {
  FollowBackHistory,
  FollowingChange,
  FollowingSnapshot,
  UnfollowOperation,
} from '../types/following'
import type { FollowingPage, Member } from '../utils/following'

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
  accounts: {
    key: string
    value: Omit<FollowingSnapshot, 'allowed'> & {
      allowed?: FollowingSnapshot['allowed']
    }
  }
  /**
   * Per-target edit IDs survive removals and distinguish later explicit re-additions.
   */
  allowlistEdits: { key: string; value: Record<string, string> }
  /**
   * Local handles and protected target IDs.
   */
  allowlists: { key: string; value: FollowingSnapshot['allowed'] }
  /**
   * One confirmed queue across all viewers.
   */
  batches: { key: string; value: BatchCheckpoint }
  /**
   * Lightweight progress for the single interrupted scan.
   */
  syncJobs: { key: string; value: FollowingJob }
  /**
   * Append native pages in order without rewriting earlier members.
   */
  syncPages: { key: number; value: FollowingPage }
}

/**
 * Open extension-local storage from settings or the background worker.
 * @returns The account database.
 */
async function openFollowing() {
  return openDB<FollowingDatabase>('xtk-following', 5, {
    upgrade(db, oldVersion, _, tx) {
      if (oldVersion < 1) {
        db.createObjectStore('accounts', { keyPath: 'viewerId' })
      }

      if (oldVersion < 2) {
        db.createObjectStore('batches')
      }

      if (oldVersion < 3) {
        db.createObjectStore('syncJobs')
        db.createObjectStore('syncPages', { autoIncrement: true })
      }

      db.createObjectStore('allowlistEdits')

      if (oldVersion >= 4) {
        return
      }

      const lists = db.createObjectStore('allowlists')

      // Keep the cursor and both writes in the upgrade transaction.
      async function migrate() {
        let cursor = await tx.objectStore('accounts').openCursor()

        while (cursor) {
          const { allowed = [], ...snapshot } = cursor.value

          await lists.put(
            [...new Map(allowed.map(item => [item.id, item])).values()],
            snapshot.viewerId,
          )
          await cursor.update(snapshot)
          cursor = await cursor.continue()
        }
      }

      migrate().catch(() => tx.abort())
    },
  })
}

/**
 * A single local slot prevents two confirmed queues from overwriting each other.
 */
const BATCH_KEY = 'active'

/**
 * One scan can run at a time across extension views and accounts.
 */
const SYNC_KEY = 'active'

/**
 * Store each validated group and its visible count in one transaction.
 * @param job - Metadata without browser-session tab identifiers.
 * @param pages - Newly validated pages in native response order.
 */
export async function saveSyncProgress(
  job: FollowingJob,
  pages: FollowingPage[] = [],
) {
  const db = await openFollowing()

  try {
    const tx = db.transaction(['syncJobs', 'syncPages'], 'readwrite')
    const jobs = tx.objectStore('syncJobs')
    const records = tx.objectStore('syncPages')
    const previous = await jobs.get(SYNC_KEY)

    if (previous && previous.id !== job.id) {
      throw new Error('Another scan is pending')
    }

    const metadata = {
      ...job,
      stage: undefined,
      elapsedMs: Math.max(0, Date.now() - job.startedAt),
    }

    await Promise.all([
      jobs.put(metadata, SYNC_KEY),
      ...pages.map(page => records.add(page)),
      tx.done,
    ])
  } finally {
    db.close()
  }
}

/**
 * Load only the progress summary when the extension wakes.
 * @returns Validated progress or undefined when there is no resumable job.
 */
export async function readSyncProgress() {
  const db = await openFollowing()

  try {
    const tx = db.transaction(['syncJobs', 'syncPages'], 'readwrite')
    const jobs = tx.objectStore('syncJobs')
    const saved = await jobs.get(SYNC_KEY)
    const parsed = v.safeParse(FollowingJobSchema, saved)

    if (saved && !parsed.success) {
      await jobs.clear()
      await tx.objectStore('syncPages').clear()
    }

    await tx.done

    return parsed.success ? parsed.output : undefined
  } finally {
    db.close()
  }
}

/**
 * Read saved pages only after the user chooses to continue.
 * @param id - Identifier of the displayed job.
 * @returns Pages to replay through the normal cursor validator.
 */
export async function readSyncPages(id: string) {
  const db = await openFollowing()

  try {
    const tx = db.transaction(['syncJobs', 'syncPages'])

    if ((await tx.objectStore('syncJobs').get(SYNC_KEY))?.id !== id) {
      throw new Error('Missing sync checkpoint')
    }

    const pages = await tx.objectStore('syncPages').getAll()

    return v.parse(v.array(EvidenceSchema), pages)
  } finally {
    db.close()
  }
}

/**
 * Discard only the specified scan on cancellation or failure.
 * @param id - Job to remove.
 */
export async function removeSyncProgress(id: string) {
  const db = await openFollowing()

  try {
    const tx = db.transaction(['syncJobs', 'syncPages'], 'readwrite')
    const jobs = tx.objectStore('syncJobs')

    if ((await jobs.get(SYNC_KEY))?.id === id) {
      await jobs.clear()
      await tx.objectStore('syncPages').clear()
    }

    await tx.done
  } finally {
    db.close()
  }
}

/**
 * Commit the reviewed queue before opening the first profile.
 * @param checkpoint - Validated selection and frozen preferences.
 */
export async function saveBatch(checkpoint: BatchCheckpoint) {
  const db = await openFollowing()

  try {
    await db.add(
      'batches',
      v.parse(BatchCheckpointSchema, checkpoint),
      BATCH_KEY,
    )
  } finally {
    db.close()
  }
}

/**
 * Read a checkpoint without dispatching any native actions.
 * @returns The validated batch, if it is still pending.
 */
export async function readBatch() {
  const db = await openFollowing()

  try {
    const tx = db.transaction('batches', 'readwrite')
    const saved = await tx.store.get(BATCH_KEY)
    const parsed = v.safeParse(BatchCheckpointSchema, saved)

    if (saved && !parsed.success) {
      await tx.store.delete(BATCH_KEY)
    }

    await tx.done

    return parsed.success ? parsed.output : undefined
  } finally {
    db.close()
  }
}

/**
 * Delete only the matching batch so delayed cleanup cannot remove a newer one.
 * @param id - Completed or cancelled batch identifier.
 */
export async function removeBatch(id: string) {
  const db = await openFollowing()

  try {
    const tx = db.transaction('batches', 'readwrite')

    if ((await tx.store.get(BATCH_KEY))?.id === id) {
      await tx.store.delete(BATCH_KEY)
    }

    await tx.done
  } finally {
    db.close()
  }
}

/**
 * Load saved account views, newest first.
 * @returns Available snapshots.
 */
export async function readSnapshots() {
  const db = await openFollowing()

  try {
    const tx = db.transaction(['accounts', 'allowlists'])
    const snapshots = await tx.objectStore('accounts').getAll()

    return Promise.all(
      snapshots
        .sort((a, b) => b.at - a.at)
        .map(async snapshot => ({
          ...snapshot,
          allowed:
            (await tx.objectStore('allowlists').get(snapshot.viewerId)) ?? [],
        })),
    )
  } finally {
    db.close()
  }
}

/**
 * Serialize concurrent whitelist edits and list replacements in IndexedDB.
 * @param viewerId - Account selected in settings.
 * @param change - Completed scan, membership edit or explicit deletion.
 * @param batchId - Advance the confirmed queue atomically with the attempt history.
 * @param options - Distinguish rechecks and known non-submissions from final results.
 * @param options.recheck - Replace an uncertain slot without advancing the prefix.
 * @param options.rollback - Undo a reservation after a confirmed non-submission.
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
  batchId?: string,
  options: { recheck?: boolean; rollback?: boolean } = {},
) {
  const db = await openFollowing()

  try {
    const tx = db.transaction(
      [
        'accounts',
        'batches',
        'syncJobs',
        'syncPages',
        'allowlists',
        'allowlistEdits',
      ],
      'readwrite',
    )
    const accounts = tx.objectStore('accounts')
    const batches = tx.objectStore('batches')
    const lists = tx.objectStore('allowlists')
    const edits = tx.objectStore('allowlistEdits')
    const snapshot = await accounts.get(viewerId)
    const entries = (await lists.get(viewerId)) ?? []
    const old = snapshot && { ...snapshot, allowed: entries }
    // Account deletion and a successful replacement both retire partial data atomically.
    const jobs = tx.objectStore('syncJobs')

    if (
      (!change || 'members' in change)
      && (await jobs.get(SYNC_KEY))?.viewer?.viewerId === viewerId
    ) {
      await jobs.clear()
      await tx.objectStore('syncPages').clear()
    }

    if (!change) {
      await accounts.delete(viewerId)
      await lists.delete(viewerId)
      await edits.delete(viewerId)

      if (
        (await batches.get(BATCH_KEY))?.command.viewer.viewerId === viewerId
      ) {
        await batches.delete(BATCH_KEY)
      }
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
      const allowed = entries.map(({ id, handle }) => ({
        id,
        handle: handles.get(id) ?? handle,
      }))

      const changes = getFollowingChanges(old, change)
      const followBackById = buildFollowBackHistory(old, change)

      await accounts.put({
        viewerId,
        handle: change.handle,
        at: change.at,
        members: change.members,
        ...(Object.keys(followBackById).length ? { followBackById } : {}),
        ...(old?.operations ? { operations: old.operations } : {}),
        ...(changes.length ? { changes } : {}),
      })
      await lists.put(allowed, viewerId)
    } else if ('outcome' in change) {
      if (!old) {
        throw new Error('Account removed')
      }

      if (batchId) {
        const saved = await batches.get(BATCH_KEY)

        const previous = old.operations?.find(
          item => item.token === change.token,
        )

        // A new submission requires its original checkpoint. A response already in flight
        // can still update history after the user cancels and removes the queue.
        if (
          !previous
          && change.outcome === UNFOLLOW_OUTCOMES.unconfirmed
          && saved?.id !== batchId
        ) {
          throw new Error('Unfollow batch missing')
        }

        if (saved?.id === batchId) {
          const { command, outcomes } = saved
          const index = command.targets.findIndex(
            target =>
              target.id === change.id && target.handle === change.handle,
          )

          if (
            command.viewer.viewerId !== viewerId
            || command.at !== old.at
            || index === -1
            || (options.recheck
              ? outcomes[index] !== UNFOLLOW_OUTCOMES.unconfirmed
              : index !== outcomes.length
                && (index !== outcomes.length - 1
                  || !previous
                  || outcomes[index] !== UNFOLLOW_OUTCOMES.unconfirmed))
          ) {
            throw new Error('Unfollow checkpoint mismatch')
          }

          // A pending submission already occupies this position if the worker exits before the reply.
          if (
            options.rollback
            && previous?.outcome === UNFOLLOW_OUTCOMES.unconfirmed
            && change.outcome === UNFOLLOW_OUTCOMES.skipped
          ) {
            // Pausing between the durable reservation and dispatch leaves the target unsubmitted.
            // Rolling back a retry must leave the original uncertainty intact.
            if (!options.recheck) {
              outcomes.pop()
            }
          } else {
            outcomes[index] = change.outcome
            // Persist the delay with both the reservation and its eventual outcome.
            saved.nextAllowedAt =
              Date.now() + command.preferences.intervalSeconds * 1000
          }

          await batches.put(saved, BATCH_KEY)
        }
      }

      old.operations = [
        change,
        ...(old.operations ?? []).filter(item => item.token !== change.token),
      ].slice(0, HISTORY_LIMIT)
      await accounts.put({ ...snapshot!, operations: old.operations })
    } else if (old) {
      const previous = new Set(old.allowed.map(item => item.id))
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

      const versions = (await edits.get(viewerId)) ?? {}

      markChanges(
        versions,
        previous,
        old.allowed.map(item => item.id),
      )
      await edits.put(versions, viewerId)
      await lists.put(old.allowed, viewerId)
    }

    await tx.done
  } finally {
    db.close()
  }
}

/**
 * Assign a new operation ID to each changed target, including removals.
 * @param versions - Last known operation by numeric target ID.
 * @param previous - Membership before this transaction.
 * @param ids - Membership after applying the local edit.
 */
function markChanges(
  versions: Record<string, string>,
  previous: Set<string>,
  ids: string[],
) {
  const next = new Set(ids)

  for (const id of new Set([...previous, ...next])) {
    if (previous.has(id) !== next.has(id)) {
      versions[id] = crypto.randomUUID()
    }
  }
}

/**
 * Return only numeric identities, including lists awaiting their first scan.
 * @returns Membership and operation IDs from the same transaction.
 */
export async function readAllowlistState() {
  const db = await openFollowing()

  try {
    const tx = db.transaction(['allowlists', 'allowlistEdits'])
    const lists = tx.objectStore('allowlists')
    const versions = tx.objectStore('allowlistEdits')
    const [keys, values, editKeys, edits] = await Promise.all([
      lists.getAllKeys(),
      lists.getAll(),
      versions.getAllKeys(),
      versions.getAll(),
    ])

    return {
      edits: Object.fromEntries(
        editKeys.map((id, index) => [id, edits[index]!]),
      ),
      accounts: Object.fromEntries(
        keys.map((key, index) => [
          key,
          values[index]!.map(item => item.id).sort(),
        ]),
      ),
    }
  } finally {
    db.close()
  }
}

/**
 * Compare every reviewed list before writing any, retaining local display names.
 * @param previous - Membership at preview time.
 * @param next - Selected viewer IDs and confirmed membership.
 * @param versions - Expected edits and, for remote merges, resolved operation IDs.
 * @param versions.previous - Per-target operation IDs at preview time.
 * @param versions.next - Resolved IDs, omitted for a local JSON import.
 */
export async function applyAllowlists(
  previous: Record<string, string[]>,
  next: Record<string, string[]>,
  versions?: {
    previous: Record<string, Record<string, string>>
    next?: Record<string, Record<string, string>>
  },
) {
  const db = await openFollowing()

  try {
    const tx = db.transaction(
      ['accounts', 'allowlists', 'allowlistEdits'],
      'readwrite',
    )
    const lists = tx.objectStore('allowlists')
    const edits = tx.objectStore('allowlistEdits')
    const resolved = new Map<string, Record<string, string>>()
    const updates = new Map<string, FollowingSnapshot['allowed']>()

    for (const [viewerId, ids] of Object.entries(next)) {
      const current = await lists.get(viewerId)

      if (
        JSON.stringify(current?.map(item => item.id).sort())
        !== JSON.stringify(previous[viewerId])
      ) {
        throw new Error('stale')
      }

      const currentEdits = (await edits.get(viewerId)) ?? {}
      const expected = versions?.previous[viewerId] ?? {}

      if (
        versions
        && (Object.keys(currentEdits).length !== Object.keys(expected).length
          || Object.entries(currentEdits).some(
            ([id, version]) => expected[id] !== version,
          ))
      ) {
        throw new Error('stale')
      }

      if (!versions?.next) {
        markChanges(currentEdits, new Set(previous[viewerId]), ids)
      }

      resolved.set(
        viewerId,
        versions?.next ? (versions.next[viewerId] ?? {}) : currentEdits,
      )
      const snapshot = await tx.objectStore('accounts').get(viewerId)
      const handles = new Map(
        [...(current ?? []), ...(snapshot?.members ?? [])].map(item => [
          item.id,
          item.handle,
        ]),
      )

      updates.set(
        viewerId,
        ids.map(id => ({
          id,
          handle: handles.get(id) ?? '',
        })),
      )
    }

    await Promise.all(
      [...updates].flatMap(([id, items]) => [
        lists.put(items, id),
        edits.put(resolved.get(id)!, id),
      ]),
    )
    await tx.done
  } finally {
    db.close()
  }
}
