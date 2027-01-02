import { openDB } from 'idb'
import * as v from 'valibot'
import {
  ArchiveFileRecordSchema,
  ArchiveMediaRecordSchema,
  ArchiveTaskSchema,
  StoredArchivePostSchema,
} from '~/schemas/archive/model'
import {
  buildArchiveDirectory,
  getDateBounds,
  projectPost,
} from './archiveFilter'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import type {
  ArchiveFileRecord,
  ArchiveMediaRecord,
  ArchivePost,
  ArchiveTask,
  StoredArchivePost,
} from '~/schemas/archive/model'
import type {
  ArchiveDatabase,
  ArchiveDatabaseSchema,
  ArchiveOutputs,
} from '../types'

/**
 * Opens the archive database and upgrades existing post selection indexes.
 *
 * @param name - Database name, overridable for isolated stores.
 */
export function openArchiveDatabase(name = 'x-toolkit-archive') {
  return openDB<ArchiveDatabaseSchema>(name, 2, {
    async upgrade(db, version, _, tx) {
      if (version === 1) {
        const posts = tx.objectStore('posts')

        posts.createIndex('selected', ['taskId', 'selectedSort'])

        for await (const cursor of posts.iterate()) {
          if (cursor.value.eligible) {
            await cursor.update({
              ...cursor.value,
              selectedSort: cursor.value.sort,
            })
          }
        }

        return
      }

      const tasks = db.createObjectStore('tasks', { keyPath: 'id' })

      tasks.createIndex('updated', 'updated')
      tasks.createIndex('account', 'profile.userId')
      const posts = db.createObjectStore('posts', { keyPath: ['taskId', 'id'] })

      posts.createIndex('selected', ['taskId', 'selectedSort'])
      posts.createIndex('time', ['taskId', 'sort'])
      const media = db.createObjectStore('media', {
        keyPath: ['taskId', 'sort'],
      })

      media.createIndex('status', ['taskId', 'status'])
      media.createIndex('format', ['taskId', 'format'])
      media.createIndex('both', ['taskId', 'status', 'format'])
      media.createIndex('file', 'key')
      media.createIndex('submission', 'submission', { unique: true })
      db.createObjectStore('files', { keyPath: 'key' })
    },
  })
}

/**
 * Bounds compound keys to the string suffixes belonging to one task.
 *
 * @param id - Task ID shared by the compound keys.
 */
const range = (id: string) => IDBKeyRange.bound([id, ''], [id, '\u{FFFF}'])

/**
 * Validates a persisted media record before use or replacement.
 *
 * @param raw - Unvalidated media record read from storage.
 */
export const parseMediaRecord = (raw: unknown) =>
  v.parse(ArchiveMediaRecordSchema, raw)
/**
 * Returns valid task snapshots most recently updated first, skipping invalid records.
 *
 * @param db - Open archive database.
 */
export async function listTasks(db: ArchiveDatabase) {
  return (await db.getAllFromIndex('tasks', 'updated'))
    .reverse()
    .flatMap(value => {
      const task = v.safeParse(ArchiveTaskSchema, value)

      return task.success ? [task.output] : []
    })
}
/**
 * Loads one task by ID and rejects missing or malformed records.
 *
 * @param db - Open archive database.
 * @param id - Task ID to look up.
 */
export async function readTask(db: ArchiveDatabase, id: string) {
  return v.parse(ArchiveTaskSchema, await db.get('tasks', id))
}

/**
 * Updates the task timestamp in place and stores the validated snapshot.
 *
 * @param db - Open archive database.
 * @param task - Snapshot whose update time is refreshed before writing.
 */
export function saveTask(db: ArchiveDatabase, task: ArchiveTask) {
  task.updated = Date.now()

  return db.put('tasks', v.parse(ArchiveTaskSchema, task))
}
/**
 * Moves a media item between status counters and clears obsolete queue metadata.
 *
 * @param task - Owning task whose counters change in place.
 * @param item - Media record in its previous state.
 * @param status - Destination state, with waiting also clearing retry errors.
 */
