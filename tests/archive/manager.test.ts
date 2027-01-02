import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import {
  buildOfflinePostHtml,
  formatCsvRow,
} from '~/features/archive/utils/archiveExport'
import {
  createArchiveManager,
  isArchiveCommandAllowed,
} from '~/features/archive/utils/archiveManager'
import { processArchiveMediaByStatus } from '~/features/archive/utils/archiveMediaBatches'
import * as repository from '~/features/archive/utils/archiveRepository'
import {
  commitMediaChanges,
  finishScan,
  ingestArchivePosts,
  openArchiveDatabase,
  readTask,
  setMediaStatus,
} from '~/features/archive/utils/archiveRepository'
import { getSourceKey } from '~/features/archive/utils/archiveScheduler'
import { createTask } from '~/features/archive/utils/task'
import { normalizePreferences } from '~/features/preferences/utils/preferences'
import { ARCHIVE_MEDIA_ACTIONS } from '~/schemas/archive/mediaActions'
import { ARCHIVE_TASK_ACTIONS } from '~/schemas/archive/taskActions'
import 'fake-indexeddb/auto'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type { ArchivePost } from '~/schemas/archive/model'

const { browser } = vi.hoisted(() => ({
  browser: {
    runtime: {
      id: 'test',
      getURL: (path: string) => `chrome-extension://test${path}`,
    },
    tabs: {
      create: vi.fn(),
      get: vi.fn(),
      sendMessage: vi.fn(),
      update: vi.fn(),
    },
    windows: { update: vi.fn() },
    downloads: { search: vi.fn() },
    storage: {
      session: {
        get: vi.fn().mockResolvedValue({}),
        remove: vi.fn(),
        set: vi.fn(),
      },
    },
  },
}))

vi.mock('#imports', () => ({
  browser,
}))
vi.mock('~/features/preferences/utils/downloadPreferences', () => ({
  readDownloadPreferences: async () => normalizePreferences({}),
}))

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
})

const archive = 'chrome-extension://test/archive.html'
const popup = 'chrome-extension://test/popup.html'
const page = {
  url: 'https://x.com/example/media',
  id: 'test',
  frameId: 0,
  tab: { id: 2 },
}
const owner = { url: archive, id: 'test', tab: { id: 5 } }
const profile = { userId: '123', author: 'example' }
const request: Extract<ArchiveRequest, { type: 'archive-create' }> = {
  type: 'archive-create',
  source: 'page',
  profile,
  tabId: 2,
  options: {
    scope: { mode: 'all' },
    kinds: ['original'],
    formats: ['photo'],
    text: true,
    stream: false,
    skip: true,
    layout: 'month',
  },
  budget: 1,
}
const post: ArchivePost = {
  ...profile,
  id: '7',
  kind: 'original',
  completeness: 'full',
  text: '<script>bad()</script>',
  media: [],
}

function setupManager() {
  return createArchiveManager(
    {
      async getArchiveSnapshot() {
        return {
          outstanding: 0,
          records: [],
        }
      },
      acknowledgeArchiveSubmissions: async () => {},
      enqueueArchive: async () => [],
      async controlArchive() {},
    },
    vi.fn(),
  )
}

test('rejects subframes, foreign senders, profile control messages and extension URL lookalikes', () => {
  const context = { extensionId: 'test', archiveUrl: archive, popupUrl: popup }

  expect(isArchiveCommandAllowed('open-archive', page, context)).toBe(true)
  expect(isArchiveCommandAllowed('archive-action', page, context)).toBe(false)
  expect(
    isArchiveCommandAllowed(
      'archive-action',
      { ...owner, url: `${archive}?x` },
      context,
    ),
  ).toBe(false)

  for (const sender of [
    { ...page, frameId: 1 },
    { ...page, id: 'foreign' },
    { ...page, url: 'https://x.com/home' },
    owner,
  ]) {
    expect(
      isArchiveCommandAllowed('archive-capture-posts', sender, context),
    ).toBe(false)
  }
})

