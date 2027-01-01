import { openDB } from 'idb'
import * as v from 'valibot'
import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import {
  getDateBounds,
  projectPost,
} from '~/features/archive/utils/archiveFilter'
import {
  finishScan,
  ingestArchivePosts,
  openArchiveDatabase,
  readArchivePage,
  readTask,
  removeTask,
  saveTask,
  setPageMediaSelection,
} from '~/features/archive/utils/archiveRepository'
import {
  createArchiveScheduler,
  getAvailableSubmissionCount,
  getSourceKey,
} from '~/features/archive/utils/archiveScheduler'
import { getArchivePhase } from '~/features/archive/utils/presentation'
import {
  normalizeArchiveEntryPath,
  parseDataFile,
  readLocalArchive,
} from '~/features/archive/utils/sources/localArchive'
import {
  advanceCheckpoint,
  buildApiUrl,
  fetchApiPage,
  parseApiPage,
} from '~/features/archive/utils/sources/officialApi'
import {
  extractProfileAndPosts,
  extractProfileHandleFromUrl,
} from '~/features/archive/utils/sources/pageCapture'
import { createTask } from '~/features/archive/utils/task'
import { normalizePreferences } from '~/features/preferences/utils/preferences'
import { ArchiveRequestSchema } from '~/schemas/archive/messages'
import {
  ArchiveOptionsSchema,
  ArchivePostSchema,
  ArchiveTaskSchema,
  RelativePathSchema,
} from '~/schemas/archive/model'
import 'fake-indexeddb/auto'
import type {
  DownloadRecord,
  DownloadRequest,
} from '~/features/downloads/types'
import type { ArchiveOptions, ArchiveSource } from '~/schemas/archive/model'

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
  source: ArchiveSource = 'page',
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
        kind: MEDIA_KINDS.video,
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
    expect(extractProfileHandleFromUrl(`https://x.com/${path}`)).toBeUndefined()
  }

  expect(
    extractProfileHandleFromUrl(
      'https://mobile.twitter.com/Example/with_replies',
    ),
  ).toBe('example')
  expect(
    extractProfileHandleFromUrl('https://example.x.com/Example'),
  ).toBeUndefined()
  expect(extractProfileHandleFromUrl('https://x.com/Example/media')).toBe(
    'example',
  )
  expect(v.is(RelativePathSchema, 'X-Toolkit/example/2025/01/a.mp4')).toBe(true)

  for (const path of [
    '../a.mp4',
    '/X-Toolkit/example/a.mp4',
    'X-Toolkit/example/../a.mp4',
    'X-Toolkit/example/a.exe',
  ]) {
    expect(v.is(RelativePathSchema, path)).toBe(false)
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
  const { before, after } = getDateBounds({
    mode: 'dateRange',
    start: '2026-03-08',
    end: '2026-03-08',
    zone: 'America/New_York',
  })

  expect(before - after).toBe(23 * 3600000)
})

