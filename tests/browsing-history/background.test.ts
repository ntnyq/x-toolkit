import { expect, test, vi } from 'vitest'
import { RESUME_MODES } from '~/constants/display'
import { MEDIA_KINDS } from '~/constants/media'
import {
  createHistoryReservationHandler,
  handleHistory,
} from '~/entrypoints/background/browsingHistory'
import {
  getDefaults,
  readTasks,
} from '~/features/browsing-history/utils/repository'
import { DUPLICATE_WINDOWS } from '~/features/browsing/constants'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { ACTIVITY_ACTIONS } from '~/schemas/browsing-history/activity'
import 'fake-indexeddb/auto'
import type { DownloadRecord } from '~/features/downloads/types'

const mock = vi.hoisted(() => ({
  viewer: { viewerId: '72', handle: 'reader', source: 'home' },
  records: [] as DownloadRecord[],
  createTab: vi.fn(),
  resume: undefined as unknown,
}))

vi.mock('#imports', () => ({
  browser: {
    storage: {
      local: {
        async get() {
          return {
            reading: {
              reader: true,
              enabled: true,
              duplicates: true,
              scope: DUPLICATE_WINDOWS.week,
            },
            'player.enabled': true,
            'player.resume': mock.resume ?? RESUME_MODES.auto,
          }
        },
      },
    },
    runtime: {
      id: 'test',
      getURL: (path: string) => `chrome-extension://test${path}`,
      sendMessage: async () => true,
    },
    tabs: {
      create: mock.createTab,
      query: async () => [{ id: 2, url: 'https://x.com/home' }],
      async sendMessage(_: number, message: { type: string }) {
        return message.type === 'visits-viewer' ? mock.viewer : true
      },
    },
  },
}))
vi.mock('~/features/downloads/utils/downloadRecords', () => ({
  downloadRecords: { getValue: async () => mock.records },
}))
const options = {
  id: 'test',
  url: 'chrome-extension://test/options.html#browsing-history',
}
const timeline = {
  ...options,
  url: 'chrome-extension://test/browsing-history.html?viewer=72',
}
const content = {
  ...options,
  url: 'https://x.com/home',
  frameId: 0,
  tab: { id: 2, active: true },
}
const enabled = {
  ...getDefaults({ viewerId: '72', handle: 'reader' }),
  enabled: true,
}
const event = {
  viewerId: '72',
  revision: 1,
  postId: '101',
  media: [{ kind: MEDIA_KINDS.photo }],
  action: 'view',
  center: true,
  source: 'home',
}
const query = {
  type: 'visits-query',
  viewerId: '72',
  filters: { query: '', kind: '', behavior: '' },
}
const save = { type: 'visits-save', preferences: enabled }

test('limits each history operation to its extension surface and verifies the signed-in account', async () => {
  for (const sender of [
    content,
    timeline,
    { ...options, id: 'foreign' },
    { ...options, frameId: 1 },
    { ...options, tab: { incognito: true } },
  ]) {
    expect(await handleHistory(save, sender)).toBe(false)
  }

  expect(
    await handleHistory(
      { ...save, preferences: { ...enabled, viewerId: '73', enabled: false } },
      options,
    ),
  ).toBe(false)
  expect(await handleHistory(save, options)).toBe(true)

  for (const sender of [
    options,
    content,
    { ...timeline, tab: { incognito: true } },
  ]) {
    expect(await handleHistory(query, sender)).toBe(false)
  }

  const record = { type: 'visits-record', event: { ...event, at: Date.now() } }

  for (const sender of [
    options,
    timeline,
    { ...content, frameId: 2 },
    { ...content, url: 'https://x.com/messages' },
    { ...content, url: 'https://example.com' },
    { ...content, tab: { id: 2, active: false } },
    { ...content, tab: { ...content.tab, incognito: true } },
  ]) {
    expect(await handleHistory(record, sender)).toBe(false)
  }

  for (const patch of [
    { viewerId: '73' },
    { source: 'detail' },
    { action: 'open' },
    { at: Date.now() - 31000 },
    { revision: 0 },
  ]) {
    expect(
      await handleHistory(
        { ...record, event: { ...record.event, ...patch } },
        content,
      ),
    ).toBe(false)
  }

  expect(await handleHistory(record, content)).toBe(true)
  const media = {
    type: 'visits-media',
    event: {
      viewerId: '72',
      postId: '101',
      revision: 1,
      source: 'home',
      at: record.event.at,
      media: [{ kind: MEDIA_KINDS.photo, id: '99' }],
    },
  }

  expect(await handleHistory(media, timeline)).toBe(false)
  expect(
    await handleHistory(
      { ...media, event: { ...media.event, revision: 0 } },
      content,
    ),
  ).toBe(false)
  expect(
    await handleHistory(
      { ...media, event: { ...media.event, excerpt: 'unexpected' } },
      content,
    ),
  ).toBe(false)
  expect(await handleHistory(media, content)).toBe(true)
  expect(await handleHistory(query, timeline)).toMatchObject({
    total: 1,
    visits: [{ media: media.event.media, last: record.event.at }],
  })
  const prefs = { ...enabled, revision: 1, paused: true }

  expect(
    await handleHistory(
      { ...save, preferences: { ...prefs, playback: true } },
      timeline,
    ),
  ).toBe(false)
  expect(await handleHistory({ ...save, preferences: prefs }, timeline)).toBe(
    true,
  )
  expect(await handleHistory(record, content)).toBe(false)
  expect(
    await handleHistory(
      { type: 'visits-delete', viewerId: '72', range: {}, expected: 1 },
      timeline,
    ),
  ).toBe(false)
  expect(
    await handleHistory(
      { type: 'visits-pause', viewerId: '72', paused: false },
      content,
    ),
  ).toBe(true)
  const pause = { type: 'visits-pause', viewerId: '72', paused: true }

  for (const sender of [
    options,
    timeline,
    { ...content, tab: { id: 2, active: false } },
    { ...content, frameId: 1 },
  ]) {
    expect(await handleHistory(pause, sender)).toBe(false)
  }

  expect(await handleHistory({ ...pause, viewerId: '73' }, content)).toBe(false)
  expect(await handleHistory({ ...pause, enabled: false }, content)).toBe(false)
  expect(await handleHistory(pause, content)).toBe(true)
  expect(await handleHistory(pause, content)).toBe(false)
  expect(
    await handleHistory({ type: 'visits-scope', viewerId: '72' }, content),
  ).toMatchObject({ ...enabled, paused: true, revision: 4 })
  expect(await handleHistory({ ...pause, paused: false }, content)).toBe(true)
})

