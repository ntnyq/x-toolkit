import { openDB } from 'idb'
import * as v from 'valibot'
import { expect, test, vi } from 'vitest'
import { dateBounds, projectPost } from '~/features/archive/archiveFilter'
import {
  finishScan,
  ingest,
  openArchive,
  readPage,
  readTask,
  removeTask,
  saveTask,
  selectPage,
} from '~/features/archive/archiveRepository'
import {
  capacity,
  createScheduler,
  sourceKey,
} from '~/features/archive/archiveScheduler'
import { archivePhase } from '~/features/archive/presentation'
import {
  dataPath,
  parseDataFile,
  readLocal,
} from '~/features/archive/sources/localArchive'
import {
  advance,
  apiUrl,
  fetchPage,
  parseApiPage,
} from '~/features/archive/sources/officialApi'
import {
  extractProfile,
  profileRoute,
} from '~/features/archive/sources/pageCapture'
import { createTask } from '~/features/archive/task'
import { normalizePreferences } from '~/features/preferences/preferences'
import { ArchiveRequestSchema } from '~/schemas/archive/messages'
import {
  ArchiveOptionsSchema,
  ArchivePostSchema,
  ArchiveTaskSchema,
  RelativePath,
} from '~/schemas/archive/model'
import 'fake-indexeddb/auto'
import type {
  DownloadRecord,
  DownloadRequest,
} from '~/features/downloads/types'
import type { ArchiveOptions, Task } from '~/schemas/archive/model'

const profile = { author: 'example', userId: '111' }
const options: ArchiveOptions = {
  scope: { mode: 'all' },
  kinds: ['original'],
  formats: ['photo', 'video', 'animated_gif'],
  skip: true,
  stream: false,
  text: false,
  layout: 'month',
}

function create(
  source: Task['source'] = 'page',
  custom: Partial<ArchiveOptions> = {},
) {
  return createTask(
    {
      type: 'archive-create',
      source,
      profile,
      budget: 5,
      options: { ...options, ...custom },
    },
    normalizePreferences({}),
  )
}

function post(id: number) {
  return v.parse(ArchivePostSchema, {
    ...profile,
    id: String(id),
    kind: 'original',
    createdAt: '2025-01-01',
    text: 'private preview',
    completeness: 'full',
    media: [
      {
        kind: 'video',
        id: String(id),
        hasHls: false,
        variants: [
          {
            url: `https://video.twimg.com/vid/${id}.mp4`,
            width: 1,
            height: 1,
            bitrate: 1,
          },
        ],
      },
    ],
  })
}

test('validates archive boundaries before persistence or assignment', () => {
  for (const path of [
    'home',
    'search',
    'i',
    'messages',
    'notifications',
    'example/status/1',
    'settings',
    'explore',
    'example/likes',
  ]) {
    expect(profileRoute(`https://x.com/${path}`)).toBeUndefined()
  }

  expect(profileRoute('https://mobile.twitter.com/Example/with_replies')).toBe(
    'example',
  )
  expect(profileRoute('https://example.x.com/Example')).toBeUndefined()
  expect(profileRoute('https://x.com/Example/media')).toBe('example')
  expect(v.is(RelativePath, 'X-Toolkit/example/2025/01/a.mp4')).toBe(true)

  for (const path of [
    '../a.mp4',
    '/X-Toolkit/example/a.mp4',
    'X-Toolkit/example/../a.mp4',
    'X-Toolkit/example/a.exe',
  ]) {
    expect(v.is(RelativePath, path)).toBe(false)
  }

  for (const scope of [
    { mode: 'dateRange', start: '2025-02-30', end: '2025-03-01', zone: 'UTC' },
    { mode: 'latest', limit: 0 },
    { mode: 'incremental' },
    { mode: 'all', limit: 1 },
  ]) {
    expect(v.is(ArchiveOptionsSchema, { ...options, scope })).toBe(false)
  }

  expect(v.is(ArchiveOptionsSchema, { ...options, formats: [] })).toBe(false)
  expect(
    v.is(ArchiveOptionsSchema, {
      ...options,
      stream: true,
      scope: { mode: 'latest', limit: 1 },
    }),
  ).toBe(false)
  const task = create()

  expect(v.is(ArchiveTaskSchema, { ...task, schemaVersion: 2 })).toBe(false)
  expect(
    v.is(ArchiveRequestSchema, {
      type: 'archive-capture-posts',
      id: task.id,
      run: task.run,
      posts: Array.from({ length: 101 }, () => post(1)),
    }),
  ).toBe(false)
  const { before, after } = dateBounds({
    mode: 'dateRange',
    start: '2026-03-08',
    end: '2026-03-08',
    zone: 'America/New_York',
  })

  expect(before - after).toBe(23 * 3600000)
})

