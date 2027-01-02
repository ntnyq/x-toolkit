import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import { refreshSources } from '~/features/bookmarks/utils/collect'
import {
  planMedia,
  readLinks,
  readSources,
  submitBatch,
} from '~/features/bookmarks/utils/media'
import {
  commit,
  createAccount,
  describeMedia,
  openLibrary,
} from '~/features/bookmarks/utils/repository'
import {
  countMediaKinds,
  summarizeSelection,
} from '~/features/bookmarks/utils/selectionStats'
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { normalizePreferences } from '~/features/preferences/utils/preferences'
import 'fake-indexeddb/auto'
import type { Observation, StoredBookmark } from '~/schemas/bookmarks/model'

const mock = vi.hoisted(() => ({
  tabs: {
    create: vi.fn(),
    get: vi.fn(),
    sendMessage: vi.fn(),
    remove: vi.fn(),
  },
  sendMessage: vi.fn(),
  getValue: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { runtime: { sendMessage: mock.sendMessage }, tabs: mock.tabs },
}))
vi.mock('~/features/downloads/utils/downloadRecords', () => ({
  downloadRecords: { getValue: mock.getValue },
}))

const settings = normalizePreferences({})
const video: Observation = {
  id: '10',
  userId: '50',
  author: 'bob',
  text: 'private',
  kind: 'original',
  domains: [],
  empty: false,
  completeness: 'full',
  media: [
    {
      kind: MEDIA_KINDS.video,
      id: '88',
      hasHls: false,
      variants: [
        {
          url: 'https://video.twimg.com/ext_tw_video/88/pu/vid/720x720/a.mp4',
          width: 720,
          height: 720,
          bitrate: 100,
        },
      ],
    },
  ],
}

function snapshot(post: Observation): StoredBookmark {
  return {
    ...post,
    media: describeMedia(post),
    first: 1,
    last: 2,
    order: 0,
    groups: [],
    expires: Date.now() + 60000,
  }
}