test('verifies a replay open against the live tab after same-document navigation', async () => {
  const original = mock.viewer
  const viewer = {
    viewerId: '76',
    handle: 'reader',
    source: 'detail',
    postId: '105',
  }

  mock.viewer = viewer

  try {
    expect(
      await handleHistory(
        { ...save, preferences: { ...enabled, viewerId: viewer.viewerId } },
        options,
      ),
    ).toBe(true)
    const request = {
      type: 'visits-record',
      event: {
        ...event,
        viewerId: viewer.viewerId,
        postId: '105',
        source: 'detail',
        action: 'open',
        at: Date.now(),
        media: [{ kind: MEDIA_KINDS.replay }],
      },
    }
    const sender = {
      ...content,
      tab: { ...content.tab, url: 'https://x.com/mori/status/105' },
    }

    expect(await handleHistory(request, sender)).toBe(true)
    expect(
      await handleHistory(request, { ...sender, url: 'https://example.com/' }),
    ).toBe(false)

    for (const url of [
      'https://x.com/mori/status/104',
      'https://x.com/messages',
      'https://twitter.com/mori/status/105',
    ]) {
      expect(
        await handleHistory(request, {
          ...sender,
          tab: { ...sender.tab, url },
        }),
      ).toBe(false)
    }
  } finally {
    mock.viewer = original
  }
})

test('rechecks account at queue reservation and only links retries of verified tasks', async () => {
  mock.viewer.viewerId = '74'
  const prefs = { ...enabled, viewerId: '74' }

  expect(await handleHistory({ ...save, preferences: prefs }, options)).toBe(
    true,
  )
  expect(
    await handleHistory(
      {
        type: 'visits-record',
        event: { ...event, viewerId: '74', at: Date.now() },
      },
      content,
    ),
  ).toBe(true)
  const record: DownloadRecord = {
    id: -7,
    queueId: -7,
    startedAt: Date.now(),
    filename: 'test.jpg',
    state: DOWNLOAD_STATES.interrupted,
    request: {
      type: 'file-task',
      kind: MEDIA_KINDS.photo,
      postId: '101',
      mediaIndex: 1,
    },
  }

  mock.records = [record]
  const reserve = await createHistoryReservationHandler(content)

  expect.assert(reserve)
  mock.viewer.viewerId = '75'
  await reserve([record])
  expect(await readTasks('74', [record])).toEqual([])
  mock.viewer.viewerId = '74'
  expect(await createHistoryReservationHandler(content, -7)).toBeUndefined()
  await reserve([record])
  expect(await readTasks('74', [record])).toHaveLength(1)
  const live = async (): Promise<DownloadRecord[]> => [
    {
      ...record,
      state: DOWNLOAD_STATES.inProgress,
      bytesReceived: 2,
      totalBytes: 5,
    },
  ]
  const tasks = { type: 'visits-tasks', viewerId: '74' }

  expect(await handleHistory(tasks, timeline, live)).toMatchObject([
    { percent: 40, state: DOWNLOAD_STATES.inProgress },
  ])
  expect(
    await handleHistory({ ...tasks, viewerId: '75' }, timeline, live),
  ).toEqual([])
  expect(await handleHistory(tasks, content, live)).toBe(false)
  expect(await createHistoryReservationHandler(content, -7)).toBeTypeOf(
    'function',
  )
  expect(await createHistoryReservationHandler(content, -8)).toBeUndefined()
})