test('missing tabs URL still uses the top frame identity, while stale runs and wrong tab IDs are rejected', async () => {
  browser.tabs.get.mockResolvedValue({ id: 2 })
  browser.tabs.sendMessage.mockImplementation(async (_, message) =>
    message.type === 'get-profile' ? profile : true,
  )
  const manager = setupManager()
  const created = await manager.handleArchiveMessage(request, owner)

  if (!('task' in created) || !created.task) {
    throw new Error('create failed')
  }

  const { id, run } = created.task
  const capture = { type: 'archive-capture-posts', id, run, posts: [post] }

  expect(await manager.handleArchiveMessage(capture, page)).toMatchObject({
    ok: true,
  })
  expect(
    await manager.handleArchiveMessage(capture, { ...page, tab: { id: 9 } }),
  ).toMatchObject({ ok: false })
  expect(
    await manager.handleArchiveMessage(
      { ...capture, posts: [{ ...post, userId: '1' }] },
      page,
    ),
  ).toMatchObject({ ok: false })
  expect(
    await manager.handleArchiveMessage(
      { type: 'archive-action', action: ARCHIVE_TASK_ACTIONS.pause, id },
      owner,
    ),
  ).toMatchObject({ ok: true })
  expect(
    await manager.handleArchiveMessage(
      {
        type: 'archive-action',
        action: ARCHIVE_TASK_ACTIONS.resume,
        id,
        tabId: 2,
      },
      owner,
    ),
  ).toMatchObject({ ok: true })
  expect(await manager.handleArchiveMessage(capture, page)).toMatchObject({
    ok: false,
  })
  expect(
    await manager.handleArchiveMessage(
      { type: 'archive-action', action: ARCHIVE_TASK_ACTIONS.cancel, id },
      owner,
    ),
  ).toMatchObject({ ok: true })
})

test('corrupt stored identity rolls back the entire page and preserves the last checkpoint', async () => {
  const db = await openArchiveDatabase(crypto.randomUUID())
  const task = createTask(request, normalizePreferences({}))

  await ingestArchivePosts(db, task, [post], async () => {})
  const row = await db.get('posts', [task.id, post.id])

  if (!row) {
    throw new Error('post missing')
  }

  await db.put('posts', { ...row, userId: 'wrong' })
  await expect(
    ingestArchivePosts(db, task, [{ ...post, id: '8' }, post], async () => {}),
  ).rejects.toThrow()
  expect((await readTask(db, task.id)).checkpoint.position).toBe(1)
  expect(await db.get('posts', [task.id, '8'])).toBeUndefined()
  expect(buildOfflinePostHtml(row, [])).toContain('&lt;script&gt;')
  expect(formatCsvRow(['=1+1', 'a"b'])).toBe('"\'=1+1","a""b"\r\n')
  db.close()
})

test('an API task reserves its budget before fetching, persists the cursor and discards authorization', async () => {
  browser.tabs.get.mockResolvedValue({ id: 2 })
  browser.tabs.sendMessage.mockResolvedValue(profile)
  const fetchPage = vi
    .fn()
    .mockResolvedValue(
      Response.json({ meta: { result_count: 0, next_token: 'next' } }),
    )

  vi.stubGlobal('fetch', fetchPage)
  const manager = setupManager()
  const created = await manager.handleArchiveMessage(
    { ...request, source: 'timeline', access: 'api-fixture-access' },
    owner,
  )

  if (!('task' in created) || !created.task) {
    throw new Error('create failed')
  }

  const { id } = created.task
  const db = await openArchiveDatabase()

  await vi.waitFor(async () => {
    const task = await readTask(db, id)

    expect(task).toMatchObject({
      scan: 'paused',
      reason: 'budget',
      checkpoint: { cursor: 'next', used: 1 },
    })
    expect(JSON.stringify(task)).not.toContain('api-fixture-access')
  })
  expect(fetchPage).toHaveBeenCalledOnce()
  db.close()
})