test('only timeline owners contribute, including top level quotes, replies, pins and reposts', () => {
  function tweet(
    id: string,
    author = 'example',
    legacy: Record<string, unknown> = {},
  ) {
    return {
      rest_id: id,
      core: {
        user_results: {
          result: {
            rest_id: author === 'example' ? '111' : '999',
            core: { screen_name: author },
          },
        },
      },
      legacy: { full_text: 'text', ...legacy },
    }
  }

  const nested = tweet('99', 'other', {
    extended_entities: {
      media: [
        {
          id_str: '111',
          type: 'photo',
          media_url_https: 'https://pbs.twimg.com/media/abc.jpg',
        },
      ],
    },
  })

  function entry(result: unknown, entryId = 'tweet-1') {
    return {
      entryId,
      content: { itemContent: { tweet_results: { result } } },
    }
  }

  const entries = [
    entry({ ...tweet('1'), quoted_status_result: { result: nested } }),
    entry(tweet('2', 'example', { in_reply_to_status_id_str: '8' })),
    entry(
      tweet('3', 'example', { retweeted_status_result: { result: nested } }),
    ),
    entry(tweet('4', 'other')),
    entry(tweet('5'), 'promoted-tweet-5'),
    entry(tweet('6'), 'who-to-follow-0'),
  ]
  const page = extractProfile(
    {
      data: {
        user: {
          result: {
            rest_id: '111',
            timeline_v2: {
              timeline: {
                instructions: [{ entry: entry(tweet('7')) }, { entries }],
              },
            },
          },
        },
      },
    },
    'example',
  )

  expect(page?.posts.map(row => row.kind)).toEqual([
    'original',
    'quote',
    'reply',
    'repost',
  ])
  expect(page?.posts[1]?.media).toHaveLength(0)
  expect(page?.posts[3]).toMatchObject({
    originalId: '99',
    originalAuthor: 'other',
    media: [{ kind: 'photo' }],
  })
})

test('latest counts text posts before projecting formats and uses decimal IDs to break ties', async () => {
  const db = await openArchive(crypto.randomUUID())
  const task = create('page', { scope: { mode: 'latest', limit: 2 } })

  await ingest(
    db,
    task,
    [
      { ...post(100), createdAt: '2023-01-01' },
      post(9),
      post(10),
      post(9),
      { ...post(11), media: [] },
    ],
    async () => {},
  )
  await finishScan(db, task, 'user')
  const page = await readPage(db, {
    type: 'archive-page',
    id: task.id,
    offset: 0,
  })

  const preview = await readPage(db, {
    type: 'archive-page',
    id: task.id,
    offset: 0,
    posts: true,
    previews: true,
  })

  expect(preview.total).toBe(2)
  expect(preview.posts.map(row => row.id)).toEqual(['11', '10'])
  expect(preview.items.map(row => row.postId)).toEqual(['10'])
  expect(task.checkpoint.position).toBe(4)
  expect(page.items.map(row => row.postId)).toEqual(['10'])
  expect(page.posts[0]?.text).toBeUndefined()
  expect(JSON.stringify(page)).not.toContain('twimg.com')
  db.close()
})

