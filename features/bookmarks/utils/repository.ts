import { openDB } from 'idb'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { extractPostIdFromUrl, normalizeMediaId } from '~/utils/video/identity'
import { buildIndex, createMatcher, normalize, sortMatches } from './query'
import type { DBSchema, IDBPDatabase } from 'idb'
import type { DownloadRecord } from '~/features/downloads'
import type {
  Account,
  Observation,
  Page,
  Run,
  StoredBookmark,
} from '~/schemas/bookmarks/model'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { BookmarkFilters, BookmarkIndex, Link } from '../types'

/**
 * All per-post keys start with the numeric viewer ID.
 */
interface Library extends DBSchema {
  /**
   * Account revision, groups and the last twenty collection summaries.
   */
  accounts: { key: string; value: Account }
  /**
   * Portable post content plus local collection provenance.
   */
  posts: { key: [string, string]; value: StoredBookmark }
  /**
   * Normalized query projection without media URLs.
   */
  search: {
    key: [string, string]
    value: BookmarkIndex & {
      viewer: string
      recent: number
      memberships: string[]
    }
    indexes: {
      recent: [string, number, number, string]
      groups: string
    }
  }
  /**
   * Expiring candidates, never populated by restore.
   */
  sources: {
    key: [string, string]
    value: { media: Observation['media']; expires: number }
    indexes: { expires: number }
  }
  /**
   * Separate outputs for each format and attachment.
   */
  links: {
    key: [string, string, string]
    value: Link
    indexes: { task: [number, number] }
  }
}

/**
 * Reuse a connection in each extension document.
 */
let connection: Promise<IDBPDatabase<Library>> | undefined

/**
 * Share one channel per extension document so a writer never receives its own
 * notification. Other pages read the committed data directly from IndexedDB.
 */
const changes =
  typeof window !== 'undefined' && typeof BroadcastChannel === 'function'
    ? new BroadcastChannel('x-toolkit-bookmarks')
    : undefined

/**
 * Refresh a library or settings page after a write in another document.
 * @param refresh - Read the latest account list without trusting message data.
 * @returns A cleanup function for the page's active subscription.
 */
export function onLibraryChange(refresh: () => void) {
  changes?.addEventListener('message', refresh)

  return () => changes?.removeEventListener('message', refresh)
}

/**
 * Notify other documents only after account data or new download links are durable.
 */
export function notifyLibraryChange() {
  changes?.postMessage(null)
}

/**
 * Open the extension-origin database independently of browsing history.
 */
export function openLibrary() {
  connection ??= openDB<Library>('x-toolkit-bookmarks', 2, {
    upgrade(db, oldVersion, _version, transaction) {
      if (oldVersion === 1) {
        // Publication sorting uses the projection itself, including unknown dates.
        transaction.objectStore('search').deleteIndex('published')

        return
      }

      db.createObjectStore('accounts')
      db.createObjectStore('posts')
      const search = db.createObjectStore('search')

      search.createIndex('recent', ['viewer', 'recent', 'order', 'id'])
      search.createIndex('groups', 'memberships', { multiEntry: true })
      db.createObjectStore('sources').createIndex('expires', 'expires')
      db.createObjectStore('links').createIndex('task', ['id', 'startedAt'])
    },
    blocking() {
      // Let another extension document upgrade without waiting for this tab to close.
      connection?.then(db => db.close()).catch(() => {})
      connection = undefined
    },
    terminated() {
      connection = undefined
    },
  }).catch(error => {
    connection = undefined

    throw error
  })

  return connection
}

/**
 * Include every suffix for exactly one viewer or one post.
 */
export function getRange(...prefix: string[]) {
  return IDBKeyRange.bound(prefix, [...prefix, []])
}

/**
 * Remove temporary URLs after expiry, even for an inactive account.
 * @returns The earliest remaining expiry in epoch milliseconds, if any.
 */