export function setMediaStatus(
  task: ArchiveTask,
  item: ArchiveMediaRecord,
  status: ArchiveMediaRecord['status'],
) {
  task.counts[item.status]--
  item.status = status
  task.counts[status]++

  if (status !== 'queued') {
    delete item.submission
    delete item.queueId
  }

  if (status === 'waiting') {
    delete item.retryAt
    delete item.error
  }
}
/**
 * Commits item changes, saved file references and task totals atomically.
 *
 * @param db - Open archive database.
 * @param task - Task whose totals must reflect the item changes.
 * @param items - Media records to write in the same transaction.
 * @param invalidReceipts - Remove only receipts still matching the original observation.
 */
export async function commitMediaChanges(
  db: ArchiveDatabase,
  task: ArchiveTask,
  items: ArchiveMediaRecord[],
  invalidReceipts: ArchiveFileRecord[] = [],
) {
  const tx = db.transaction(['tasks', 'media', 'files'], 'readwrite')

  task.updated = Date.now()

  try {
    const files = tx.objectStore('files')

    for (const receipt of invalidReceipts) {
      const current = await files.get(receipt.key)

      if (
        current
        && current.nativeId === receipt.nativeId
        && current.path === receipt.path
        && current.savedAt === receipt.savedAt
      ) {
        await files.delete(receipt.key)
      }
    }

    for (const item of items) {
      if (item.status === 'saved' && item.file) {
        await tx
          .objectStore('files')
          .put(v.parse(ArchiveFileRecordSchema, item.file))
      }

      await tx.objectStore('media').put(parseMediaRecord(item))
    }

    await tx.objectStore('tasks').put(v.parse(ArchiveTaskSchema, task))
    await tx.done
  } catch (error) {
    try {
      tx.abort()
    } catch {
      /* already aborted */
    }

    await tx.done.catch(() => undefined)

    throw error
  }
}

/**
 * Merges one source batch into the task, preserving more complete prior captures.
 *
 * @param db - Archive connection for the atomic metadata update.
 * @param task - Account and mutable scan checkpoint.
 * @param posts - Captured posts, possibly overlapping earlier batches.
 * @param storeSessionSources - Stores temporary sources before opening the write transaction.
 * @returns Already saved outputs eligible for optional retry caching after commit.
 */