test('10,000 outputs survive eviction, queue restarts and history removal, then skip confirmed files', async () => {
  const name = crypto.randomUUID()
  let db = await openArchive(name)
  const task = create()
  const sources: Record<string, DownloadRequest> = {}

  for (let n = 0; n < 10000; n += 100) {
    await ingest(
      db,
      task,
      Array.from({ length: 100 }, (_, i) => post(n + i + 1)),
      async rows => {
        for (const row of rows) {
          if (row.request) {
            sources[sourceKey(row.item)] = row.request
          }
        }
      },
    )
  }

  await finishScan(db, task, 'end')
  expect(
    (await readPage(db, { type: 'archive-page', id: task.id, offset: 9999 }))
      .items[0]?.postId,
  ).toBe('1')
  task.download = 'downloading'
  await saveTask(db, task)
  const records: DownloadRecord[] = []
  const ids = new Set<string>()
  let max = 0

  function runner() {
    return createScheduler(
      {
        async archiveSnapshot() {
          return {
            records,
            outstanding: records.length,
          }
        },
        async acknowledge(refs) {
          for (const [i, record] of records.entries().toArray().reverse()) {
            if (refs.has(record.archiveRefs?.[0] ?? '')) {
              records.splice(i, 1)
            }
          }
        },
        async enqueueArchive(_, items, requests) {
          if (items.length > 50) {
            throw new Error('batch')
          }

          return requests.map((request, i) => {
            if (request.type !== 'download-video' || ids.has(request.postId)) {
              throw new Error('duplicate')
            }

            ids.add(request.postId)
            const id = ids.size
            const item = items[i]

            records.push({
              id,
              archiveRefs: [item?.submission ?? ''],
              filename: `${item?.directory}file.mp4`,
              request,
              state: 'in_progress',
              bytesReceived: 10,
            })
            max = Math.max(max, records.length)

            return {
              postId: request.postId,
              mediaIndex: request.mediaIndex,
              result: { ok: true as const, downloadId: id },
            }
          })
        },
        async performAction() {
          return {
            ok: true,
          }
        },
      },
      { read: async () => sources, wake() {} },
    )
  }

  let scheduler = runner()

  for (let i = 0; i < 220; i++) {
    await scheduler.tick(db)

    if (i === 1) {
      db.close()
      db = await openArchive(name)
      scheduler = runner()
    }

    if (records.length === 100 || ids.size === 10000) {
      for (const record of records) {
        record.state = 'complete'
      }
    }

    if (!records.length) {
      break
    }
  }

  expect(ids.size).toBe(10000)
  expect(max).toBe(100)
  expect(await readTask(db, task.id)).toMatchObject({
    counts: { saved: 10000 },
    download: 'completed',
    bytes: 100000,
  })
  const next = create()

  await ingest(db, next, [post(1), post(10001)], async () => {})
  expect(next.counts).toMatchObject({ waiting: 1, skipped: 1 })
  expect(capacity(999, 30)).toBe(1)
  expect(capacity(0, 100)).toBe(0)
  db.close()
}, 90000)

test('empty API pages advance, repeated cursors pause and search uses bounded windows', async () => {
  const task = create('timeline')

  expect(
    parseApiPage(task, { meta: { result_count: 0, next_token: 'abc' } }),
  ).toEqual({ posts: [], next: 'abc' })
  expect(await advance(task, 'abc')).toBe('running')
  expect(apiUrl(task).searchParams.get('pagination_token')).toBe('abc')
  expect(await advance(task, 'abc')).toBe('cursor')
  const search = create('search')
  const before = search.checkpoint.before

  expect(await advance(search)).toBe('running')
  expect(search.checkpoint.before).toBeLessThan(before)
  expect(apiUrl(search).searchParams.get('query')).toBe('from:example')

  for (const [status, reason] of [
    [429, 'rate'],
    [401, 'auth'],
    [402, 'budget'],
  ] as const) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status })),
    )
    expect(
      await fetchPage(task, 'demo', new AbortController().signal),
    ).toMatchObject({ reason })
  }
})

