import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, test, vi } from 'vitest'
import { csv, offlineRow } from '~/features/archive/archiveExport'
import {
  allowed,
  createArchiveManager,
} from '~/features/archive/archiveManager'
import {
  commitItems,
  finishScan,
  ingest,
  openArchive,
  readTask,
  transition,
} from '~/features/archive/archiveRepository'
import { sourceKey } from '~/features/archive/archiveScheduler'
import { createTask } from '~/features/archive/task'
import { normalizePreferences } from '~/features/preferences/preferences'
import 'fake-indexeddb/auto'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type { ArchivePost } from '~/schemas/archive/model'

const { browser } = vi.hoisted(() => ({
  browser: {
    runtime: {
      id: 'test',
      getURL: (path: string) => `chrome-extension://test${path}`,
    },
    tabs: { get: vi.fn(), sendMessage: vi.fn(), update: vi.fn() },
    windows: { update: vi.fn() },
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
vi.mock('~/features/preferences/downloadPreferences', () => ({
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
      async archiveSnapshot() {
        return {
          outstanding: 0,
          records: [],
        }
      },
      acknowledge: async () => {},
      enqueueArchive: async () => [],
      async performAction() {
        return {
          ok: true,
        }
      },
    },
    vi.fn(),
  )
}

test('rejects subframes, foreign senders, profile control messages and extension URL lookalikes', () => {
  const context = { extensionId: 'test', archiveUrl: archive, popupUrl: popup }

  expect(allowed('open-archive', page, context)).toBe(true)
  expect(allowed('archive-action', page, context)).toBe(false)
  expect(
    allowed('archive-action', { ...owner, url: `${archive}?x` }, context),
  ).toBe(false)

  for (const sender of [
    { ...page, frameId: 1 },
    { ...page, id: 'foreign' },
    { ...page, url: 'https://x.com/home' },
    owner,
  ]) {
    expect(allowed('archive-capture-posts', sender, context)).toBe(false)
  }
})

test('missing tabs URL still uses the top frame identity, while stale runs and wrong tab IDs are rejected', async () => {
  browser.tabs.get.mockResolvedValue({ id: 2 })
  browser.tabs.sendMessage.mockImplementation(async (_, message) =>
    message.type === 'get-profile' ? profile : true,
  )
  const manager = setupManager()
  const created = await manager.handle(request, owner)

  if (!('task' in created) || !created.task) {
    throw new Error('create failed')
  }

  const { id, run } = created.task
  const capture = { type: 'archive-capture-posts', id, run, posts: [post] }

  expect(await manager.handle(capture, page)).toMatchObject({ ok: true })
  expect(
    await manager.handle(capture, { ...page, tab: { id: 9 } }),
  ).toMatchObject({ ok: false })
  expect(
    await manager.handle(
      { ...capture, posts: [{ ...post, userId: '1' }] },
      page,
    ),
  ).toMatchObject({ ok: false })
  expect(
    await manager.handle(
      { type: 'archive-action', action: 'pause', id },
      owner,
    ),
  ).toMatchObject({ ok: true })
  expect(
    await manager.handle(
      { type: 'archive-action', action: 'resume', id, tabId: 2 },
      owner,
    ),
  ).toMatchObject({ ok: true })
  expect(await manager.handle(capture, page)).toMatchObject({ ok: false })
  expect(
    await manager.handle(
      { type: 'archive-action', action: 'cancel', id },
      owner,
    ),
  ).toMatchObject({ ok: true })
})

test('corrupt stored identity rolls back the entire page and preserves the last checkpoint', async () => {
  const db = await openArchive(crypto.randomUUID())
  const task = createTask(request, normalizePreferences({}))

  await ingest(db, task, [post], async () => {})
  const row = await db.get('posts', [task.id, post.id])

  if (!row) {
    throw new Error('post missing')
  }

  await db.put('posts', { ...row, userId: 'wrong' })
  await expect(
    ingest(db, task, [{ ...post, id: '8' }, post], async () => {}),
  ).rejects.toThrow()
  expect((await readTask(db, task.id)).checkpoint.position).toBe(1)
  expect(await db.get('posts', [task.id, '8'])).toBeUndefined()
  expect(offlineRow(row, [])).toContain('&lt;script&gt;')
  expect(csv(['=1+1', 'a"b'])).toBe('"\'=1+1","a""b"\r\n')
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
  const created = await manager.handle(
    { ...request, source: 'timeline', access: 'api-fixture-access' },
    owner,
  )

  if (!('task' in created) || !created.task) {
    throw new Error('create failed')
  }

  const { id } = created.task
  const db = await openArchive()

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
  const db = await openArchive()
  const task = createTask(request, normalizePreferences({}))

  await ingest(db, task, [post], async () => {})
  browser.tabs.get.mockResolvedValue({ id: 2, url: page.url })
  browser.tabs.sendMessage.mockResolvedValue(profile)
  browser.tabs.update.mockResolvedValue({ id: 2, windowId: 42 })
  const message = { type: 'archive-focus', id: task.id }

  expect(await manager.handle(message, page)).toMatchObject({ ok: false })
  expect(await manager.handle(message, owner)).toMatchObject({ ok: true })
  expect(browser.tabs.update).toHaveBeenCalledExactlyOnceWith(2, {
    active: true,
  })
  expect(browser.windows.update).toHaveBeenCalledWith(42, { focused: true })
  browser.tabs.sendMessage.mockResolvedValue({ ...profile, userId: '555' })
  expect(await manager.handle(message, owner)).toMatchObject({
    ok: false,
    error: 'closed',
  })
  browser.tabs.get.mockRejectedValue(new Error('closed'))
  expect(await manager.handle(message, owner)).toMatchObject({
    ok: false,
    error: 'closed',
  })
  db.close()
})

test('a single retry runs immediately without submitting other waiting, excluded or review items', async () => {
  const db = await openArchive()
  const task = createTask(request, normalizePreferences({}))
  const photo = {
    kind: 'photo',
    id: '9',
    imageUrl: 'https://pbs.twimg.com/media/lake.png',
    hasHls: false,
    variants: [],
  } as const
  const sources: Record<string, unknown> = {}

  await ingest(
    db,
    task,
    ['10', '11', '12', '13'].map(id => ({
      ...post,
      id,
      media: [{ ...photo, id, variants: [] }],
    })),
    async rows => {
      for (const { item, request } of rows) {
        sources[sourceKey(item)] = request
      }
    },
  )
  await finishScan(db, task, 'user')
  const items = await db.getAll('media')
  const [failed, excluded, review] = items

  if (!failed || !excluded || !review) {
    throw new Error('missing')
  }

  transition(task, failed, 'failed')
  transition(task, excluded, 'excluded')
  transition(task, review, 'review')
  task.download = 'completed'
  await commitItems(db, task, items)
  browser.storage.session.get.mockResolvedValue(sources)
  const enqueueArchive = vi.fn(async () => [])
  const manager = createArchiveManager(
    {
      async archiveSnapshot() {
        return {
          outstanding: 0,
          records: [],
        }
      },
      acknowledge: async () => {},
      enqueueArchive,
      async performAction() {
        return {
          ok: true,
        }
      },
    },
    vi.fn(),
  )
  const message = {
    type: 'archive-select',
    id: task.id,
    sort: failed.sort,
    action: 'retry',
  }

  expect(await manager.handle(message, owner)).toMatchObject({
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

test('local retry checks the package and claims only the requested attachment', async () => {
  const db = await openArchive()
  const fingerprint = 'a'.repeat(64)
  const task = createTask(
    { ...request, source: 'local', fingerprint },
    normalizePreferences({}),
  )

  await ingest(
    db,
    task,
    ['12', '13'].map(id => ({
      ...post,
      id,
      media: [
        {
          kind: 'photo',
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

  transition(task, failed, 'failed')
  await commitItems(db, task, [failed])
  const manager = setupManager()
  const { id, run } = task
  const message = {
    type: 'archive-select',
    id,
    sort: failed.sort,
    action: 'retry',
  }

  expect(
    await manager.handle({ ...message, fingerprint: 'b'.repeat(64) }, owner),
  ).toMatchObject({ ok: false })
  expect(
    await manager.handle({ ...message, fingerprint }, owner),
  ).toMatchObject({
    ok: true,
    task: { download: 'downloading', tabId: owner.tab.id },
  })
  const claim = { type: 'archive-claim', id, run, fingerprint }
  const result = await manager.handle(claim, owner)

  if (!('items' in result) || !result.items?.[0]) {
    throw new Error('missing claim')
  }

  const item = result.items[0]

  expect(item.sort).toBe(failed.sort)
  expect(
    await manager.handle(
      {
        type: 'archive-saved',
        id,
        run,
        submission: item.submission,
        missing: true,
      },
      owner,
    ),
  ).toMatchObject({ ok: true })
  expect(await manager.handle(claim, owner)).toMatchObject({
    ok: true,
    items: [],
  })
  expect(await readTask(db, id)).toMatchObject({
    download: 'pending',
    counts: { waiting: 1, unavailable: 1 },
  })
  db.close()
})