test('refreshes expired media in an inactive tab and closes the verified source', async () => {
  const viewer = { viewerId: '44', handle: 'sam' }
  const row = { ...snapshot(video), expires: 1 }
  const account = await commit(createAccount(viewer), [row])
  const documentId = crypto.randomUUID()

  vi.stubGlobal('navigator', {
    locks: {
      request(_id: string, _opts: unknown, run: (lock: object) => unknown) {
        return run({})
      },
    },
  })
  mock.tabs.create.mockResolvedValue({ id: 42 })
  mock.tabs.get.mockResolvedValue({ active: false })
  mock.tabs.remove.mockResolvedValue(undefined)
  mock.tabs.sendMessage.mockImplementation(async (_id, { type }) => {
    if (type === 'check-bookmarks') {
      return documentId
    }

    if (type === 'get-page-videos') {
      return {
        posts: [video],
      }
    }

    return {
      viewer,
      documentId,
      visible: false,
    }
  })

  try {
    const next = await refreshSources(account, row)

    expect(mock.tabs.create).toHaveBeenCalledWith({
      url: expect.stringMatching(/^https:\/\/x\.com\/bob\/status\/10#/),
      active: false,
    })
    expect(mock.tabs.remove).toHaveBeenCalledWith(42)
    expect(next.revision).not.toBe(account.revision)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('never creates downloads from restored, stale or mismatched media', async () => {
  const row = snapshot(video)
  const account = await commit(
    createAccount({ viewerId: '123', handle: 'sam' }),
    [row],
  )
  const sources = await readSources(account.viewerId, [row])

  expect(
    planMedia([row], sources, [], settings).items[0]?.request,
  ).toBeUndefined()
  const mismatch = new Map([
    [
      row.id,
      video.media.map(m => ({
        ...m,
        id: '99',
      })),
    ],
  ])

  expect(
    planMedia([row], mismatch, [], settings).items[0]?.request,
  ).toBeUndefined()
  const sourcesByPost = new Map([[row.id, video.media]])
  const expired = planMedia(
    [{ ...row, expires: 1 }],
    sourcesByPost,
    [],
    settings,
  )

  expect(expired.items[0]?.request).toBeUndefined()
  const active = await commit(account, [row], [], sourcesByPost)

  expect((await readSources(active.viewerId, [row])).size).toBe(1)
  expect(
    (await readSources(active.viewerId, [{ ...row, expires: 1 }])).size,
  ).toBe(0)
  const plan = planMedia([row], sourcesByPost, [], settings)

  expect(plan.items[0]?.request).toMatchObject({
    type: 'download-video',
    postId: '10',
  })
  expect(plan.items[0]?.request).not.toHaveProperty('videoTitleContext')
})

test('distinguishes GIF output choices and leaves HLS for the original post', () => {
  const post: Observation = {
    ...video,
    media: [
      {
        id: '55',
        kind: MEDIA_KINDS.animatedGif,
        hasHls: false,
        variants: video.media[0]?.variants ?? [],
      },
      { id: '56', kind: MEDIA_KINDS.video, hasHls: true, variants: [] },
    ],
  }
  const plan = planMedia(
    [snapshot(post)],
    new Map([[post.id, post.media]]),
    [],
    { ...settings, gifDownloadFormat: 'gif' },
  )

  expect(plan.items[0]?.filename).toMatch(/\.gif$/)
  expect(plan.items[1]).toMatchObject({ manual: true, request: undefined })
})

test('caps each confirmed batch at 100 unique outputs and tracks shared posts after native ID replacement', async () => {
  vi.stubGlobal('navigator', {
    locks: {
      request(_id: string, _opts: unknown, run: (lock: object) => unknown) {
        return run({})
      },
    },
  })
  const posts = Array.from({ length: 121 }, (_, i) => ({
    ...video,
    id: String(i + 1),
    media: video.media.map(item => ({
      ...item,
      id: String(Math.max(i, 1)),
    })),
  }))
  const rows = posts.map(snapshot)
  const account = await commit(
    createAccount({ viewerId: '324', handle: 'tester' }),
    rows,
  )
  const plan = planMedia(
    rows,
    new Map(posts.map(p => [p.id, p.media])),
    [],
    settings,
  )

  expect(plan.items).toHaveLength(120)
  const results = plan.items.slice(0, 100).map((item, i) => ({
    postId: item.postId,
    mediaIndex: 1,
    result: { ok: true, downloadId: -i - 1 },
  }))

  mock.sendMessage.mockResolvedValue(results)
  const records = results.map((r, i) => ({
    id: r.result.downloadId,
    startedAt: 20 + i,
    state: DOWNLOAD_STATES.queued,
    filename: 'test.mp4',
  }))

  mock.getValue.mockResolvedValue(records)
  const result = await submitBatch(
    account,
    plan,
    plan.items.map(item => item.key),
    'mp4',
    false,
  )

  expect(result.submitted).toBe(100)
  expect(mock.sendMessage.mock.calls[0]?.[0].requests).toHaveLength(100)
  mock.getValue.mockResolvedValue(
    records.map(r => ({
      ...r,
      request: { type: 'file-task', kind: MEDIA_KINDS.photo },
      progress: { phase: DOWNLOAD_PHASES.permission },
    })),
  )
  const waiting = await readLinks(account.viewerId)

  expect(waiting[0]?.needsImagePermission).toBe(true)
  mock.getValue.mockResolvedValue(
    records.map(r => ({
      ...r,
      id: 100 - r.id,
      queueId: r.id,
      state: DOWNLOAD_STATES.complete,
    })),
  )
  expect(await readLinks(account.viewerId, waiting)).not.toBe(waiting)
  const links = await readLinks(account.viewerId, waiting)

  expect(
    links.filter(link => link.state === DOWNLOAD_STATES.complete),
  ).toHaveLength(101)
  expect(links.some(link => link.needsImagePermission)).toBe(false)
  await commit(account, [], [], new Map(), true)
  expect(await readLinks(account.viewerId)).toEqual([])
})

test('submission associates reordered replies with original posts and preserves the first matching queue record', async () => {
  vi.stubGlobal('navigator', {
    locks: {
      request(_id: string, _opts: unknown, run: (lock: object) => unknown) {
        return run({})
      },
    },
  })
  const posts = [
    video,
    {
      ...video,
      id: '11',
      media: video.media.map(item => ({
        ...item,
        id: '89',
      })),
    },
  ]
  const rows = posts.map(snapshot)
  const account = await commit(
    createAccount({ viewerId: '12123', handle: 'tester' }),
    rows,
  )
  const plan = planMedia(
    rows,
    new Map(posts.map(post => [post.id, post.media])),
    [],
    settings,
  )

  mock.sendMessage.mockResolvedValue([
    {
      postId: '11',
      mediaIndex: 1,
      result: { ok: false, error: 'duplicateDownload' },
    },
    { postId: '10', mediaIndex: 1, result: { ok: true, downloadId: -3 } },
    { postId: '10', mediaIndex: 1, result: { ok: true, downloadId: 456 } },
  ])
  mock.getValue.mockResolvedValue([
    {
      id: 123,
      queueId: -3,
      startedAt: 22,
      state: DOWNLOAD_STATES.complete,
      filename: 'first.mp4',
    },
    {
      id: 456,
      queueId: -3,
      startedAt: 33,
      state: DOWNLOAD_STATES.complete,
      filename: 'other.mp4',
    },
  ])
  expect(
    await submitBatch(
      account,
      plan,
      plan.items.map(item => item.key),
      'mp4',
      false,
    ),
  ).toEqual({ failed: [], skipped: 1, submitted: 1 })
  expect(await readLinks(account.viewerId)).toMatchObject([
    { postId: '10', id: -3, startedAt: 22, filename: 'first.mp4' },
  ])
})

test('summarizes each distinct output once and separates manual and unavailable selections', () => {
  const row = snapshot(video)
  const { items } = planMedia([row, row], new Map(), [], settings)

  expect(countMediaKinds(items).get(MEDIA_KINDS.video)).toBe(1)
  const item = items[0]!
  const summary = summarizeSelection([
    item,
    { ...item, manual: true },
    {
      ...item,
      link: {
        id: 1,
        index: 1,
        postId: row.id,
        startedAt: 1,
        filename: 'test.mp4',
        key: item.key,
        state: DOWNLOAD_STATES.complete,
        needsImagePermission: true,
      },
    },
  ])

  expect(summary).toEqual({
    complete: 1,
    manual: 1,
    unavailable: 1,
    needsImagePermission: true,
  })
})

test('pages receipts across a single post and limits detail reads to that post', async () => {
  const viewer = '332490'

  mock.getValue.mockResolvedValue([])
  const db = await openLibrary()
  const tx = db.transaction('links', 'readwrite')

  for (let i = 0; i < 520; i++) {
    const postId = i < 510 ? '10' : '11'
    const key = String(i)

    await tx.store.put(
      {
        id: i,
        startedAt: 1,
        key,
        index: 1,
        postId,
        filename: key,
        state: DOWNLOAD_STATES.complete,
      },
      [viewer, postId, key],
    )
  }

  await tx.done
  const pages = vi.spyOn(IDBObjectStore.prototype, 'getAll')

  try {
    const keys = new Set<string>()
    const rows = await readLinks(viewer, undefined, {
      keep(link) {
        keys.add(link.key)

        return false
      },
    })

    expect(rows).toEqual([])
    expect(keys.size).toBe(520)
    expect(pages).toHaveBeenCalledTimes(3)
    expect(await readLinks(viewer, undefined, { postId: '11' })).toHaveLength(
      10,
    )
  } finally {
    pages.mockRestore()
  }
})