test('offline imports never evaluate scripts or read DMs, and match only the linked photo', async () => {
  expect(dataPath('data/direct-messages.js')).toBeUndefined()
  expect(() => dataPath('data/../tweets.js')).toThrow()
  expect(() =>
    parseDataFile('window.YTD.tweets.part0 = [];alert(1)', 'tweets'),
  ).toThrow()
  const data = await readLocal([
    new File(
      [
        'window.YTD.account.part0 = [{"account":{"accountId":"111","username":"example"}}]',
      ],
      'data/account.js',
    ),
    new File(
      [
        'window.YTD.tweets.part0 = [{"tweet":{"id_str":"123","full_text":"Hello","extended_entities":{"media":[{"type":"photo","id_str":"456","media_url_https":"https://pbs.twimg.com/media/abc.jpg"}]}}}]',
      ],
      'data/tweets.js',
    ),
    new File(['abc'], 'data/tweets_media/123-abc.jpg'),
    new File(['unread'], 'data/direct-messages.js'),
  ])

  expect(data.posts[0]?.text).toBe('Hello')
  expect(data.attachments.get('123:1:photo')?.size).toBe(3)
  const task = create('local')
  const db = await openArchive(crypto.randomUUID())

  await ingest(db, task, data.posts, async () => {})
  await removeTask(db, task)
  expect(await db.count('posts')).toBe(0)
  db.close()
})
test('changed media identity and output type always receive separate keys', async () => {
  const task = create('page', { formats: ['video', 'poster'] })
  const entry = post(42)

  for (const item of entry.media) {
    item.imageUrl = 'https://pbs.twimg.com/media/abc.jpg'
  }

  const row = await projectPost(task, entry, dateBounds(task.options.scope))

  expect(new Set(row.outputs.map(output => output.item.key)).size).toBe(2)
})

test('rotates three active accounts and respects the shared queue limit', async () => {
  const db = await openArchive(crypto.randomUUID())
  const owners: string[] = []
  const sources: Record<string, DownloadRequest> = {}

  for (let i = 1; i <= 3; i++) {
    const task = create('page', { stream: true })

    task.profile = { userId: String(i), author: `example${i}` }
    task.created = i
    await ingest(
      db,
      task,
      [
        { ...post(i), ...task.profile },
        { ...post(i + 3), ...task.profile },
      ],
      async rows => {
        for (const row of rows) {
          if (row.request) {
            sources[sourceKey(row.item)] = row.request
          }
        }
      },
    )
  }

  const scheduler = createScheduler(
    {
      async archiveSnapshot() {
        return {
          records: [],
          outstanding: 999,
        }
      },
      acknowledge: async () => {},
      async enqueueArchive(task, _, requests) {
        owners.push(task.profile.userId)

        return requests.map(request => ({
          postId: request.postId,
          mediaIndex: request.mediaIndex,
          result: { ok: false as const, error: 'duplicateDownload' },
        }))
      },
      async performAction() {
        return {
          ok: true,
        }
      },
    },
    { read: async () => sources, wake() {} },
  )

  for (let i = 0; i < 6; i++) {
    await scheduler.tick(db)
  }

  expect(owners).toEqual(['1', '2', '3', '1', '2', '3'])
  db.close()
})

test('incremental archives reject foreign accounts, overlap recent successes and rescan failed ranges', () => {
  const previous = create('timeline')

  previous.scan = 'completed'
  previous.download = 'completed'
  previous.checkpoint.latest = '2025-03-02T12:00:00.000Z'
  const next = () =>
    createTask(
      {
        type: 'archive-create',
        source: 'timeline',
        profile,
        budget: 3,
        options: {
          ...options,
          scope: { mode: 'incremental', previousTaskId: previous.id },
        },
      },
      normalizePreferences({}),
      previous,
    )

  expect(next().checkpoint.after).toBe(Date.parse('2025-03-01T12:00:00Z'))
  previous.counts.failed = 1
  expect(next().checkpoint.after).toBe(0)
  previous.profile.userId = '987'
  expect(next).toThrow('invalid')
})