export async function ingestArchivePosts(
  db: ArchiveDatabase,
  task: ArchiveTask,
  posts: ArchivePost[],
  storeSessionSources: (rows: ArchiveOutputs) => Promise<void>,
) {
  const bounds = getDateBounds(task.options.scope)
  const captured = posts.filter(post => post.userId === task.profile.userId)
  // Resolve dates before filtering. A partial capture can supply new media
  // for a post dated in this batch or in an earlier one.
  const createdAtById = new Map(
    captured
      .filter(post => post.createdAt)
      .map(post => [post.id, post.createdAt]),
  )
  const rows = await Promise.all(
    captured.map(async post => {
      if (post.createdAt) {
        return projectPost(task, post, bounds)
      }

      const createdAt =
        createdAtById.get(post.id)
        ?? (await db.get('posts', [task.id, post.id]))?.createdAt

      return projectPost(task, { ...post, createdAt }, bounds)
    }),
  )

  const outputs = rows.flatMap(row => row.outputs)
  // Reserve scarce session space for new files before processing a mixed batch.
  const known = new Set<string>()

  if (task.options.skip && outputs.length) {
    const files = db.transaction('files').store

    await Promise.all(
      outputs.map(async ({ item }) => {
        if (await files.getKey(item.key)) {
          known.add(item.key)
        }
      }),
    )
  }

  await storeSessionSources(outputs.filter(({ item }) => !known.has(item.key)))
  const tx = db.transaction(['tasks', 'posts', 'media', 'files'], 'readwrite')
  const store = tx.objectStore('posts')
  const media = tx.objectStore('media')
  const cp = task.checkpoint

  try {
    for (const { post, outputs } of rows) {
      const raw = await store.get([task.id, post.id])
      const old = raw && v.parse(StoredArchivePostSchema, raw)

      if (old) {
        if (
          post.eligible
          && old.text
          && (!post.text
            || (old.completeness === 'full' && post.completeness !== 'full'))
        ) {
          post.text = old.text
          post.completeness = old.completeness
        }

        if (!old.createdAt && post.createdAt) {
          cp.undated--
        }

        // A corrected date changes the primary key of every linked media row.
        // Better post metadata can also remove a post from the selection.
        if (old.sort !== post.sort || (old.eligible && !post.eligible)) {
          const prefix = `${old.sort}:`
          const previous = await media.getAll(
            IDBKeyRange.bound(
              [task.id, prefix],
              [task.id, `${prefix}\u{FFFF}`],
            ),
          )

          for (const raw of previous) {
            const item = parseMediaRecord(raw)

            await media.delete([task.id, item.sort])

            // Preserve active submissions and receipts for files that may be on disk.
            if (
              !post.eligible
              && !['queued', 'saved', 'review'].includes(item.status)
            ) {
              task.counts[item.status]--
              continue
            }

            item.sort = post.sort + item.sort.slice(old.sort.length)

            // Keep paths already handed to the browser or confirmed on disk.
            if (
              task.options.layout === 'month'
              && !item.file
              && item.status !== 'queued'
            ) {
              item.directory = buildArchiveDirectory(task, post, item.format)
            }

            await media.put(item)
          }
        }
      } else {
        cp.position++

        if (!post.createdAt) {
          cp.undated++
        }
      }

      if (post.createdAt) {
        if (
          (!cp.latest || cp.latest < post.createdAt)
          && (task.options.scope.mode !== 'incremental'
            || Date.parse(post.createdAt) < (cp.upper ?? cp.before))
        ) {
          cp.latest = post.createdAt
        }

        if (!cp.earliest || cp.earliest > post.createdAt) {
          cp.earliest = post.createdAt
        }
      }

      cp.selected += Number(post.eligible) - Number(old?.eligible ?? false)
      // IndexedDB skips absent keys, so count and advance only visit matching posts.
      await store.put(
        post.eligible ? { ...post, selectedSort: post.sort } : post,
      )

      for (const { item } of outputs) {
        item.sort = post.sort + item.sort.slice(post.sort.length)
        const existing = await media.get([task.id, item.sort])

        if (existing) {
          const previous = parseMediaRecord(existing)

          // Keep active submissions and replace unchanged sources only when availability improves.
          if (
            previous.status === 'queued'
            || (previous.key === item.key
              && (previous.status !== 'unavailable'
                || item.status !== 'waiting'))
          ) {
            continue
          }

          task.counts[previous.status]--

          if (previous.status === 'saved') {
            task.bytes -= previous.file?.bytes ?? 0
          }
        }

        const file = await tx.objectStore('files').get(item.key)

        if (file && task.options.skip) {
          item.file = v.parse(ArchiveFileRecordSchema, file)
          item.status = 'skipped'
        }

        task.counts[item.status]++
        await media.put(item)
      }
    }

    task.updated = Date.now()
    await tx.objectStore('tasks').put(v.parse(ArchiveTaskSchema, task))
    await tx.done
  } catch (error) {
    try {
      tx.abort()
    } catch {
      /* already aborted */
    }

    await tx.done.catch(() => undefined)

    throw error
  }

  return outputs.filter(({ item }) => known.has(item.key))
}

// Resolve latest only once the unordered page scan has stopped, including text-only posts.
/**
 * Completes the scan and prunes posts outside the latest-post limit from the selection.
 *
 * @param db - Archive connection holding all batches for the scan.
 * @param task - Task whose selection and counters are finalized in place.
 * @param reason - Reason collection ended.
 * @returns Removed media whose session sources can be released after commit.
 */