export async function expireSources() {
  const db = await openLibrary()
  const tx = db.transaction('sources', 'readwrite')

  for (const key of await tx.store
    .index('expires')
    .getAllKeys(IDBKeyRange.upperBound(Date.now()))) {
    await tx.store.delete(key)
  }

  const next = await tx.store.index('expires').openKeyCursor()

  await tx.done

  return next?.key
}

/**
 * A blank revision matches only an account that has never been written.
 */
export function createAccount(viewer: Viewer): Account {
  return {
    ...viewer,
    groups: [],
    runs: [],
    count: 0,
    revision: '',
  }
}

/**
 * Prevent a concurrent scan, restore or destructive change across extension tabs.
 */
export function withAccountLock<T>(
  viewerId: string,
  operation: () => Promise<T>,
) {
  return navigator.locks.request(
    `bookmarks-${viewerId}`,
    { ifAvailable: true },
    lock => {
      if (!lock) {
        throw new Error('busy')
      }

      return operation()
    },
  )
}

/**
 * Revalidate the preview and write all projections in the same transaction.
 */
export async function commit(
  account: Account,
  rows: StoredBookmark[] = [],
  removed: string[] = [],
  sources = new Map<string, Observation['media']>(),
  clear = false,
) {
  const db = await openLibrary()
  const tx = db.transaction(
    ['accounts', 'posts', 'search', 'sources', 'links'],
    'readwrite',
  )
  const meta = tx.objectStore('accounts')
  const viewer = account.viewerId
  const current = await meta.get(viewer)

  if ((current?.revision ?? '') !== account.revision) {
    throw new Error('changed')
  }

  // Reimporting identical rows must not invalidate another tab's preview.
  // An empty group can still change account metadata without changing rows.
  if (
    !clear
    && current
    && !rows.length
    && !removed.length
    && JSON.stringify(current) === JSON.stringify(account)
  ) {
    await tx.done

    return current
  }

  const next = { ...account, revision: crypto.randomUUID() }

  try {
    if (clear) {
      for (const name of ['posts', 'search', 'sources', 'links'] as const) {
        await tx.objectStore(name).delete(getRange(viewer))
      }

      await meta.delete(viewer)
    } else {
      for (const id of removed) {
        for (const name of ['posts', 'search', 'sources'] as const) {
          await tx.objectStore(name).delete([viewer, id])
        }

        await tx.objectStore('links').delete(getRange(viewer, id))
      }

      for (const row of rows) {
        const key: [string, string] = [viewer, row.id]

        await tx.objectStore('posts').put(row, key)
        await tx.objectStore('search').put(
          {
            ...buildIndex(row),
            viewer,
            recent: -row.first,
            memberships: row.groups.map(id => `${viewer}/${id}`),
          },
          key,
        )
        const media = sources.get(row.id)

        if (media && row.expires) {
          await tx
            .objectStore('sources')
            .put({ media, expires: row.expires }, key)
        }
      }

      next.count = await tx.objectStore('posts').count(getRange(viewer))
      await meta.put(next, viewer)
    }

    await tx.done
  } catch (error) {
    try {
      tx.abort()
    } catch {
      /* The browser may already have aborted the transaction. */
    }

    await tx.done.catch(() => undefined)

    throw error
  }

  notifyLibraryChange()

  return next
}

/**
 * Read a frozen set in caller order, rejecting stale batches before use.
 */
export async function readRows(account: Account, ids?: string[]) {
  const db = await openLibrary()
  const tx = db.transaction(['accounts', 'posts'])
  const owner = account.viewerId

  if (
    ((await tx.objectStore('accounts').get(owner))?.revision ?? '')
    !== account.revision
  ) {
    throw new Error('changed')
  }

  const store = tx.objectStore('posts')

  if (!ids) {
    return store.getAll(getRange(owner))
  }

  const rows: StoredBookmark[] = []

  for (let i = 0; i < ids.length; i += 250) {
    for (const row of await Promise.all(
      ids.slice(i, i + 250).map(id => store.get([owner, id])),
    )) {
      if (!row) {
        throw new Error('changed')
      }

      rows.push(row)
    }
  }

  return rows
}