test('return to collection activates only the bound account and its original window', async () => {
  const manager = setupManager()
  const db = await openArchiveDatabase()
  const task = createTask(request, normalizePreferences({}))

  await ingestArchivePosts(db, task, [post], async () => {})
  browser.tabs.get.mockResolvedValue({ id: 2, url: page.url })
  browser.tabs.sendMessage.mockResolvedValue(profile)
  browser.tabs.update.mockResolvedValue({ id: 2, windowId: 42 })
  const message = { type: 'archive-focus', id: task.id }

  expect(await manager.handleArchiveMessage(message, page)).toMatchObject({
    ok: false,
  })
  expect(await manager.handleArchiveMessage(message, owner)).toMatchObject({
    ok: true,
  })
  expect(browser.tabs.update).toHaveBeenCalledExactlyOnceWith(2, {
    active: true,
  })
  expect(browser.windows.update).toHaveBeenCalledWith(42, { focused: true })
  browser.tabs.sendMessage.mockResolvedValue({ ...profile, userId: '555' })
  expect(await manager.handleArchiveMessage(message, owner)).toMatchObject({
    ok: false,
    error: 'closed',
  })
  browser.tabs.get.mockRejectedValue(new Error('closed'))
  expect(await manager.handleArchiveMessage(message, owner)).toMatchObject({
    ok: false,
    error: 'closed',
  })
  db.close()
})

test('a single retry runs immediately without submitting other waiting, excluded or review items', async () => {
  const db = await openArchiveDatabase()
  const task = createTask(request, normalizePreferences({}))
  const photo = {
    kind: MEDIA_KINDS.photo,
    id: '9',
    imageUrl: 'https://pbs.twimg.com/media/lake.png',
    hasHls: false,
    variants: [],
  } as const
  const sources: Record<string, unknown> = {}

  await ingestArchivePosts(
    db,
    task,
    ['10', '11', '12', '13'].map(id => ({
      ...post,
      id,
      media: [{ ...photo, id, variants: [] }],
    })),
    async rows => {
      for (const { item, request } of rows) {
        sources[getSourceKey(item)] = request
      }
    },
  )
  await finishScan(db, task, 'user')
  const items = await db.getAll('media')
  const [failed, excluded, review] = items

  if (!failed || !excluded || !review) {
    throw new Error('missing')
  }

  setMediaStatus(task, failed, 'failed')
  setMediaStatus(task, excluded, 'excluded')
  setMediaStatus(task, review, 'review')
  task.download = 'completed'
  await commitMediaChanges(db, task, items)
  browser.storage.session.get.mockResolvedValue(sources)
  const enqueueArchive = vi.fn(async () => [])
  const manager = createArchiveManager(
    {
      async getArchiveSnapshot() {
        return {
          outstanding: 0,
          records: [],
        }
      },
      acknowledgeArchiveSubmissions: async () => {},
      enqueueArchive,
      async controlArchive() {},
    },
    vi.fn(),
  )
  const message = {
    type: 'archive-select',
    id: task.id,
    sort: failed.sort,
    action: ARCHIVE_MEDIA_ACTIONS.retry,
  }

  expect(await manager.handleArchiveMessage(message, owner)).toMatchObject({
    ok: true,
    task: { download: 'downloading' },
  })
  await vi.waitFor(async () => {
    expect(enqueueArchive).toHaveBeenCalledOnce()
    expect((await readTask(db, task.id)).download).toBe('pending')
  })
  expect(enqueueArchive).toHaveBeenCalledWith(
    expect.anything(),
    [expect.objectContaining({ sort: failed.sort })],
    expect.anything(),
  )
  expect((await readTask(db, task.id)).counts).toMatchObject({
    waiting: 1,
    review: 2,
    excluded: 1,
  })
  db.close()
})