test('date-range batches reuse boundaries across task reads and preserve DST cutoffs', async () => {
  const { DateTimeFormat } = Intl
  const format = vi.fn()

  function createFormatter(
    locale?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions,
  ) {
    const instance = new DateTimeFormat(locale, options)

    if (locale === 'sv-SE') {
      const formatDate = instance.format

      Object.defineProperty(instance, 'format', {
        value(date: number) {
          format()

          return formatDate(date)
        },
      })
    }

    return instance
  }

  const formatter = vi
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation(createFormatter)
  const ranges = [
    [
      'America/Detroit',
      '2026-03-07',
      '2026-03-09',
      '2026-03-07T05:00:00Z',
      '2026-03-10T04:00:00Z',
    ],
    [
      'America/Detroit',
      '2026-03-08',
      '2026-03-09',
      '2026-03-08T05:00:00Z',
      '2026-03-10T04:00:00Z',
    ],
    [
      'America/Detroit',
      '2026-03-08',
      '2026-03-08',
      '2026-03-08T05:00:00Z',
      '2026-03-09T04:00:00Z',
    ],
    [
      'America/Detroit',
      '2026-11-01',
      '2026-11-01',
      '2026-11-01T04:00:00Z',
      '2026-11-02T05:00:00Z',
    ],
    [
      'Asia/Shanghai',
      '2026-03-08',
      '2026-03-08',
      '2026-03-07T16:00:00Z',
      '2026-03-08T16:00:00Z',
    ],
  ] as const

  for (const [zone, start, end, lower, upper] of ranges) {
    const db = await openArchiveDatabase(crypto.randomUUID())

    try {
      const task = create('page', {
        scope: { mode: 'dateRange', start, end, zone },
        formats: [],
        text: true,
      })
      const after = Date.parse(lower)
      const before = Date.parse(upper)
      const posts = [after - 1, after, before - 1, before].map((ms, index) => ({
        ...post(index + 1),
        createdAt: new Date(ms).toISOString(),
        media: [],
      }))

      format.mockClear()
      await ingestArchivePosts(db, task, posts.slice(0, 2), async () => {})
      const reloaded = await readTask(db, task.id)

      expect(reloaded.options.scope).not.toBe(task.options.scope)
      await ingestArchivePosts(db, reloaded, posts.slice(2), async () => {})
      expect(format).not.toHaveBeenCalled()
      expect((await db.getAll('posts')).map(row => row.eligible)).toEqual([
        false,
        true,
        true,
        false,
      ])
    } finally {
      db.close()
    }
  }

  expect(
    formatter.mock.calls.filter(([locale]) => locale === 'sv-SE'),
  ).toHaveLength(2)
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
  const page = extractProfileAndPosts(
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
    media: [{ kind: MEDIA_KINDS.photo }],
  })
})

test('uses a known post date when an overlapping batch supplies the missing media', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const task = create('page', {
    scope: {
      mode: 'dateRange',
      start: '2025-01-01',
      end: '2025-01-01',
      zone: 'UTC',
    },
  })
  const original = post(42)
  const store = vi.fn(async () => {})

  await ingestArchivePosts(db, task, [{ ...original, media: [] }], store)
  await ingestArchivePosts(
    db,
    task,
    [{ ...original, createdAt: undefined }],
    store,
  )
  expect(task.checkpoint).toMatchObject({
    position: 1,
    selected: 1,
    undated: 0,
  })
  expect(task.counts.waiting).toBe(1)
  expect(store).toHaveBeenLastCalledWith([
    expect.objectContaining({
      item: expect.objectContaining({
        directory: 'X-Toolkit/example/2025/01/',
      }),
      request: expect.objectContaining({ createdAt: original.createdAt }),
    }),
  ])
  db.close()
})

test('removes pending media and text when a later capture identifies an excluded reply', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const task = create('page', { text: true })
  const original = post(44)

  await ingestArchivePosts(db, task, [original], async () => {})
  await ingestArchivePosts(
    db,
    task,
    [{ ...original, kind: 'reply', media: [], createdAt: undefined }],
    async () => {},
  )
  expect(task.checkpoint.selected).toBe(0)
  expect(task.counts.waiting).toBe(0)
  expect(await db.count('media')).toBe(0)
  expect(await db.get('posts', [task.id, original.id])).not.toHaveProperty(
    'text',
  )
  db.close()
})

test('moves pending archive files out of the undated folder when the date becomes available', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const task = create()
  const original = post(43)

  await ingestArchivePosts(
    db,
    task,
    [{ ...original, createdAt: undefined }],
    async () => {},
  )
  await ingestArchivePosts(db, task, [original], async () => {})
  expect(task.checkpoint.undated).toBe(0)
  expect(await db.getAll('media')).toMatchObject([
    { directory: 'X-Toolkit/example/2025/01/', status: 'waiting' },
  ])
  db.close()
})