test.each([
  [RESUME_MODES.off, false],
  [RESUME_MODES.auto, true],
  [RESUME_MODES.ask, true],
  [[RESUME_MODES.auto], false],
  ['invalid', false],
] as const)(
  'accepts playback writes only for enabled resume modes (%j)',
  async (mode, allowed) => {
    mock.resume = mode

    try {
      const operation = {
        action: ACTIVITY_ACTIONS.save,
        id: '999',
        postId: '999',
        duration: 60,
        time: 20,
        at: Date.now(),
      }

      expect(
        await handleHistory(
          {
            type: 'visits-activity',
            viewerId: mock.viewer.viewerId,
            operation,
          },
          content,
        ),
      ).toBe(allowed)
    } finally {
      mock.resume = undefined
    }
  },
)

test('activity requests verify viewer, allowed surface, timestamp and sender', async () => {
  const viewerId = mock.viewer.viewerId
  const request = {
    type: 'visits-activity',
    viewerId,
    operation: { action: ACTIVITY_ACTIONS.lookup, ids: ['123'] },
  }

  expect(await handleHistory(request, content)).toEqual([])

  for (const sender of [
    options,
    { ...content, frameId: 3 },
    { ...content, url: 'https://x.com/messages' },
    { ...content, tab: { ...content.tab, incognito: true } },
    { ...content, url: 'https://x.com/explore' },
  ]) {
    expect(await handleHistory(request, sender)).toBe(false)
  }

  expect(await handleHistory({ ...request, viewerId: '987' }, content)).toBe(
    false,
  )
  const bookmark = {
    ...request,
    operation: {
      action: ACTIVITY_ACTIONS.bookmark,
      id: '123',
      branch: '456',
      ratio: 0.5,
    },
  }

  expect(await handleHistory(bookmark, content)).toBe(true)
  expect(await handleHistory({ ...bookmark, viewerId: '987' }, content)).toBe(
    false,
  )
  expect(
    await handleHistory(bookmark, {
      ...content,
      tab: { ...content.tab, incognito: true },
    }),
  ).toBe(false)
  expect(
    await handleHistory(
      {
        ...request,
        operation: { action: ACTIVITY_ACTIONS.position, id: '123' },
      },
      content,
    ),
  ).toEqual({ branch: '456', ratio: 0.5 })
  const operation = {
    action: ACTIVITY_ACTIONS.save,
    id: '123',
    postId: '321',
    duration: 60,
    time: 20,
    at: Date.now() - 60000,
  }

  expect(await handleHistory({ ...request, operation }, content)).toBe(false)
  expect(
    await handleHistory(
      { ...request, operation: { ...operation, at: Date.now() } },
      content,
    ),
  ).toBe(true)
  expect(
    await handleHistory(
      { ...request, operation: { action: ACTIVITY_ACTIONS.resume, id: '123' } },
      content,
    ),
  ).toBe(20)
})

test('accepts only opted-in rule digests from a verified timeline', async () => {
  const row = {
    owner: '1'.repeat(64),
    repost: false,
    keys: [{ rule: 'post', key: '2'.repeat(64) }],
  }
  const request = {
    type: 'visits-duplicates',
    scope: DUPLICATE_WINDOWS.week,
    viewerId: mock.viewer.viewerId,
    rows: [row],
  }

  expect(await handleHistory(request, options)).toBe(false)
  expect(await handleHistory({ ...request, viewerId: '999' }, content)).toBe(
    false,
  )
  expect(
    await handleHistory(
      { ...request, scope: DUPLICATE_WINDOWS.month },
      content,
    ),
  ).toBe(false)
  expect(
    await handleHistory(
      { ...request, rows: [{ ...row, owner: 'raw text' }] },
      content,
    ),
  ).toBe(false)
  expect(
    await handleHistory(
      {
        ...request,
        rows: [{ ...row, keys: [{ rule: 'video', key: '2'.repeat(64) }] }],
      },
      content,
    ),
  ).toBe(false)
  expect(await handleHistory(request, content)).toEqual([null])
  expect(
    await handleHistory(
      { ...request, rows: [{ ...row, owner: '3'.repeat(64) }] },
      content,
    ),
  ).toEqual(['post'])
})

test('opens a separate author timeline only for the verified X viewer', async () => {
  const { viewerId } = mock.viewer
  const request = { type: 'visits-author', viewerId, author: 'Example_1' }

  expect(await handleHistory(request, content)).toBe(true)
  expect(mock.createTab).toHaveBeenCalledWith({
    url: `chrome-extension://test/browsing-history.html?viewer=${viewerId}#@Example_1`,
  })
  expect(await handleHistory({ ...request, viewerId: '88' }, content)).toBe(
    false,
  )
  expect(await handleHistory({ ...request, author: 'me#other' }, content)).toBe(
    false,
  )
  expect(await handleHistory(request, options)).toBe(false)
  expect(
    await handleHistory(request, {
      ...content,
      tab: { ...content.tab, incognito: true },
    }),
  ).toBe(false)
  expect(mock.createTab).toHaveBeenCalledTimes(1)
})