/**
 * Freeze the visible input at confirmation time, including text still waiting
 * for the debounced results list. Reject changes to the account during the read.
 * @param account - Account revision shown in the export dialog.
 * @param filters - Snapshot of the current filter controls.
 * @param search - Raw search box value.
 * @param saved - Completed attachment counts by post.
 * @returns Matching records in the selected order.
 */
export async function readFilteredRows(
  account: Account,
  filters: BookmarkFilters,
  search: string,
  saved: Map<string, number>,
) {
  const { ids } = await queryLibrary(
    account,
    { ...filters, query: search },
    saved,
  )

  return readRows(account, ids)
}

/**
 * Read normalized fields in bounded chunks and keep only matching sort keys.
 * @param account - Owner and group names for this search.
 * @param filters - Frozen query and sorting preferences.
 * @param saved - Completed attachment counts by post.
 * @param signal - Cancels obsolete interactive queries between batches.
 * @returns Ordered result IDs and account-wide group counts, even for a single post URL.
 */
export async function queryLibrary(
  account: Account,
  filters: BookmarkFilters,
  saved: Map<string, number>,
  signal?: AbortSignal,
) {
  const db = await openLibrary()
  const store = db.transaction('search').store
  const match = createMatcher(account, filters, saved)
  const counts = new Map<string, number>()
  const matches = []
  const owner = account.viewerId
  const exact = extractPostIdFromUrl(normalize(filters.query))

  const isUnfiltered =
    !filters.query.trim()
    && !filters.groups.length
    && !filters.state
    && !filters.kinds.length
    && !filters.from
    && !filters.to
    && filters.sort === 'first'

  // Direct lookups read one projection. Sidebar counts still cover the entire account.
  if (exact || isUnfiltered) {
    const ids: string[] = []

    if (exact) {
      const row = await store.get([owner, exact])

      if (row && match(row)) {
        ids.push(row.id)
      }
    } else {
      const keys = await store.index('recent').getAllKeys(getRange(owner))

      for (const key of keys) {
        ids.push(key[1])
      }
    }

    signal?.throwIfAborted()
    await Promise.all(
      account.groups.map(async group => {
        counts.set(
          group.id,
          await store.index('groups').count(`${owner}/${group.id}`),
        )
      }),
    )

    return {
      ids,
      counts,
    }
  }

  let range = getRange(owner)

  while (true) {
    const batch = await store.getAll(range, 250)

    signal?.throwIfAborted()

    for (const row of batch) {
      for (const id of row.groups) {
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }

      if (match(row)) {
        matches.push({
          id: row.id,
          first: row.first,
          published: row.published,
          order: row.order,
        })
      }
    }

    if (batch.length < 250 || !batch[249]) {
      break
    }

    range = IDBKeyRange.bound([owner, batch[249].id], [owner, []], true)
  }

  return {
    ids: sortMatches(matches, filters),
    counts,
  }
}

/**
 * Project live media to stable, address-free identities.
 */
export function describeMedia(post: Observation) {
  const media: StoredBookmark['media'] = post.media.map(item => ({
    id: normalizeMediaId(item.id),
    source: item.sourcePostId ?? post.originalId ?? post.id,
    kind: item.kind ?? MEDIA_KINDS.video,
    width: item.originalSize?.width,
    height: item.originalSize?.height,
    manual: item.hasHls && !item.variants.length,
  }))

  if (post.broadcastId) {
    media.push({ kind: MEDIA_KINDS.replay, source: post.id, manual: true })
  }

  return media
}

/**
 * Prevent later excerpts from replacing full text or a longer excerpt.
 */
export function hasBetterText(next: StoredBookmark, old: StoredBookmark) {
  return (
    (next.completeness === 'full' && old.completeness !== 'full')
    || (old.completeness !== 'full'
      && (next.text?.length ?? 0) > (old.text?.length ?? 0))
  )
}

/**
 * Compare visible data independently of capture timestamps and temporary source validity.
 */