test('eligible posts paginate before slicing and page selection is bounded and atomic', async () => {
  const db = await openArchive(crypto.randomUUID())
  const task = create()

  await ingest(
    db,
    task,
    Array.from({ length: 106 }, (_, i) => ({
      ...post(i + 1),
      kind: i % 2 ? 'reply' : 'original',
    })),
    async () => {},
  )
  await finishScan(db, task, 'end')
  const query = {
    type: 'archive-page',
    id: task.id,
    offset: 50,
    posts: true,
  } as const
  const page = await readPage(db, query)

  expect(page.total).toBe(53)
  expect(page.posts.map(p => p.id)).toEqual(['5', '3', '1'])
  const first = await readPage(db, { ...query, posts: false, offset: 0 })
  const sorts = first.items.map(item => item.sort)
  const batch = {
    type: 'archive-select-page',
    id: task.id,
    sorts,
    selected: false,
  } as const

  expect(v.is(ArchiveRequestSchema, batch)).toBe(true)

  for (const invalid of [[], [...sorts, 'extra'], ['a', 'a']]) {
    expect(v.is(ArchiveRequestSchema, { ...batch, sorts: invalid })).toBe(false)
  }

  await expect(
    selectPage(db, { ...batch, sorts: [...sorts.slice(1), 'missing'] }),
  ).rejects.toThrow('invalid')
  expect((await readTask(db, task.id)).counts.waiting).toBe(53)
  await selectPage(db, batch)
  await selectPage(db, batch)
  expect((await readTask(db, task.id)).counts).toMatchObject({
    waiting: 3,
    excluded: 50,
  })
  expect(
    (
      await readPage(db, {
        ...query,
        posts: false,
        offset: 0,
        status: 'waiting',
      })
    ).items.map(i => i.postId),
  ).toEqual(['5', '3', '1'])
  await selectPage(db, { ...batch, selected: true })
  expect((await readTask(db, task.id)).counts.waiting).toBe(53)
  db.close()
})

test('history prioritizes downloads and unresolved media after collection ends', () => {
  const task = create()

  expect(archivePhase(task)).toBe('scanning')
  task.scan = 'completed'
  task.counts.waiting = 1
  expect(archivePhase(task)).toBe('ready')
  task.download = 'downloading'
  expect(archivePhase(task)).toBe('downloading')
  task.download = 'paused'
  expect(archivePhase(task)).toBe('paused')
  task.download = 'completed'
  task.counts.waiting = 0
  task.counts.review = 1
  expect(archivePhase(task)).toBe('attention')
  task.counts.review = 0
  expect(archivePhase(task)).toBe('done')
})

test('upgrading a saved archive indexes only matching posts and preserves the other records', async () => {
  const name = crypto.randomUUID()
  const legacy = await openDB(name, 1, {
    upgrade(db) {
      db.createObjectStore('posts', { keyPath: ['taskId', 'id'] }).createIndex(
        'time',
        ['taskId', 'sort'],
      )
      db.createObjectStore('media', { keyPath: ['taskId', 'sort'] })
    },
  })
  const task = create()
  const { post: row } = await projectPost(
    task,
    post(42),
    dateBounds(task.options.scope),
  )

  await legacy.put('posts', row)
  await legacy.put('posts', { ...row, id: '43', eligible: false })
  legacy.close()
  const db = await openArchive(name)
  const result = await readPage(db, {
    type: 'archive-page',
    id: task.id,
    offset: 0,
    posts: true,
  })

  expect(result.total).toBe(1)
  expect(result.posts).toEqual([row])
  expect(await db.count('posts')).toBe(2)
  db.close()
})