test.each(['missing', 'unverified', 'renamed'])(
  'local retry claims only the requested attachment and records a %s result',
  async outcome => {
    const db = await openArchiveDatabase()
    const fingerprint = 'a'.repeat(64)
    const task = createTask(
      { ...request, source: 'local', fingerprint },
      normalizePreferences({}),
    )

    await ingestArchivePosts(
      db,
      task,
      ['12', '13'].map(id => ({
        ...post,
        id,
        media: [
          {
            kind: MEDIA_KINDS.photo,
            id,
            imageUrl: 'https://pbs.twimg.com/media/demo.png',
            hasHls: false,
            variants: [],
          },
        ],
      })),
      async () => {},
    )
    await finishScan(db, task, 'end')
    const [, failed] = await db.getAll('media')

    if (!failed) {
      throw new Error('missing')
    }

    setMediaStatus(task, failed, 'failed')
    await commitMediaChanges(db, task, [failed])
    const manager = setupManager()
    const { id, run } = task
    const message = {
      type: 'archive-select',
      id,
      sort: failed.sort,
      action: ARCHIVE_MEDIA_ACTIONS.retry,
    }

    expect(
      await manager.handleArchiveMessage(
        { ...message, fingerprint: 'b'.repeat(64) },
        owner,
      ),
    ).toMatchObject({ ok: false })
    expect(
      await manager.handleArchiveMessage({ ...message, fingerprint }, owner),
    ).toMatchObject({
      ok: true,
      task: { download: 'downloading', tabId: owner.tab.id },
    })
    const claim = { type: 'archive-claim', id, run, fingerprint }
    const result = await manager.handleArchiveMessage(claim, owner)

    if (!('items' in result) || !result.items?.[0]) {
      throw new Error('missing claim')
    }

    const item = result.items[0]

    expect(item.sort).toBe(failed.sort)
    expect(
      await manager.handleArchiveMessage(
        {
          type: 'archive-saved',
          id,
          run,
          submission: item.submission,
          missing: outcome === 'missing',
          result:
            outcome === 'missing'
              ? undefined
              : {
                  bytes: 12,
                  nativeId: 42,
                  path:
                    outcome === 'renamed'
                      ? `${item.directory}photo (1).png`
                      : undefined,
                },
        },
        owner,
      ),
    ).toMatchObject({ ok: true })
    expect(await manager.handleArchiveMessage(claim, owner)).toMatchObject({
      ok: true,
      items: [],
    })
    expect(await readTask(db, id)).toMatchObject({
      download: 'pending',
      counts: {
        waiting: 1,
        unavailable: Number(outcome === 'missing'),
        review: Number(outcome === 'unverified'),
        saved: Number(outcome === 'renamed'),
      },
    })
    expect((await db.get('files', item.key))?.path).toBe(
      outcome === 'renamed' ? `${item.directory}photo (1).png` : undefined,
    )
    db.close()
  },
)

test.each([true, false])(
  'timeline evaluates the 3,200 post cutoff after deduplicating the final page (duplicate %s)',
  async duplicate => {
    const db = await openArchiveDatabase()
    const task = createTask(
      { ...request, source: 'timeline' },
      normalizePreferences({}),
    )

    task.scan = 'paused'
    task.checkpoint.position = 3100
    await db.put('tasks', task)
    const data = Array.from({ length: 100 }, (_, index) => ({
      author_id: profile.userId,
      id: String(duplicate && index === 99 ? 1 : index + 1),
    }))

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ data, meta: { result_count: data.length } }),
      ),
    )
    const manager = setupManager()

    expect(
      await manager.handleArchiveMessage(
        {
          type: 'archive-action',
          action: ARCHIVE_TASK_ACTIONS.resume,
          id: task.id,
          access: 'api-fixture-access',
        },
        owner,
      ),
    ).toMatchObject({ ok: true })
    await vi.waitFor(async () => {
      expect(await readTask(db, task.id)).toMatchObject({
        scan: 'completed',
        reason: duplicate ? 'end' : 'limit',
        checkpoint: { position: duplicate ? 3199 : 3200 },
      })
    })
    db.close()
  },
)