function content(row: StoredBookmark) {
  return JSON.stringify([
    row.author,
    row.name,
    row.text,
    row.completeness,
    row.kind,
    row.createdAt,
    row.domains,
    row.media.map(m => [m.kind, m.id, m.source, m.width, m.height, m.manual]),
    row.originalId,
    row.replyId,
    row.quoteId,
    row.broadcastId,
  ])
}

/**
 * Merge one confirmed page and its counters atomically. A missing post is never a deletion.
 */
export async function savePage(
  account: Account,
  run: Run,
  page: Page,
  seen: Map<string, string>,
) {
  const db = await openLibrary()
  const tx = db.transaction('posts')
  const ids = [...new Set([...page.posts.map(p => p.id), ...page.unavailable])]
  const rows = new Map<string, StoredBookmark>()

  await Promise.all(
    ids.map(async id => {
      const old = await tx.store.get([account.viewerId, id])

      if (old) {
        rows.set(id, old)
      }
    }),
  )
  const sources = new Map<string, Observation['media']>()
  const at = Date.now()
  const summary = {
    ...run,
    at,
    pages: run.pages + 1,
    skipped: run.skipped + page.skipped,
  }

  for (const id of page.unavailable) {
    const row = rows.get(id)

    if (row) {
      row.unavailable = true
    }
  }

  for (const post of page.posts) {
    const old = rows.get(post.id)
    const next: StoredBookmark = {
      ...post,
      media: describeMedia(post),
      first: old?.first ?? run.started,
      last: at,
      run: old ? old.run : run.id,
      order: old?.order ?? seen.size,
      groups: old?.groups ?? [],
    }

    if (old) {
      next.originalId ??= old.originalId
      next.quoteId ??= old.quoteId
      next.replyId ??= old.replyId
      next.broadcastId ??= old.broadcastId
      next.name ??= old.name
      next.createdAt ??= old.createdAt

      if (!next.domains.length) {
        next.domains = old.domains
      }

      if (
        !hasBetterText(next, old)
        && (next.completeness !== 'full' || !next.text)
      ) {
        next.text = old.text
        next.completeness = old.completeness
        next.empty = old.empty
      }

      if (!next.media.length) {
        next.media = old.media
      }
    }

    if (post.media.length) {
      // Temporary signed URLs remain available for at most one hour.
      next.expires = at + 3600000
      sources.set(post.id, post.media)
    } else {
      next.expires = old?.expires
    }

    const state = old
      ? content(old) === content(next)
        ? 'existing'
        : 'updated'
      : 'added'

    if (!seen.has(post.id)) {
      summary[state]++
      seen.set(post.id, state)
    } else if (state === 'updated' && seen.get(post.id) === 'existing') {
      summary.updated++
      summary.existing--
      seen.set(post.id, state)
    }

    rows.set(post.id, next)
  }

  const next = await commit(
    {
      ...account,
      runs: [summary, ...account.runs.filter(r => r.id !== run.id)].slice(
        0,
        20,
      ),
    },
    [...rows.values()],
    [],
    sources,
  )

  return {
    account: next,
    run: summary,
  }
}

/**
 * Retain completed filenames before the queue prunes older history.
 * Only update live associations so a late completion cannot recreate cleared data.
 * @param records - Newly completed records keyed by queue ID and start time.
 */
export async function saveCompletedLinks(records: DownloadRecord[]) {
  if (!records.length) {
    return
  }

  const db = await openLibrary()
  const tx = db.transaction('links', 'readwrite')
  const index = tx.store.index('task')

  await Promise.all(
    records.map(async record => {
      if (!record.startedAt || record.state !== DOWNLOAD_STATES.complete) {
        return
      }

      let cursor = await index.openCursor([
        record.queueId ?? record.id,
        record.startedAt,
      ])

      while (cursor) {
        await cursor.update({
          ...cursor.value,
          state: DOWNLOAD_STATES.complete,
          filename: record.displayFilename ?? record.filename,
        })
        cursor = await cursor.continue()
      }
    }),
  )
  await tx.done
}