export async function finishScan(
  db: ArchiveDatabase,
  task: ArchiveTask,
  reason: ArchiveTask['reason'],
) {
  const removed: ArchiveMediaRecord[] = []
  const scope = task.options.scope

  task.scan = 'completed'
  task.reason = reason

  if (scope.mode !== 'latest') {
    await saveTask(db, task)

    return removed
  }

  const tx = db.transaction(['tasks', 'media', 'posts'], 'readwrite')
  let n = 0

  for await (const cursor of tx
    .objectStore('posts')
    .index('time')
    .iterate(range(task.id))) {
    const post = v.parse(StoredArchivePostSchema, cursor.value)

    if (!post.eligible || ++n <= scope.limit) {
      continue
    }

    post.eligible = false
    task.checkpoint.selected--
    delete post.text
    post.completeness = 'none'
    await cursor.update(post)
    const prefix = `${post.sort}:`

    for await (const entry of tx
      .objectStore('media')
      .iterate(
        IDBKeyRange.bound([task.id, prefix], [task.id, `${prefix}\u{FFFF}`]),
      )) {
      const item = parseMediaRecord(entry.value)

      task.counts[item.status]--
      await entry.delete()
      removed.push(item)
    }
  }

  task.updated = Date.now()
  await tx.objectStore('tasks').put(task)
  await tx.done

  return removed
}

/**
 * Maximum number of primary records per archive response.
 */
const ARCHIVE_PAGE_SIZE = 50

/**
 * Reads up to 50 eligible posts or filtered media records at a zero-based offset.
 *
 * @param db - Archive connection for the page and related records.
 * @param query - Chooses the primary collection, filters and optional post previews.
 * @returns Matching total and page rows with related posts or first media items.
 */
export async function readArchivePage(
  db: ArchiveDatabase,
  query: Extract<ArchiveRequest, { type: typeof ARCHIVE_MESSAGES.page }>,
) {
  const { id, status, format, offset } = query
  const tx = db.transaction(['posts', 'media'])
  const store = tx.objectStore('media')
  const filter =
    status && format
      ? store.index('both')
      : status
        ? store.index('status')
        : format
          ? store.index('format')
          : store
  const index = query.posts ? tx.objectStore('posts').index('selected') : filter
  const key = query.posts
    ? range(id)
    : status && format
      ? IDBKeyRange.only([id, status, format])
      : format || status
        ? IDBKeyRange.only([id, format ?? status])
        : range(id)
  const total = await index.count(key)
  const items: ArchiveMediaRecord[] = []
  const posts: StoredArchivePost[] = []

  // Seek from the closer boundary. A short final page starts at the last record
  // in reverse order, even when the offset is not aligned to the page size.
  const count = Math.max(0, Math.min(ARCHIVE_PAGE_SIZE, total - offset))
  const remaining = total - offset - count
  const isReversed = remaining < offset
  const skip = isReversed ? remaining : offset
  let cursor = count
    ? await index.openCursor(key, isReversed ? 'prev' : 'next')
    : null

  if (cursor && skip) {
    cursor = await cursor.advance(skip)
  }

  while (cursor) {
    if (query.posts) {
      posts.push(v.parse(StoredArchivePostSchema, cursor.value))
    } else {
      items.push(parseMediaRecord(cursor.value))
    }

    if (items.length + posts.length === count) {
      break
    }

    cursor = await cursor.continue()
  }

  // Resolve related records in the same order as the displayed page.
  if (isReversed) {
    items.reverse()
    posts.reverse()
  }

  // Fetch one cover per post after pagination to keep text-only posts in the page.
  if (query.posts && query.previews) {
    for (const post of posts) {
      const prefix = `${post.sort}:`
      const [first] = await store.getAll(
        IDBKeyRange.bound([id, prefix], [id, `${prefix}\u{FFFF}`]),
        1,
      )

      if (first) {
        items.push(parseMediaRecord(first))
      }
    }
  }

  for (const postId of new Set(
    query.posts ? [] : items.map(item => item.postId),
  )) {
    posts.push(
      v.parse(
        StoredArchivePostSchema,
        await tx.objectStore('posts').get([id, postId]),
      ),
    )
  }

  return {
    items,
    posts,
    total,
  }
}