test('latest counts text posts before projecting formats and uses decimal IDs to break ties', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const task = create('page', { scope: { mode: 'latest', limit: 2 } })

  await ingestArchivePosts(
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
  const removed = await finishScan(db, task, 'user')

  expect(removed.map(item => item.postId).sort()).toEqual(['100', '9'])
  const page = await readArchivePage(db, {
    type: 'archive-page',
    id: task.id,
    offset: 0,
  })

  const preview = await readArchivePage(db, {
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
  let db = await openArchiveDatabase(name)
  const task = create()
  const sources: Record<string, DownloadRequest> = {}

  for (let n = 0; n < 10000; n += 100) {
    await ingestArchivePosts(
      db,
      task,
      Array.from({ length: 100 }, (_, i) => post(n + i + 1)),
      async rows => {
        for (const row of rows) {
          if (row.request) {
            sources[getSourceKey(row.item)] = row.request
          }
        }
      },
    )
  }

  await finishScan(db, task, 'end')
  expect(
    (
      await readArchivePage(db, {
        type: 'archive-page',
        id: task.id,
        offset: 9999,
      })
    ).items[0]?.postId,
  ).toBe('1')
  task.download = 'downloading'
  await saveTask(db, task)
  const records: DownloadRecord[] = []
  const ids = new Set<string>()
  let max = 0

  function runner() {
    return createArchiveScheduler(
      {
        async getArchiveSnapshot() {
          return {
            records,
            outstanding: records.length,
          }
        },
        async acknowledgeArchiveSubmissions(refs) {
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
              archiveKey: item?.key,
              directory: item?.directory,
              savedPath: `${item?.directory}file.mp4`,
              displayFilename: 'file.mp4',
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
        async controlArchive() {},
      },
      { read: async () => sources, scheduleArchiveUpdate() {} },
    )
  }

  let scheduler = runner()

  for (let i = 0; i < 220; i++) {
    await scheduler.tick(db)

    if (i === 1) {
      db.close()
      db = await openArchiveDatabase(name)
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

  await ingestArchivePosts(db, next, [post(1), post(10001)], async () => {})
  expect(next.counts).toMatchObject({ waiting: 1, skipped: 1 })
  expect(getAvailableSubmissionCount(999, 30)).toBe(1)
  expect(getAvailableSubmissionCount(0, 100)).toBe(0)
  db.close()
}, 90000)

test('empty API pages advance, repeated cursors pause and search uses bounded windows', async () => {
  const task = create('timeline')

  expect(
    parseApiPage(task, { meta: { result_count: 0, next_token: 'abc' } }),
  ).toEqual({ posts: [], next: 'abc' })
  expect(await advanceCheckpoint(task, 'abc')).toBe('running')
  expect(buildApiUrl(task).searchParams.get('pagination_token')).toBe('abc')
  expect(await advanceCheckpoint(task, 'abc')).toBe('cursor')
  const search = create('search')
  const before = search.checkpoint.before

  expect(await advanceCheckpoint(search)).toBe('running')
  expect(search.checkpoint.before).toBeLessThan(before)
  expect(buildApiUrl(search).searchParams.get('query')).toBe('from:example')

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
      await fetchApiPage(task, 'demo', new AbortController().signal),
    ).toMatchObject({ reason })
  }
})

test('local ZIP imports read stored metadata and deflated posts using bundled codecs', async () => {
  const { BlobWriter, TextReader, ZipWriter } =
    await import('@zip.js/zip.js/lib/zip-core-native.js')
  const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false })

  await writer.add(
    'data/account.js',
    new TextReader(
      'window.YTD.account.part0 = [{"account":{"accountId":"111","username":"example"}}]',
    ),
    { level: 0 },
  )
  await writer.add(
    'data/tweets.js',
    new TextReader(
      'window.YTD.tweets.part0 = [{"tweet":{"id_str":"123","full_text":"Hello"}}]',
    ),
    { level: 6 },
  )
  const archive = new File([await writer.close()], 'archive.zip')
  const data = await readLocalArchive([archive])

  expect(data.profile).toMatchObject(profile)
  expect(data.posts[0]?.text).toBe('Hello')
})

test('offline imports never evaluate scripts or read DMs, and match only the linked photo', async () => {
  expect(normalizeArchiveEntryPath('data/direct-messages.js')).toBeUndefined()
  expect(() => normalizeArchiveEntryPath('data/../tweets.js')).toThrow()
  expect(() =>
    parseDataFile('window.YTD.tweets.part0 = [];alert(1)', 'tweets'),
  ).toThrow()
  const data = await readLocalArchive([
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
  const db = await openArchiveDatabase(crypto.randomUUID())

  await ingestArchivePosts(db, task, data.posts, async () => {})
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

  const row = await projectPost(task, entry, getDateBounds(task.options.scope))

  expect(new Set(row.outputs.map(output => output.item.key)).size).toBe(2)
})

test('rotates three active accounts and respects the shared queue limit', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const owners: string[] = []
  const sources: Record<string, DownloadRequest> = {}

  for (let i = 1; i <= 3; i++) {
    const task = create('page', { stream: true })

    task.profile = { userId: String(i), author: `example${i}` }
    task.created = i
    await ingestArchivePosts(
      db,
      task,
      [
        { ...post(i), ...task.profile },
        { ...post(i + 3), ...task.profile },
      ],
      async rows => {
        for (const row of rows) {
          if (row.request) {
            sources[getSourceKey(row.item)] = row.request
          }
        }
      },
    )
  }

  const scheduler = createArchiveScheduler(
    {
      async getArchiveSnapshot() {
        return {
          records: [],
          outstanding: 999,
        }
      },
      acknowledgeArchiveSubmissions: async () => {},
      async enqueueArchive(task, _, requests) {
        owners.push(task.profile.userId)

        return requests.map(request => ({
          postId: request.postId,
          mediaIndex: request.mediaIndex,
          result: { ok: false as const, error: 'duplicateDownload' },
        }))
      },
      async controlArchive() {},
    },
    { read: async () => sources, scheduleArchiveUpdate() {} },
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
  const next = (custom: Partial<ArchiveOptions> = {}) =>
    createTask(
      {
        type: 'archive-create',
        source: 'timeline',
        profile,
        budget: 3,
        options: {
          ...options,
          ...custom,
          scope: { mode: 'incremental', previousTaskId: previous.id },
        },
      },
      normalizePreferences({}),
      previous,
    )

  const overlap = Date.parse('2025-03-01T12:00:00Z')

  expect(next().checkpoint.after).toBe(overlap)
  expect(next({ formats: ['photo'] }).checkpoint.after).toBe(overlap)
  expect(next({ kinds: ['original', 'reply'] }).checkpoint.after).toBe(0)
  previous.options.formats = ['photo']
  expect(next().checkpoint.after).toBe(0)
  previous.options.formats = options.formats
  previous.counts.failed = 1
  expect(next().checkpoint.after).toBe(0)
  previous.profile.userId = '987'
  expect(next).toThrow('invalid')
})

test('eligible posts paginate before slicing and page selection is bounded and atomic', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const task = create()

  await ingestArchivePosts(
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
  const page = await readArchivePage(db, query)

  expect(page.total).toBe(53)
  expect(page.posts.map(p => p.id)).toEqual(['5', '3', '1'])
  const first = await readArchivePage(db, { ...query, posts: false, offset: 0 })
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
    setPageMediaSelection(db, {
      ...batch,
      sorts: [...sorts.slice(1), 'missing'],
    }),
  ).rejects.toThrow('invalid')
  expect((await readTask(db, task.id)).counts.waiting).toBe(53)
  await setPageMediaSelection(db, batch)
  await setPageMediaSelection(db, batch)
  expect((await readTask(db, task.id)).counts).toMatchObject({
    waiting: 3,
    excluded: 50,
  })
  expect(
    (
      await readArchivePage(db, {
        ...query,
        posts: false,
        offset: 0,
        status: 'waiting',
      })
    ).items.map(i => i.postId),
  ).toEqual(['5', '3', '1'])
  await setPageMediaSelection(db, { ...batch, selected: true })
  expect((await readTask(db, task.id)).counts.waiting).toBe(53)
  db.close()
})

test('history prioritizes downloads and unresolved media after collection ends', () => {
  const task = create()

  expect(getArchivePhase(task)).toBe('scanning')
  task.scan = 'completed'
  task.counts.waiting = 1
  expect(getArchivePhase(task)).toBe('ready')
  task.download = 'downloading'
  expect(getArchivePhase(task)).toBe('downloading')
  task.download = 'paused'
  expect(getArchivePhase(task)).toBe('paused')
  task.download = 'completed'
  task.counts.waiting = 0
  task.counts.review = 1
  expect(getArchivePhase(task)).toBe('attention')
  task.counts.review = 0
  expect(getArchivePhase(task)).toBe('done')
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
    getDateBounds(task.options.scope),
  )

  await legacy.put('posts', row)
  await legacy.put('posts', { ...row, id: '43', eligible: false })
  legacy.close()
  const db = await openArchiveDatabase(name)
  const result = await readArchivePage(db, {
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

test.each(['page', 'local'] as const)(
  'incremental %s selection applies the overlap and cutoff while retaining source positions',
  async source => {
    const db = await openArchiveDatabase(crypto.randomUUID())
    const previous = create(source)

    previous.scan = 'completed'
    previous.download = 'completed'
    previous.checkpoint.latest = '2025-03-02T12:00:00.000Z'
    const incremental = () =>
      createTask(
        {
          type: 'archive-create',
          source,
          profile,
          budget: 5,
          options: {
            ...options,
            scope: { mode: 'incremental', previousTaskId: previous.id },
          },
        },
        normalizePreferences({}),
        previous,
      )
    const task = incremental()
    const rows = [
      post(1),
      { ...post(2), createdAt: '2025-03-01T12:00:00.000Z' },
      { ...post(3), createdAt: '2025-03-03T00:00:00.000Z' },
      { ...post(4), createdAt: new Date(task.checkpoint.before).toISOString() },
      { ...post(5), createdAt: undefined },
    ]

    await ingestArchivePosts(db, task, rows, async () => {})
    expect(task.checkpoint).toMatchObject({
      position: 5,
      selected: 2,
      latest: rows[2]?.createdAt,
    })
    expect((await db.getAll('media')).map(item => item.postId)).toEqual([
      '3',
      '2',
    ])
    previous.counts.failed = 1
    const rescan = incremental()

    await ingestArchivePosts(db, rescan, rows, async () => {})
    expect(rescan.checkpoint.selected).toBe(4)
    db.close()
  },
)

test('archive receipts index confirmed browser names and send unverifiable destinations to review', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const task = create()
  const sources: Record<string, DownloadRequest> = {}
  const records: DownloadRecord[] = []

  await ingestArchivePosts(
    db,
    task,
    [post(1), post(2), post(3)],
    async rows => {
      for (const { item, request } of rows) {
        if (request) {
          sources[getSourceKey(item)] = request
        }
      }
    },
  )
  task.download = 'downloading'
  await finishScan(db, task, 'end')
  const scheduler = createArchiveScheduler(
    {
      async getArchiveSnapshot() {
        return {
          outstanding: 0,
          records,
        }
      },
      async acknowledgeArchiveSubmissions() {},
      async controlArchive() {},
      async enqueueArchive(_, items, requests) {
        return requests.map((request, index) => {
          const item = items[index]

          expect.assert(item?.submission && request.type === 'download-video')
          records.push({
            id: index + 1,
            request,
            archiveKey: item.key,
            archiveRefs: [item.submission],
            directory: item.directory,
            filename: `${item.directory}video.mp4`,
            displayFilename: 'video (1).mp4',
            savedPath:
              index === 0
                ? `${item.directory}video (1).mp4`
                : index === 1
                  ? 'X-Toolkit/other/video (1).mp4'
                  : undefined,
            state: 'complete',
            bytesReceived: 20,
          })

          return {
            postId: request.postId,
            mediaIndex: request.mediaIndex,
            result: { ok: true as const, downloadId: index + 1 },
          }
        })
      },
    },
    { read: async () => sources, scheduleArchiveUpdate() {} },
  )

  await scheduler.tick(db)
  await scheduler.tick(db)
  expect(await readTask(db, task.id)).toMatchObject({
    counts: { saved: 1, review: 2 },
    bytes: 20,
  })
  expect(await db.getAll('files')).toMatchObject([
    { path: 'X-Toolkit/example/2025/01/video (1).mp4' },
  ])
  db.close()
})

test('GIF archive identity includes the requested source quality and output format', async () => {
  const task = create('page')
  const entry = post(42)
  const bounds = getDateBounds(task.options.scope)

  for (const media of entry.media) {
    media.kind = 'animated_gif'
  }

  task.settings.gifDownloadFormat = 'gif'
  task.settings.quality = 'highest'
  const original = await projectPost(task, entry, bounds)

  task.settings.quality = '720p'
  const capped = await projectPost(task, entry, bounds)

  task.settings.gifDownloadFormat = 'mp4'
  const video = await projectPost(task, entry, bounds)

  expect(
    new Set([original, capped, video].map(row => row.outputs[0]?.item.key))
      .size,
  ).toBe(3)
})

test('an already saved file cannot consume session capacity ahead of new sources', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const task = create()
  const { outputs } = await projectPost(
    task,
    post(1),
    getDateBounds(task.options.scope),
  )

  await db.put('files', {
    schemaVersion: 1,
    key: outputs[0]!.item.key,
    path: 'X-Toolkit/example/video.mp4',
    bytes: 123,
    savedAt: Date.now(),
  })
  const stored: string[] = []

  await ingestArchivePosts(db, task, [post(1), post(2)], async rows => {
    stored.push(...rows.map(row => row.item.postId))
  })
  expect(stored).toEqual(['2'])
  expect(task.counts).toMatchObject({ skipped: 1, waiting: 1 })
  db.close()
})

test('archive pagination preserves forward order near the end for media, filters and post covers', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())

  try {
    const task = create()

    await ingestArchivePosts(
      db,
      task,
      Array.from({ length: 125 }, (_, i) => post(i + 1)),
      async () => {},
    )
    const base = { type: 'archive-page' as const, id: task.id, offset: 60 }
    const expected = Array.from({ length: 50 }, (_, i) => String(65 - i))

    for (const filter of [
      {},
      { status: 'waiting' as const },
      { format: MEDIA_KINDS.video },
      { status: 'waiting' as const, format: MEDIA_KINDS.video },
      { posts: true, previews: true },
    ]) {
      const page = await readArchivePage(db, { ...base, ...filter })

      expect(page.total).toBe(125)
      expect(page.items.map(item => item.postId)).toEqual(expected)
      expect(page.posts.map(item => item.id)).toEqual(expected)
    }

    const tail = await readArchivePage(db, { ...base, offset: 122 })

    expect(tail.items.map(item => item.postId)).toEqual(['3', '2', '1'])

    for (const offset of [125, 130]) {
      expect(await readArchivePage(db, { ...base, offset })).toEqual({
        items: [],
        posts: [],
        total: 125,
      })
    }
  } finally {
    db.close()
  }
})