test('checking an archive rejects a same-name file outside the recorded directory', async () => {
  const db = await openArchiveDatabase()
  const task = createTask(request, normalizePreferences({}))
  const photo = {
    kind: MEDIA_KINDS.photo,
    id: '12',
    imageUrl: 'https://pbs.twimg.com/media/demo.png',
    hasHls: false,
    variants: [],
  }

  await ingestArchivePosts(
    db,
    task,
    [{ ...post, media: [photo] }],
    async () => {},
  )
  await finishScan(db, task, 'end')
  const [item] = await db.getAll('media')

  expect.assert(item)
  item.file = {
    schemaVersion: 1,
    key: item.key,
    path: `${item.directory}photo.png`,
    bytes: 20,
    nativeId: 42,
    savedAt: Date.now(),
  }
  task.bytes = 20
  setMediaStatus(task, item, 'saved')
  await commitMediaChanges(db, task, [item])
  // Force validation to fail after scheduling the receipt deletion.
  await expect(
    commitMediaChanges(
      db,
      { ...task, bytes: -1 },
      [{ ...item, status: 'review', file: undefined }],
      [item.file],
    ),
  ).rejects.toThrow()
  expect(await db.get('files', item.key)).toEqual(item.file)
  expect((await db.get('media', [task.id, item.sort]))?.status).toBe('saved')
  expect((await readTask(db, task.id)).bytes).toBe(20)
  browser.downloads.search.mockResolvedValue([
    {
      byExtensionId: 'test',
      filename: '/Downloads/photo.png',
      exists: true,
    },
  ])
  const manager = setupManager()

  expect(
    await manager.handleArchiveMessage(
      {
        type: 'archive-action',
        id: task.id,
        action: ARCHIVE_TASK_ACTIONS.check,
      },
      owner,
    ),
  ).toMatchObject({
    ok: true,
    task: { counts: { saved: 0, review: 1 }, bytes: 0 },
  })
  expect(await db.get('files', item.key)).toBeUndefined()
  db.close()
})

test('session pressure evicts optional retries before refusing active media', async () => {
  const { storeSessionSources, releaseSessionSources } =
    await import('~/features/archive/utils/session')
  const { projectPost, getDateBounds } =
    await import('~/features/archive/utils/archiveFilter')
  const task = createTask(request, normalizePreferences({}))
  const { outputs } = await projectPost(
    task,
    {
      ...post,
      media: [
        {
          kind: MEDIA_KINDS.photo,
          id: '9',
          imageUrl: 'https://pbs.twimg.com/media/lake.png',
          hasHls: false,
          variants: [],
        },
      ],
    },
    getDateBounds(task.options.scope),
  )
  const cached = outputs[0]!
  const image = cached.request

  if (image?.type !== 'download-image') {
    throw new Error('Expected a photo source')
  }

  cached.preview = 'a'.repeat(2 * 1024 * 1024)
  await storeSessionSources([cached], { disposable: true })
  expect(browser.storage.session.set).toHaveBeenCalledWith(
    expect.objectContaining({
      [getSourceKey(cached.item)]: expect.objectContaining({
        disposable: true,
      }),
    }),
  )
  const batch = Array.from({ length: 4 }, (_, i) => ({
    item: { ...cached.item, postId: String(i + 20) },
    request: { ...image, url: 'b'.repeat(1024 * 1024) },
  }))

  await storeSessionSources(batch)
  expect(browser.storage.session.remove).toHaveBeenCalledWith(
    expect.arrayContaining([getSourceKey(cached.item)]),
  )
  expect(batch.every(row => row.item.status === 'waiting')).toBe(true)
  await releaseSessionSources(batch.map(row => row.item))
})

test('accepts current same-origin profile routes after SPA navigation', () => {
  const context = { extensionId: 'test', archiveUrl: archive, popupUrl: popup }
  const sender = {
    ...page,
    url: 'https://x.com/home',
    tab: { id: 2, url: page.url },
  }

  expect(isArchiveCommandAllowed('open-archive', sender, context)).toBe(true)

  for (const url of [
    'https://twitter.com/person',
    'https://x.com/home',
    'https://example.com/person',
  ]) {
    expect(
      isArchiveCommandAllowed(
        'open-archive',
        { ...sender, tab: { id: 2, url } },
        context,
      ),
    ).toBe(false)
  }
})

test('opens, binds and captures only the current profile after same-origin navigation', async () => {
  const sender = {
    ...page,
    url: 'https://x.com/home',
    tab: { id: 2, url: page.url },
  }

  browser.tabs.create.mockResolvedValueOnce(owner.tab)
  browser.tabs.get.mockResolvedValue(sender.tab)
  browser.tabs.sendMessage.mockImplementation(async (_, message) =>
    message.type === 'get-profile' ? profile : true,
  )
  const manager = setupManager()

  expect(
    await manager.handleArchiveMessage({ type: 'open-archive' }, sender),
  ).toMatchObject({ ok: true })
  const created = await manager.handleArchiveMessage(request, owner)

  if (!('task' in created) || !created.task) {
    throw new Error('create failed')
  }

  const { id, run } = created.task
  const capture = { type: 'archive-capture-posts', id, run, posts: [post] }

  for (const url of [
    'https://x.com/home',
    'https://twitter.com/example',
    'https://x.com/another',
  ]) {
    expect(
      await manager.handleArchiveMessage(capture, {
        ...sender,
        tab: { id: 2, url },
      }),
    ).toMatchObject({ ok: false })
  }

  expect(await manager.handleArchiveMessage(capture, sender)).toMatchObject({
    ok: true,
  })
})

