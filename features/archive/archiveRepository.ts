import { openDB } from 'idb'
import * as v from 'valibot'
import {
  ArchiveFileRecordSchema,
  ArchiveMediaRecordSchema,
  ArchiveTaskSchema,
  StoredArchivePostSchema,
} from '~/schemas/archive/model'
import { dateBounds, projectPost } from './archiveFilter'
import type { DBSchema, IDBPDatabase } from 'idb'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type {
  ArchivePost,
  Media,
  SavedFile,
  StoredPost,
  Task,
} from '~/schemas/archive/model'

interface Database extends DBSchema {
  tasks: {
    key: string
    value: Task
    indexes: { updated: number; account: string }
  }
  posts: {
    key: [string, string]
    value: StoredPost & { selectedSort?: string }
    indexes: { time: [string, string]; selected: [string, string] }
  }
  media: {
    key: [string, string]
    value: Media
    indexes: {
      status: [string, string]
      file: string
      submission: string
      format: [string, string]
      both: [string, string, string]
    }
  }
  files: { key: string; value: SavedFile }
}

export function openArchive(name = 'x-toolkit-archive') {
  return openDB<Database>(name, 2, {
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

export type ArchiveDB = IDBPDatabase<Database>
const range = (id: string) => IDBKeyRange.bound([id, ''], [id, '\u{FFFF}'])

export const parseItem = (raw: unknown) =>
  v.parse(ArchiveMediaRecordSchema, raw)
export async function listTasks(db: ArchiveDB) {
  return (await db.getAllFromIndex('tasks', 'updated'))
    .reverse()
    .flatMap(value => {
      const task = v.safeParse(ArchiveTaskSchema, value)

      return task.success ? [task.output] : []
    })
}
export async function readTask(db: ArchiveDB, id: string) {
  return v.parse(ArchiveTaskSchema, await db.get('tasks', id))
}

export function saveTask(db: ArchiveDB, task: Task) {
  task.updated = Date.now()

  return db.put('tasks', v.parse(ArchiveTaskSchema, task))
}
export function transition(task: Task, item: Media, status: Media['status']) {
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
export async function commitItems(db: ArchiveDB, task: Task, items: Media[]) {
  const tx = db.transaction(['tasks', 'media', 'files'], 'readwrite')

  task.updated = Date.now()

  try {
    for (const item of items) {
      if (item.status === 'saved' && item.file) {
        await tx
          .objectStore('files')
          .put(v.parse(ArchiveFileRecordSchema, item.file))
      }

      await tx.objectStore('media').put(parseItem(item))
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

export async function ingest(
  db: ArchiveDB,
  task: Task,
  posts: ArchivePost[],
  remember: (
    rows: Awaited<ReturnType<typeof projectPost>>['outputs'],
  ) => Promise<void>,
) {
  const bounds = dateBounds(task.options.scope)
  const rows = await Promise.all(
    posts
      .filter(post => post.userId === task.profile.userId)
      .map(post => projectPost(task, post, bounds)),
  )

  await remember(rows.flatMap(row => row.outputs))
  const tx = db.transaction(['tasks', 'posts', 'media', 'files'], 'readwrite')
  const store = tx.objectStore('posts')
  const media = tx.objectStore('media')
  const cp = task.checkpoint

  try {
    for (const { post, outputs } of rows) {
      const raw = await store.get([task.id, post.id])
      const old = raw && v.parse(StoredArchivePostSchema, raw)

      if (old) {
        if (!old.createdAt && post.createdAt) {
          cp.undated--
        }

        if (old.createdAt && !post.createdAt) {
          post.createdAt = old.createdAt
          post.eligible = old.eligible
        }

        if (
          old.text
          && (!post.text
            || (old.completeness === 'full' && post.completeness !== 'full'))
        ) {
          post.text = old.text
          post.completeness = old.completeness
        }

        if (!old.createdAt && post.createdAt) {
          const prefix = `${old.sort}:`
          const previous = await media.getAll(
            IDBKeyRange.bound(
              [task.id, prefix],
              [task.id, `${prefix}\u{FFFF}`],
            ),
          )

          for (const raw of previous) {
            const item = parseItem(raw)

            await media.delete([task.id, item.sort])
            item.sort = post.sort + item.sort.slice(old.sort.length)
            await media.put(item)
          }
        } else {
          post.sort = old.sort
        }
      } else {
        cp.position++

        if (!post.createdAt) {
          cp.undated++
        }
      }

      if (post.createdAt) {
        if (!cp.latest || cp.latest < post.createdAt) {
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
          const previous = parseItem(existing)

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
}

// Resolve latest only once the unordered page scan has stopped, including text-only posts.
export async function finishScan(
  db: ArchiveDB,
  task: Task,
  reason: Task['reason'],
) {
  const scope = task.options.scope

  task.scan = 'completed'
  task.reason = reason

  if (scope.mode !== 'latest') {
    await saveTask(db, task)

    return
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
      const item = parseItem(entry.value)

      task.counts[item.status]--
      await entry.delete()
    }
  }

  task.updated = Date.now()
  await tx.objectStore('tasks').put(task)
  await tx.done
}

export async function readPage(
  db: ArchiveDB,
  query: Extract<ArchiveRequest, { type: 'archive-page' }>,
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
  let cursor = await index.openCursor(key)

  if (offset && cursor) {
    cursor = offset >= total ? null : await cursor.advance(offset)
  }

  const items: Media[] = []
  const posts: StoredPost[] = []

  while (cursor && items.length + posts.length < 50) {
    if (query.posts) {
      posts.push(v.parse(StoredArchivePostSchema, cursor.value))
    } else {
      items.push(parseItem(cursor.value))
    }

    cursor = await cursor.continue()
  }

  if (query.posts && query.previews) {
    for (const post of posts) {
      const prefix = `${post.sort}:`
      const [first] = await store.getAll(
        IDBKeyRange.bound([id, prefix], [id, `${prefix}\u{FFFF}`]),
        1,
      )

      if (first) {
        items.push(parseItem(first))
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

export async function removeTask(db: ArchiveDB, task: Task) {
  const tx = db.transaction(['tasks', 'posts', 'media', 'files'], 'readwrite')
  const media = tx.objectStore('media')

  for await (const cursor of media.iterate(range(task.id))) {
    const item = parseItem(cursor.value)

    await cursor.delete()

    if (!(await media.index('file').count(item.key))) {
      await tx.objectStore('files').delete(item.key)
    }
  }

  await tx.objectStore('posts').delete(range(task.id))
  await tx.objectStore('tasks').delete(task.id)
  await tx.done
}

export async function selectPage(
  db: ArchiveDB,
  request: Extract<ArchiveRequest, { type: 'archive-select-page' }>,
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

    const item = parseItem(row)
    const status = request.selected ? 'waiting' : 'excluded'

    if (item.status !== status) {
      transition(task, item, status)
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
export async function waitingItems(db: ArchiveDB, task: Task, limit: number) {
  if (task.retrySort) {
    const item = await db.get('media', [task.id, task.retrySort])

    return item?.status === 'waiting' ? [parseItem(item)] : []
  }

  return (
    await db.getAllFromIndex('media', 'status', [task.id, 'waiting'], limit)
  ).map(parseItem)
}

export async function finishDownloads(db: ArchiveDB, task: Task) {
  delete task.retrySort
  task.download = task.counts.waiting ? 'pending' : 'completed'
  await saveTask(db, task)
}