/**
 * Deletes task data and drops file metadata only after its last reference is removed.
 *
 * @param db - Open archive database.
 * @param task - Task whose posts, media and file references should be removed.
 */
export async function removeTask(db: ArchiveDatabase, task: ArchiveTask) {
  const tx = db.transaction(['tasks', 'posts', 'media', 'files'], 'readwrite')
  const media = tx.objectStore('media')

  for await (const cursor of media.iterate(range(task.id))) {
    const item = parseMediaRecord(cursor.value)

    await cursor.delete()

    if (!(await media.index('file').count(item.key))) {
      await tx.objectStore('files').delete(item.key)
    }
  }

  await tx.objectStore('posts').delete(range(task.id))
  await tx.objectStore('tasks').delete(task.id)
  await tx.done
}

/**
 * Updates waiting or excluded rows together after validating the entire selection.
 *
 * @param db - Archive connection for the selection transaction.
 * @param request - Task ID, media sort keys and desired inclusion state.
 */
export async function setPageMediaSelection(
  db: ArchiveDatabase,
  request: Extract<
    ArchiveRequest,
    { type: typeof ARCHIVE_MESSAGES.selectPage }
  >,
) {
  const tx = db.transaction(['tasks', 'media'], 'readwrite')
  const tasks = tx.objectStore('tasks')
  const media = tx.objectStore('media')
  const task = v.parse(ArchiveTaskSchema, await tasks.get(request.id))

  if (
    task.scan !== 'completed'
    || task.download === 'downloading'
    || task.download === 'paused'
  ) {
    throw new Error('invalid')
  }

  const rows = await Promise.all(
    request.sorts.map(sort => media.get([task.id, sort])),
  )
  const items = rows.map(row => {
    if (!row || !['waiting', 'excluded'].includes(row.status)) {
      throw new Error('invalid')
    }

    const item = parseMediaRecord(row)
    const status = request.selected ? 'waiting' : 'excluded'

    if (item.status !== status) {
      setMediaStatus(task, item, status)
    }

    return item
  })

  if (task.counts.waiting) {
    task.download = 'pending'
  }

  task.updated = Date.now()
  const parsed = v.parse(ArchiveTaskSchema, task)

  await Promise.all([
    ...items.map(item => media.put(item)),
    tasks.put(parsed),
    tx.done,
  ])
}

// A manual retry must leave the rest of the selection untouched.
/**
 * Fetches waiting media in index order, restricted to the retry target when set.
 *
 * @param db - Archive connection holding the media index.
 * @param task - Task and optional single-item retry sort key.
 * @param limit - Maximum batch size for normal scheduling.
 */
export async function readWaitingMedia(
  db: ArchiveDatabase,
  task: ArchiveTask,
  limit: number,
) {
  if (task.retrySort) {
    const item = await db.get('media', [task.id, task.retrySort])

    return item?.status === 'waiting' ? [parseMediaRecord(item)] : []
  }

  return (
    await db.getAllFromIndex('media', 'status', [task.id, 'waiting'], limit)
  ).map(parseMediaRecord)
}

/**
 * Ends the current run and leaves any unprocessed selection pending.
 *
 * @param db - Open archive database.
 * @param task - Task whose remaining media determine the final download state.
 */
export async function finishDownloads(db: ArchiveDatabase, task: ArchiveTask) {
  delete task.retrySort
  task.download = task.counts.waiting ? 'pending' : 'completed'
  await saveTask(db, task)
}