test('unrelated scheduler ticks cannot shorten the API page interval', async () => {
  browser.tabs.get.mockResolvedValue({ id: 2 })
  browser.tabs.sendMessage.mockResolvedValue(profile)
  const times: number[] = []

  vi.stubGlobal('fetch', async () => {
    times.push(Date.now())

    return Response.json({
      meta: {
        result_count: 0,
        next_token: times.length === 1 ? 'next' : undefined,
      },
    })
  })
  const manager = setupManager()

  await manager.handleArchiveMessage(
    { ...request, budget: 2, source: 'timeline', access: 'api-fixture-access' },
    owner,
  )
  await vi.waitFor(
    () => {
      manager.scheduleArchiveUpdate()
      expect(times).toHaveLength(2)
    },
    { timeout: 3000 },
  )
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(500)
})

test('retries failed archive opens and reuses the successful connection', async () => {
  const open = vi
    .spyOn(repository, 'openArchiveDatabase')
    .mockRejectedValueOnce(new Error('storage'))

  try {
    const manager = setupManager()
    const list = () =>
      manager.handleArchiveMessage({ type: 'archive-get-tasks' }, owner)
    const [first, second] = await Promise.all([list(), list()])

    expect(first).toMatchObject({ ok: false, error: 'storage' })
    expect(second).toMatchObject({ ok: true })
    await list()
    expect(open).toHaveBeenCalledTimes(2)
  } finally {
    open.mockRestore()
  }
})
test('verifies more than two batches without skipping changed keys or recounting retained files', async () => {
  const db = await openArchiveDatabase()
  const task = createTask(request, normalizePreferences({}))
  const posts = Array.from({ length: 103 }, (_, index) => {
    const id = String(index + 100)

    return {
      ...post,
      id,
      media: [
        {
          id,
          kind: MEDIA_KINDS.photo,
          imageUrl: 'https://pbs.twimg.com/media/lake.png',
          hasHls: false,
          variants: [],
        },
      ],
    }
  })

  await ingestArchivePosts(db, task, posts, async () => {})
  await finishScan(db, task, 'user')
  const items = await db.getAll('media')

  expect(items).toHaveLength(103)

  for (const [index, item] of items.entries()) {
    item.file = {
      schemaVersion: 1,
      key: item.key,
      path: 'X-Toolkit/example/lake.png',
      nativeId: index,
      bytes: 1,
      savedAt: 1,
    }
    setMediaStatus(task, item, 'saved')
  }

  task.bytes = items.length
  await commitMediaChanges(db, task, items)
  const newer = { ...items[0]!.file!, nativeId: 1000 }

  await db.put('files', newer)
  let active = 0
  let peak = 0
  const checked = new Set<number>()

  browser.downloads.search.mockReset().mockImplementation(async ({ id }) => {
    checked.add(id)
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    active--

    return [
      {
        byExtensionId: 'test',
        filename: '/tmp/X-Toolkit/example/lake.png',
        exists: id % 2 === 0,
      },
    ]
  })

  try {
    await processArchiveMediaByStatus(db, task, 'saved', 'verify')
    expect(await db.get('files', newer.key)).toEqual(newer)
    expect(checked.size).toBe(103)
    expect(browser.downloads.search).toHaveBeenCalledTimes(103)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(5)
    expect(task.bytes).toBe(52)
    expect(task.counts.review).toBe(51)
    await processArchiveMediaByStatus(db, task, 'review')
    expect(task.counts.waiting).toBe(51)
  } finally {
    db.close()
    browser.downloads.search.mockReset()
  }
})
