import { hash } from 'node:crypto'
import * as fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createCircleManager } from '~/entrypoints/background/interactionCircle'
import * as database from '~/features/interaction-circle/utils/database'
import { getCircleDatabase } from '~/features/interaction-circle/utils/database'
import * as manager from '~/features/interaction-circle/utils/manager'
import {
  collectCircle,
  createCircleProgressTracker,
} from '~/features/interaction-circle/utils/manager'
import { observeCircle } from '~/features/interaction-circle/utils/pageBridge'
import * as recovery from '~/features/interaction-circle/utils/recovery'
import * as repository from '~/features/interaction-circle/utils/repository'
import {
  clearCircleAccount,
  readCircle,
  recoverCircleRuns,
  saveAvatarTab,
} from '~/features/interaction-circle/utils/repository'
import { releaseCircleTab } from '~/features/interaction-circle/utils/tabLifecycle'
import { circleWorkerId } from '~/features/interaction-circle/utils/tabOwnership'
import { RETENTION_MS } from '~/features/interaction-circle/utils/transactions'
import 'fake-indexeddb/auto'
import type { ContentScriptContext } from '#imports'
import type { CircleSourceRun } from '~/features/interaction-circle/utils/repository'
import type { CircleCapturePage } from '~/schemas/interaction-circle/model'

const onMessage = vi.hoisted(() => ({
  addListener: vi.fn(),
  removeListener: vi.fn(),
}))
const local = vi.hoisted(() => ({
  getKeys: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}))
const session = vi.hoisted(() => ({
  getKeys: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}))
const releaseDocument = vi.hoisted(() => vi.fn())
const releaseMessage = vi.hoisted(() => vi.fn())
const tabs = vi.hoisted(() => ({
  onHighlighted: { addListener: vi.fn(), removeListener: vi.fn() },
  onDetached: { addListener: vi.fn(), removeListener: vi.fn() },
  onCreated: { addListener: vi.fn(), removeListener: vi.fn() },
  onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
  onReplaced: { addListener: vi.fn(), removeListener: vi.fn() },
  onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
  document: vi.fn(),
  onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
  create: vi.fn(),
  get: vi.fn(),
  query: vi.fn(),
  sendMessage: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    tabs: {
      ...tabs,
      async sendMessage(
        id: number,
        message: Record<string, unknown>,
        options: unknown,
      ) {
        if (message['type'] === 'circle-release') {
          releaseMessage(id, message, options)

          return releaseDocument(id)
        }

        if (message['identify'] || message['confirm']) {
          return tabs.document(id, message, options)
        }

        const result = await tabs.sendMessage(id, message, options)

        if (message['verify'] && result === message['marker']) {
          return '11111111-1111-4111-8111-111111111111'
        }

        return result
      },
    },
    storage: { session, local },
    runtime: {
      onMessage,
      id: 'xtk',
      getURL: (path: string) => `chrome-extension://xtk${path}`,
    },
  },
}))
const viewer = { viewerId: '1', handle: 'owner' }
const range = { startMs: Date.now() - 10000, endMs: Date.now() + 10000 }
const query = { ownerId: '1', range }
const sender = {
  id: 'xtk',
  frameId: 0,
  url: 'chrome-extension://xtk/options.html',
}
const start = { type: 'circle-start', viewer, range }

function page(id: string, time = range.startMs): CircleCapturePage {
  return {
    posts: [{ id, time }],
    events: [
      {
        actionPostId: id,
        peerId: '2',
        direction: 'outgoing',
        kind: 'reply',
        occurredAtMs: time,
      },
    ],
    profiles: [],
    advanced: false,
    terminal: false,
    excluded: 0,
  }
}

async function advanceUntil(check: () => boolean, stepMs = 650) {
  for (let tick = 0; tick < 200 && !check(); tick++) {
    await new Promise<void>(resolve => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(stepMs)
  }

  expect(check()).toBe(true)
}

async function runScan() {
  let finished = false
  const done = collectCircle(
    crypto.randomUUID(),
    viewer,
    range,
    new AbortController().signal,
  ).then(() => {
    finished = true
  })

  await advanceUntil(() => finished)
  await done
}

let url = ''

function verificationAttempts() {
  return tabs.sendMessage.mock.calls
    .filter(([, message]) => message['verify'])
    .map(([id]) => id)
}

function replyFromOwnedDocument(_: number, message: Record<string, unknown>) {
  const documentId = '11111111-1111-4111-8111-111111111111'

  return message['confirm']
    ? { documentId, workerId: message['workerId'] }
    : documentId
}

beforeEach(async () => {
  vi.resetAllMocks()
  tabs.document.mockImplementation(replyFromOwnedDocument)

  for (const area of [session, local]) {
    const values = new Map<string, unknown>()

    area.getKeys.mockImplementation(async () => [...values.keys()])

    area.get.mockImplementation(async key =>
      key === null
        ? Object.fromEntries(values)
        : {
            [key]: values.get(key),
          },
    )
    area.set.mockImplementation(async patch => {
      for (const [key, value] of Object.entries(patch)) {
        values.set(key, value)
      }
    })
    area.remove.mockImplementation(async key => values.delete(key))
  }

  await clearCircleAccount('1')
  await (await getCircleDatabase()).clear('maintenance')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  tabs.create.mockImplementation(async options => {
    url = options.url

    return {
      id: 5,
    }
  })
  tabs.get.mockImplementation(async () => ({
    url,
    active: false,
  }))
  releaseDocument.mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()

  if (tabs.remove.mock.calls.length) {
    throw new Error('Circle cleanup must never close a browser tab')
  }
})

test('requires two old pages or two duplicate batches without cursor progress', () => {
  const run: CircleSourceRun = {
    ...query,
    runId: 'run',
    source: 'replies',
    pages: 0,
    posts: 0,
    status: 'running',
    excluded: 0,
    updatedAtMs: Date.now(),
    url: '',
  }
  const accept = createCircleProgressTracker(run)

  accept(page('1', 1))
  accept(page('2'))
  accept(page('2'))
  accept({ ...page('2'), advanced: true })
  expect(run.status).toBe('running')
  accept(page('2'))
  accept(page('2'))
  expect(run).toMatchObject({ status: 'idle', posts: 2, pages: 6 })
  const next = createCircleProgressTracker(run)

  next(page('3', 1))
  next(page('4', 2))
  expect(run.status).toBe('boundary')
})

test('polls past the second page, stops on rate limit and releases only verified documents', async () => {
  let n = 0

  tabs.get.mockResolvedValue({ active: false })
  tabs.sendMessage.mockImplementation(async (_, message) => {
    expect(message.url).toBe(url)

    if (message.verify) {
      return message.marker
    }

    n++

    return n === 5
      ? { marker: message.marker, error: 'rateLimit' }
      : {
          marker: message.marker,
          viewer,
          page: { ...page(String(n)), terminal: n === 4 },
        }
  })
  const done = collectCircle(
    crypto.randomUUID(),
    viewer,
    range,
    new AbortController().signal,
  )

  await advanceUntil(() => releaseDocument.mock.calls.length === 2)
  await done
  expect(tabs.create).toHaveBeenCalledTimes(2)
  expect(tabs.create.mock.calls[0]?.[0]).toMatchObject({ active: false })
  expect(tabs.sendMessage.mock.calls[2]?.[1]).toMatchObject({ scroll: true })
  const result = await readCircle(query)

  expect(result.totals.total).toBe(4)
  expect(result.runs.map(run => run.status)).toEqual(
    expect.arrayContaining(['end', 'rateLimit']),
  )
})

test('rejects untrusted callers, invalid ranges and concurrent tasks, then cancels before clearing', async () => {
  const handle = createCircleManager()

  expect(
    await handle(start, { ...sender, url: 'https://x.com/home' }),
  ).toMatchObject({ ok: false })
  expect(
    await handle({ ...start, range: { startMs: 2, endMs: 1 } }, sender),
  ).toMatchObject({ ok: false })
  const result = await handle(start, sender)

  expect(result).toMatchObject({ ok: true })
  expect(await handle(start, sender)).toMatchObject({ error: 'busy' })
  const delayed = Promise.withResolvers<unknown>()

  tabs.sendMessage.mockImplementation(async (_, message) =>
    message.verify ? message.marker : delayed.promise,
  )
  await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0)
  const clear = handle({ type: 'circle-clear', ownerId: '1' }, sender)

  await Promise.resolve()
  delayed.resolve({ marker: new URL(url).hash, viewer, page: page('11') })
  expect(await clear).toEqual({ ok: true })
  expect(await readCircle(query)).toMatchObject({ participants: 0, runs: [] })
  expect(tabs.create).toHaveBeenCalledTimes(1)
})

test('preserves a tab visible at script startup after the user hides it', async () => {
  url = `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`
  const doc = Object.assign(new EventTarget(), { hidden: false })

  vi.stubGlobal('location', new URL(url))
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', new EventTarget())
  observeCircle({
    addEventListener(target: EventTarget, type: string, fn: EventListener) {
      target.addEventListener(type, fn)
    },
    onInvalidated: vi.fn(),
  } as unknown as ContentScriptContext)
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  const poll = onMessage.addListener.mock.calls[0]![0]

  tabs.sendMessage.mockImplementation(
    async (_, message) =>
      new Promise(resolve => poll(message, { id: 'xtk' }, resolve)),
  )
  expect(await releaseCircleTab(5, url)).toBe(true)
  expect(releaseDocument).not.toHaveBeenCalled()
})

test.each(['ready', 'unavailable', 'taken'])(
  'retries cleanup before clearing an account when the receiver becomes %s',
  async state => {
    const handle = createCircleManager()

    tabs.sendMessage
      .mockRejectedValueOnce(new Error('Receiver not ready'))
      .mockImplementation(async (_, { marker }) => {
        if (state === 'unavailable') {
          return new Promise(() => {})
        }

        return state === 'ready' ? marker : { marker, error: 'detached' }
      })
    await handle(start, sender)
    await advanceUntil(() => tabs.create.mock.calls.length > 0, 0)
    let finished = false
    const clear = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
      result => {
        finished = true

        return result
      },
    )

    await advanceUntil(() => finished, 50)
    expect(await clear).toEqual({ ok: true })
    expect(tabs.sendMessage.mock.calls.length).toBeGreaterThan(1)
    expect(releaseDocument).toHaveBeenCalledTimes(state === 'ready' ? 1 : 0)
    expect(await readCircle(query)).toMatchObject({ participants: 0, runs: [] })
    expect(await recoverCircleRuns()).toEqual([])
  },
)

test('retries a loading about:blank timeline until the target document can verify ownership', async () => {
  const handle = createCircleManager()

  tabs.get.mockResolvedValueOnce({
    active: false,
    url: 'about:blank',
    status: 'loading',
  })
  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  await handle(start, sender)
  await advanceUntil(() => tabs.create.mock.calls.length > 0, 0)
  let finished = false
  const clear = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
    result => {
      finished = true

      return result
    },
  )

  await advanceUntil(() => finished, 50)
  expect(await clear).toEqual({ ok: true })
  expect(tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(
    5,
    expect.objectContaining({ verify: true, url }),
    { frameId: 0 },
  )
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  expect(await recoverCircleRuns()).toEqual([])
})

test.each(['get', 'query', 'recheck', 'remove'])(
  'bounds cleanup when %s stalls and ignores late tab replies after account deletion',
  async phase => {
    const handle = createCircleManager()

    await handle({ ...query, type: 'circle-query' }, sender)
    url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    await saveAvatarTab('1', { tabId: 5, url })
    const delayed = Promise.withResolvers<unknown>()
    const tab = { id: 5, active: false, url }

    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)

    if (phase === 'query') {
      tabs.get.mockRejectedValue(new Error('Lookup failed'))
      tabs.query.mockReturnValue(delayed.promise)
    } else if (phase === 'remove') {
      releaseDocument.mockReturnValue(delayed.promise)
    } else {
      tabs.get.mockReturnValue(delayed.promise)

      if (phase === 'recheck') {
        tabs.get.mockResolvedValueOnce(tab)
      }
    }

    let finished = false
    const clear = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
      result => {
        finished = true

        return result
      },
    )

    await advanceUntil(() => tabs.get.mock.calls.length > 0)
    await vi.advanceTimersByTimeAsync(5000)
    await advanceUntil(() => finished, 0)
    expect(await clear).toEqual({ ok: true })
    expect(await recoverCircleRuns()).toEqual([])
    delayed.resolve(phase === 'query' ? [tab] : tab)
    await vi.advanceTimersByTimeAsync(5000)
    expect(releaseDocument).toHaveBeenCalledTimes(phase === 'remove' ? 1 : 0)
  },
)

test('only retries pending portrait tabs belonging to the cleared account', async () => {
  const handle = createCircleManager()

  await handle({ type: 'circle-query', ...query }, sender)
  url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
  await saveAvatarTab('1', { tabId: 5, url })
  await saveAvatarTab('2', { tabId: 6, url })

  try {
    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
    let finished = false
    const clear = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
      result => {
        finished = true

        return result
      },
    )

    await advanceUntil(() => finished)
    expect(await clear).toEqual({ ok: true })
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await recoverCircleRuns()).toMatchObject([
      { tabId: 6, avatarOwnerId: '2' },
    ])
  } finally {
    await clearCircleAccount('2')
  }
})

test('retries slow timeline verification on restart without replacing the source status', async () => {
  tabs.get.mockResolvedValue({ active: false })
  tabs.sendMessage.mockImplementation(async (_, { marker, verify }) => {
    if (verify) {
      await new Promise(resolve => setTimeout(resolve, 1500))

      return marker
    }

    return {
      marker,
      error: 'rateLimit',
    }
  })

  await runScan()
  await vi.advanceTimersByTimeAsync(2000)
  expect(releaseDocument).not.toHaveBeenCalled()
  const request = { type: 'circle-query', ...query }

  tabs.sendMessage.mockRejectedValueOnce(new Error('Receiver unavailable'))
  await createCircleManager()(request, sender)
  expect(releaseDocument).not.toHaveBeenCalled()
  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  expect(await createCircleManager()(request, sender)).toMatchObject({
    runs: [{ status: 'rateLimit' }],
  })
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  expect(await recoverCircleRuns()).toEqual([])
})

test('rechecks ownership before retrying interrupted timeline cleanup even with a visible URL', async () => {
  url = `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`
  await repository.saveCircle({
    ...query,
    runId: crypto.randomUUID(),
    source: 'replies',
    status: 'running',
    updatedAtMs: Date.now(),
    tabId: 5,
    url,
    pages: 0,
    posts: 0,
    excluded: 0,
  })
  const request = { type: 'circle-query', ...query }

  tabs.sendMessage
    .mockRejectedValueOnce(new Error('Not ready'))
    .mockResolvedValue(false)
  await createCircleManager()(request, sender)
  expect(await createCircleManager()(request, sender)).toMatchObject({
    runs: [{ status: 'interrupted' }],
  })
  expect(tabs.sendMessage).toHaveBeenCalledTimes(2)
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await recoverCircleRuns()).toEqual([])
})

test.each(['circle-cancel', 'circle-clear'])(
  '%s interrupts an unanswered poll and ignores late data',
  async type => {
    const delayed = Promise.withResolvers<unknown>()

    tabs.sendMessage
      .mockReturnValueOnce(delayed.promise)
      .mockImplementation(async (_, message) => message.marker)
    const handle = createCircleManager()
    const started = await handle(start, sender)

    if (!('runId' in started)) {
      throw new Error('Scan failed to start')
    }

    await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0)
    const command =
      type === 'circle-clear'
        ? { type, ownerId: '1' }
        : { type, runId: started.runId }
    let finished = false
    const stopped = handle(command, sender).then(result => {
      finished = true

      return result
    })

    await advanceUntil(() => finished, 0)
    expect(await stopped).toEqual({ ok: true })
    delayed.resolve({ marker: new URL(url).hash, viewer, page: page('11') })
    await vi.advanceTimersByTimeAsync(0)
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await readCircle(query)).toMatchObject({
      participants: 0,
      runs: type === 'circle-clear' ? [] : [{ status: 'cancelled' }],
    })
  },
)

test('preserves a timeline tab activated then hidden while a cancelled poll was pending', async () => {
  const delayed = Promise.withResolvers<unknown>()
  const handle = createCircleManager()
  let taken = false

  tabs.sendMessage.mockImplementation(async (_, { marker, verify }) => {
    if (!verify) {
      return delayed.promise
    }

    return taken ? { marker, error: 'detached' } : marker
  })
  const started = await handle(start, sender)

  if (!('runId' in started)) {
    throw new Error('Scan failed to start')
  }

  await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0)
  taken = true
  expect(
    await handle({ type: 'circle-cancel', runId: started.runId }, sender),
  ).toEqual({ ok: true })
  delayed.resolve({ marker: new URL(url).hash, error: 'detached' })
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(tabs.sendMessage).toHaveBeenLastCalledWith(
    5,
    expect.objectContaining({ verify: true, url }),
    { frameId: 0 },
  )
  expect(await recoverCircleRuns()).toEqual([])
})

test('allows the next poll a full response window after a slow local write', async () => {
  const save = repository.saveCircle
  let now = Date.now()

  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.spyOn(repository, 'saveCircle').mockImplementation(async (run, batch) => {
    await save(run, batch)

    if (batch) {
      now += 21_000
    }
  })
  tabs.sendMessage.mockImplementation(async (_, { marker, verify, scroll }) => {
    if (verify) {
      return marker
    }

    return marker.includes('replies/') && !scroll
      ? { viewer, marker, page: page('11') }
      : { marker, error: 'rateLimit' }
  })
  await runScan()
  expect((await readCircle(query)).runs).toMatchObject([
    { source: 'replies', status: 'rateLimit', pages: 1 },
  ])
  expect(tabs.create).toHaveBeenCalledOnce()
})

test('times out a stalled poll and continues with the next source', async () => {
  tabs.sendMessage
    .mockReturnValueOnce(new Promise(() => {}))
    .mockImplementation(async (_, { marker, verify }) =>
      verify ? marker : { marker, error: 'rateLimit' },
    )
  await runScan()
  expect(tabs.create).toHaveBeenCalledTimes(2)
  expect((await readCircle(query)).runs.map(run => run.status)).toEqual(
    expect.arrayContaining(['timeout', 'rateLimit']),
  )
})

test.each(['accountChanged', 'detached'])(
  'stops on %s without writing an action',
  async status => {
    if (status === 'detached') {
      tabs.get.mockImplementation(async () => ({
        active: true,
        url,
      }))
    }

    tabs.sendMessage.mockImplementation(async (_, message) =>
      message.verify
        ? message.marker
        : {
            marker: message.marker,
            viewer: { ...viewer, viewerId: '9' },
            page: page('1'),
          },
    )
    const done = collectCircle(
      crypto.randomUUID(),
      viewer,
      range,
      new AbortController().signal,
    )

    await advanceUntil(() => tabs.get.mock.calls.length > 0)
    await done
    expect(await readCircle(query)).toMatchObject({
      participants: 0,
      runs: [{ status }],
    })
    expect(releaseDocument).toHaveBeenCalledTimes(status === 'detached' ? 0 : 1)
  },
)

test('accepts only top-level regular circle pages for standalone queries', async () => {
  const handle = createCircleManager()
  const pageSender = {
    ...sender,
    url: 'chrome-extension://xtk/interaction-circle.html',
    tab: { id: 42 },
  }
  const request = { ...query, type: 'circle-query' }

  expect(await handle(request, pageSender)).toMatchObject({
    ok: true,
    participants: 0,
  })

  for (const change of [
    { frameId: 1 },
    { tab: { incognito: true } },
    { url: `${pageSender.url}.fake` },
  ]) {
    expect(await handle(request, { ...pageSender, ...change })).toMatchObject({
      error: 'invalidSender',
    })
  }
})

test.each([
  ['2', false],
  ['9', false],
  ['2', true],
] as const)(
  'checks the profile ID (%s) and retains the avatar checkpoint on cleanup failure (%s)',
  async (userId, failCleanup) => {
    const avatarUrl = 'https://pbs.twimg.com/profile_images/1/p_normal.jpg'

    tabs.sendMessage.mockImplementation(async (_, { marker, verify }) => {
      if (verify) {
        if (failCleanup && marker.includes('profile/')) {
          releaseDocument.mockRejectedValueOnce(new Error('Busy tab'))
        }

        return marker
      }

      if (marker.includes('profile/')) {
        return {
          marker,
          viewer,
          profile: { userId, handle: 'peer', avatarUrl },
        }
      }

      const batch = page('11')

      batch.terminal = true
      batch.events[0]!.kind = 'mention'
      batch.profiles.push({ userId: '2', handle: 'peer' })

      if (!marker.includes('replies/')) {
        batch.events = []
      }

      return {
        marker,
        viewer,
        page: batch,
      }
    })
    await runScan()
    const result = await readCircle(query)

    expect(result.ranking[0]?.profile?.avatarUrl).toBe(
      userId === '2' ? avatarUrl : undefined,
    )
    expect(result.totals.total).toBe(1)
    expect(result.runs).toHaveLength(5)
    expect(tabs.create).toHaveBeenLastCalledWith({
      active: false,
      url: expect.stringMatching(
        /^https:\/\/x\.com\/peer#xtk-circle-profile\//,
      ),
    })
    expect(releaseDocument).toHaveBeenCalledTimes(6)
    expect(await recoverCircleRuns()).toMatchObject(
      failCleanup ? [{ tabId: 5, url }] : [],
    )
  },
)

test.each(['owned', 'active', 'detached', 'navigated'])(
  'startup releases only a verified avatar tab (%s)',
  async state => {
    url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    await saveAvatarTab('1', { tabId: 5, url })
    tabs.get.mockResolvedValue({
      active: state === 'active',
      url: state === 'navigated' ? 'https://x.com/home' : url,
    })
    tabs.sendMessage.mockImplementation(async (_, message) =>
      message.verify && state !== 'detached' ? message.marker : false,
    )
    const handle = createCircleManager()

    expect(
      await handle({ type: 'circle-query', ...query }, sender),
    ).toMatchObject({ ok: true, runs: [] })
    expect(releaseDocument).toHaveBeenCalledTimes(state === 'owned' ? 1 : 0)
    expect(await recoverCircleRuns()).toEqual([])
  },
)

test('polls live counters without reading IndexedDB and loads the full ranking after cancellation', async () => {
  const handle = createCircleManager()
  const request = { type: 'circle-query', ...query }
  const started = await handle(start, sender)

  if (!('runId' in started)) {
    throw new Error('Scan failed to start')
  }

  tabs.sendMessage.mockImplementation(async (_, { marker, verify }) =>
    verify
      ? marker
      : {
          marker,
          viewer,
          page: page('11'),
        },
  )
  using saves = vi.spyOn(repository, 'saveCircle')
  await advanceUntil(() => saves.mock.calls.some(([, batch]) => batch), 25)
  await saves.mock.results[saves.mock.calls.findIndex(([, batch]) => !!batch)]!
    .value
  await vi.advanceTimersByTimeAsync(0)
  const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction')

  try {
    for (let i = 0; i < 3; i++) {
      const result = await handle(
        i ? { type: 'circle-progress', ownerId: '1' } : request,
        sender,
      )

      expect(result).toMatchObject({
        activeRunId: started.runId,
        runs: [{ posts: 1 }],
      })
      expect(result).not.toHaveProperty('ranking')
    }

    expect(transaction).not.toHaveBeenCalled()
  } finally {
    transaction.mockRestore()
  }

  expect(await handle({ ...request, ownerId: '3' }, sender)).toMatchObject({
    participants: 0,
    runs: [],
  })
  const cancel = handle({ type: 'circle-cancel', runId: started.runId }, sender)

  await advanceUntil(() => releaseDocument.mock.calls.length > 0)
  await cancel
  expect(await handle(request, sender)).toMatchObject({
    participants: 1,
    ranking: [{ peerId: '2' }],
    runs: [{ status: 'cancelled' }],
  })
})

test('retries an idle snapshot when the final write completes during the read', async () => {
  const handle = createCircleManager()
  const request = { type: 'circle-query', ...query }
  const progress = { type: 'circle-progress', ownerId: '1' }
  const snapshot = await readCircle(query)
  const delayed = Promise.withResolvers<typeof snapshot>()
  const read = vi
    .spyOn(repository, 'readCircle')
    .mockReturnValueOnce(delayed.promise)
  const pending = handle(request, sender)

  await advanceUntil(() => read.mock.calls.length > 0)
  const finalWrite = Promise.withResolvers<void>()

  vi.spyOn(manager, 'collectCircle').mockImplementationOnce(async runId => {
    await finalWrite.promise
    await repository.saveCircle(
      {
        ...query,
        runId,
        source: 'replies',
        pages: 1,
        posts: 1,
        status: 'end',
        excluded: 0,
        updatedAtMs: Date.now(),
        url: '',
      },
      page('45'),
    )
  })
  const started = await handle(start, sender)

  expect(started.ok).toBe(true)
  expect(await handle(progress, sender)).toHaveProperty('activeRunId')
  finalWrite.resolve()
  let isIdle = false

  for (let i = 0; i < 100 && !isIdle; i++) {
    await new Promise<void>(resolve => setImmediate(resolve))
    isIdle = !('activeRunId' in (await handle(progress, sender)))
  }

  expect(isIdle).toBe(true)
  delayed.resolve(snapshot)
  expect(await pending).toMatchObject({
    participants: 1,
    ranking: [{ peerId: '2' }],
  })
  expect(read).toHaveBeenCalledTimes(2)
})

test('reports a failed final checkpoint only to the owner and resets it on clear', async () => {
  const handle = createCircleManager()

  vi.spyOn(manager, 'collectCircle').mockRejectedValueOnce(new Error('storage'))
  await handle(start, sender)
  await new Promise<void>(resolve => setImmediate(resolve))
  const request = { type: 'circle-query', ...query }

  expect(await handle(request, sender)).toMatchObject({ hasFailed: true })
  expect(await handle({ ...request, ownerId: '2' }, sender)).toMatchObject({
    hasFailed: false,
  })
  await handle({ type: 'circle-clear', ownerId: '1' }, sender)
  expect(await handle(request, sender)).toMatchObject({ hasFailed: false })
})

test.each(['before verification', 'after verification'])(
  'retains the avatar checkpoint when tab lookup fails %s and retries on restart',
  async phase => {
    url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    const tab = { tabId: 5, url }
    const request = { type: 'circle-query', ...query }

    await saveAvatarTab('1', tab)
    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)

    if (phase === 'after verification') {
      tabs.get.mockResolvedValueOnce({ active: false, url })
    }

    tabs.get.mockRejectedValueOnce(new Error('Temporary failure'))
    tabs.query.mockResolvedValue([{ id: 5, active: false, url }])
    await createCircleManager()(request, sender)
    expect(releaseDocument).not.toHaveBeenCalled()
    expect(await recoverCircleRuns()).toMatchObject([tab])

    await createCircleManager()(request, sender)
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await recoverCircleRuns()).toEqual([])
  },
)

test.each([
  ['activation before script startup', { active: true }],
  ['private browsing', { incognito: true }],
  ['navigation', { url: 'https://x.com/home' }],
  ['pending navigation', { pendingUrl: 'https://x.com/home' }],
] as const)(
  'relinquishes a tab when the fallback query shows %s',
  async (_, state) => {
    url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    const request = { type: 'circle-query', ...query }

    await saveAvatarTab('1', { tabId: 5, url })
    tabs.get.mockRejectedValueOnce(new Error('Temporary failure'))
    tabs.query.mockResolvedValueOnce([{ id: 5, active: false, url, ...state }])
    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
    await createCircleManager()(request, sender)
    await createCircleManager()(request, sender)

    expect(releaseDocument).not.toHaveBeenCalled()
    expect(tabs.sendMessage).not.toHaveBeenCalled()
    expect(await recoverCircleRuns()).toEqual([])
  },
)

test.each([2, 10])(
  'recovers an accessible tab across restarts behind %i stalled verifications',
  async count => {
    const urls = new Map<number, string>()

    for (let tabId = 10; tabId <= 10 + count; tabId++) {
      const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      urls.set(tabId, url)
      await saveAvatarTab('1', { tabId, url })
    }

    tabs.get.mockImplementation(async id => ({
      active: false,
      url: urls.get(id),
    }))
    tabs.sendMessage.mockImplementation(async (id, message) =>
      id === 10 ? message.marker : new Promise(() => {}),
    )

    for (let attempt = 0; attempt < 3; attempt++) {
      let finished = false
      const request = createCircleManager()(
        { ...query, type: 'circle-query' },
        sender,
      ).then(result => {
        finished = true

        return result
      })

      await advanceUntil(() => finished, 25)
      expect(await request).toMatchObject({ ok: true })
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
    expect(await recoverCircleRuns()).toHaveLength(count)
  },
)

test('verifies and releases an owned document on startup without AbortSignal.any', async () => {
  url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
  await saveAvatarTab('1', { tabId: 33, url })
  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!

  try {
    Object.defineProperty(AbortSignal, 'any', { value: undefined })
    await createCircleManager()({ ...query, type: 'circle-query' }, sender)
    expect(tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(
      33,
      expect.objectContaining({ verify: true, url }),
      { frameId: 0 },
    )
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(33)
    expect(await recoverCircleRuns()).toEqual([])
  } finally {
    Object.defineProperty(AbortSignal, 'any', descriptor)
  }
})

test('recovers an interrupted timeline on the next startup after a status batch aborts', async () => {
  url = `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`
  await repository.saveCircle({
    ...query,
    runId: crypto.randomUUID(),
    source: 'replies',
    status: 'running',
    updatedAtMs: Date.now(),
    tabId: 5,
    url,
    pages: 0,
    posts: 0,
    excluded: 0,
  })
  const update = IDBObjectStore.prototype.put
  const spy = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      const request = update.apply(this, args)

      queueMicrotask(() => this.transaction.abort())

      return request
    })
  const command = { ...query, type: 'circle-query' }

  try {
    expect(await createCircleManager()(command, sender)).toMatchObject({
      ok: true,
      runs: [{ status: 'interrupted' }],
    })
    expect(spy).toHaveBeenCalledOnce()
    expect(tabs.get).not.toHaveBeenCalled()
  } finally {
    spy.mockRestore()
  }

  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  expect(await createCircleManager()(command, sender)).toMatchObject({
    runs: [{ status: 'interrupted' }],
  })
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
})

test.each(['avatar', 'query'])(
  'preserves the request error when a profile read aborts during %s',
  async action => {
    const get = IDBObjectStore.prototype.get
    let request: IDBRequest
    const spy = vi
      .spyOn(IDBObjectStore.prototype, 'get')
      .mockImplementationOnce(function (this: IDBObjectStore, ...args) {
        request = get.apply(this, args)
        queueMicrotask(() => request.transaction!.abort())

        return request
      })

    try {
      const operation =
        action === 'avatar'
          ? repository.saveCircleAvatar('1', { userId: '2', handle: 'peer' })
          : readCircle(query)
      const error = await operation.catch(error => error)

      expect(error).toMatchObject({ name: 'AbortError' })
      expect(error).toBe(request!.error)
    } finally {
      spy.mockRestore()
    }

    expect(await readCircle(query)).toMatchObject({ participants: 0 })
  },
)

async function restartCircleManager() {
  let finished = false
  const request = createCircleManager()(
    { ...query, type: 'circle-query' },
    sender,
  ).then(result => {
    finished = true

    return result
  })

  await advanceUntil(() => finished, 25)
  expect(await request).toMatchObject({ ok: true })
}

test('reaches a later tab across worker restarts when stalled tabs cannot save retry counts', async () => {
  const urls = new Map<number, string>()
  const marker = `#xtk-circle-profile/${crypto.randomUUID()}`

  for (let tabId = 10; tabId <= 16; tabId++) {
    const url = `https://x.com/peer${tabId}${marker}`

    urls.set(tabId, url)
    await saveAvatarTab('1', { tabId, url })
  }

  tabs.get.mockImplementation(async id => ({
    active: false,
    url: urls.get(id),
  }))
  tabs.sendMessage.mockImplementation(async (id, message) =>
    id === 10 ? message.marker : new Promise(() => {}),
  )
  const spy = vi
    .spyOn(repository, 'deferCircleTabCleanup')
    .mockRejectedValue(new DOMException('Quota exceeded', 'QuotaExceededError'))

  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      await restartCircleManager()
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
    expect(await recoverCircleRuns()).toHaveLength(6)
    expect(session.set).toHaveBeenCalledWith({
      circleCleanupNextTab: {
        key: expect.stringMatching(/^10:[a-f0-9]{64}$/),
        revision: expect.any(Number),
      },
    })
  } finally {
    spy.mockRestore()
  }
})

test.each(['shrinks', 'changes order'])(
  'resumes at the first skipped tab on the next startup when the queue %s',
  async change => {
    const urls = new Map<number, string>()

    for (let tabId = 10; tabId <= 17; tabId++) {
      const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      urls.set(tabId, url)
      await saveAvatarTab('1', { tabId, url })
    }

    tabs.get.mockImplementation(async id => ({
      active: false,
      url: urls.get(id),
    }))
    tabs.sendMessage.mockImplementation(async (id, message) =>
      id === 17 || id === 10 ? message.marker : new Promise(() => {}),
    )
    const defer = repository.deferCircleTabCleanup
    const spy = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(async run => {
        if (change === 'changes order' && run.tabId === 16) {
          return defer(run)
        }

        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      })

    try {
      await restartCircleManager()
      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(17)
      expect(tabs.get).not.toHaveBeenCalledWith(10)
      expect(await recoverCircleRuns()).toHaveLength(7)
      tabs.get.mockClear()
      await restartCircleManager()
      expect(tabs.get).toHaveBeenNthCalledWith(1, 10)
      expect(releaseDocument.mock.calls).toEqual([[17], [10]])
      expect(await recoverCircleRuns()).toHaveLength(6)
    } finally {
      spy.mockRestore()
    }
  },
)

test.each([false, true])(
  'continues past stalled checkpoints across accounts when the skipped tab ID is reused: %s',
  async reused => {
    const getProfileUrl = () =>
      `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    const skipped = { tabId: reused ? 16 : 18, url: getProfileUrl() }
    const checkpoint = JSON.stringify([
      'avatarTabs',
      '1',
      skipped.tabId,
      skipped.url,
    ])

    using _digest = vi
      .spyOn(crypto.subtle, 'digest')
      .mockReturnValue(new Promise<ArrayBuffer>(() => {}))
    const url = getProfileUrl()
    const spy = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockRejectedValue(
        new DOMException('Quota exceeded', 'QuotaExceededError'),
      )

    try {
      for (let tabId = 11; tabId <= 16; tabId++) {
        await saveAvatarTab('2', { tabId, url: getProfileUrl() })
      }

      await saveAvatarTab('1', skipped)
      await saveAvatarTab('1', { tabId: 10, url })
      tabs.get.mockImplementation(async id =>
        id === 10 ? { url, active: false } : new Promise(() => {}),
      )
      tabs.sendMessage.mockImplementation(async (_, message) => message.marker)

      await restartCircleManager()
      expect(tabs.get.mock.calls.flat()).toEqual([16, 15, 14, 13, 12, 11])
      expect(releaseDocument).not.toHaveBeenCalled()
      expect(session.set).toHaveBeenCalledExactlyOnceWith({
        circleCleanupNextTab: {
          key: `${skipped.tabId}:${hash('sha256', checkpoint)}`,
          revision: expect.any(Number),
        },
      })

      tabs.get.mockClear()
      await restartCircleManager()
      expect(tabs.get).toHaveBeenNthCalledWith(1, skipped.tabId)
      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)

      await restartCircleManager()
      await restartCircleManager()
      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
      expect(await recoverCircleRuns()).toHaveLength(7)
    } finally {
      spy.mockRestore()
      await clearCircleAccount('2')
    }
  },
)

test.each(['duplicate marker', 'missing marker'])(
  'continues rotation past a checkpoint with a %s when retry writes fail',
  async scenario => {
    const getProfileUrl = () =>
      `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    const first = getProfileUrl()
    const skipped =
      scenario === 'duplicate marker'
        ? { tabId: 16, url: first }
        : { tabId: 17, url: 'https://x.com/peer' }
    const url = getProfileUrl()
    const spy = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockRejectedValue(
        new DOMException('Quota exceeded', 'QuotaExceededError'),
      )

    try {
      for (let tabId = 11; tabId <= 16; tabId++) {
        await saveAvatarTab('2', {
          tabId,
          url: tabId === 16 ? first : getProfileUrl(),
        })
      }

      await saveAvatarTab('1', skipped)
      await saveAvatarTab('1', { tabId: 10, url })
      tabs.get.mockImplementation(async id =>
        id === 10 ? { url, active: false } : new Promise(() => {}),
      )
      tabs.sendMessage.mockImplementation(async (_, message) => message.marker)

      await restartCircleManager()
      expect(tabs.get).not.toHaveBeenCalledWith(10)
      expect(releaseDocument).not.toHaveBeenCalled()
      await restartCircleManager()
      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
      await restartCircleManager()
      await restartCircleManager()
      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
      expect(await repository.readAvatarTabs('2')).toHaveLength(6)
      expect(await repository.readAvatarTabs('1')).toHaveLength(
        scenario === 'duplicate marker' ? 1 : 0,
      )
      expect(tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(
        10,
        expect.objectContaining({ verify: true, url }),
        { frameId: 0 },
      )
    } finally {
      spy.mockRestore()
      await clearCircleAccount('2')
    }
  },
)

for (const writes of [
  'success',
  'partial failure',
  'failure',
  'delayed failure',
  'delayed success',
]) {
  test.each([4, 5, 6, 7, 8, 9, 10, 11, 12])(
    `finishes a 950 ms verification after three timeouts with ${writes} and %i tabs`,
    async size => {
      const urls = new Map<number, string>()

      for (let id = 10; id < 10 + size; id++) {
        const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

        urls.set(id, url)
        await saveAvatarTab('1', { tabId: id, url })
      }

      tabs.get.mockImplementation(async id => ({
        active: false,
        url: urls.get(id),
      }))
      tabs.sendMessage.mockImplementation(async (id, message) => {
        if (id !== 10) {
          return new Promise(() => {})
        }

        await new Promise(resolve => setTimeout(resolve, 950))

        return message.marker
      })
      const defer = repository.deferCircleTabCleanup

      using _defer = vi
        .spyOn(repository, 'deferCircleTabCleanup')
        .mockImplementation(async run => {
          if (writes.startsWith('delayed')) {
            await new Promise(resolve => setTimeout(resolve, 120))
          }

          if (
            writes === 'success'
            || writes === 'delayed success'
            || (writes === 'partial failure' && run.tabId! % 2 === 0)
          ) {
            return defer(run)
          }

          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        })

      for (
        let attempt = 0;
        attempt < 8 && !releaseDocument.mock.calls.length;
        attempt++
      ) {
        await restartCircleManager()
      }

      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
    },
  )
}

for (const scenario of [
  'delayed success',
  'delayed failure',
  'slow session read',
]) {
  const slowRead = scenario === 'slow session read'
  const sizes = slowRead
    ? [4, 5, 6, 7, 8, 9, 10, 11, 12]
    : [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]

  test.each(sizes)(
    `resumes interrupted verification with ${scenario} and %i tabs`,
    async size => {
      if (slowRead) {
        const get = session.get.getMockImplementation()!

        session.get.mockImplementation(async key => {
          await new Promise(resolve => setTimeout(resolve, 80))

          return get(key)
        })
      }

      for (let tabId = 10; tabId < 10 + size; tabId++) {
        await saveAvatarTab('1', {
          tabId,
          url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
        })
      }

      tabs.get.mockResolvedValue({ active: false })
      tabs.sendMessage.mockImplementation(async (id, message) => {
        if (id !== 10 && slowRead) {
          return new Promise(() => {})
        }

        const delayMs = id === 10 && !slowRead ? 150 : 950

        await new Promise(resolve => setTimeout(resolve, delayMs))

        return id === 10 ? message.marker : undefined
      })
      const defer = repository.deferCircleTabCleanup

      using _defer = vi
        .spyOn(repository, 'deferCircleTabCleanup')
        .mockImplementation(async run => {
          await new Promise(resolve =>
            setTimeout(resolve, slowRead ? 1100 : 120),
          )

          if (scenario === 'delayed success') {
            return defer(run)
          }

          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        })

      for (
        let attempt = 0;
        attempt < 8 && !releaseDocument.mock.calls.length;
        attempt++
      ) {
        await restartCircleManager()
      }

      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
    },
  )
}

test.each(['succeeds', 'fails'])(
  'starts no more retry writes after the deadline when the previous batch %s',
  async outcome => {
    for (let tabId = 10; tabId < 16; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    tabs.get.mockReturnValue(new Promise(() => {}))
    using writes = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 1500))

        if (outcome === 'fails') {
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        }
      })
    let finished = false
    const clear = createCircleManager()(
      { type: 'circle-clear', ownerId: '2' },
      sender,
    ).then(result => {
      finished = true

      return result
    })

    await advanceUntil(() => tabs.get.mock.calls.length === 3, 0)
    await vi.advanceTimersByTimeAsync(2000)
    expect(tabs.get).toHaveBeenCalledTimes(6)
    expect(writes).toHaveBeenCalledTimes(3)
    expect(finished).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(writes).toHaveBeenCalledTimes(3)
    await advanceUntil(() => finished, 0)
    expect(await clear).toEqual({ ok: true })
    expect(await recoverCircleRuns()).toHaveLength(6)
  },
)

test.each(
  ['active', 'removed', 'refused', 'navigated'].flatMap(phase =>
    ['succeeds', 'fails'].map(outcome => ({
      phase,
      outcome,
    })),
  ),
)(
  'releases a completed $phase checkpoint even when an earlier retry $outcome after the deadline',
  async ({ phase, outcome }) => {
    const urls = new Map<number, string>()

    for (let id = 10; id <= 13; id++) {
      const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      urls.set(id, url)
      await saveAvatarTab('1', { tabId: id, url })
    }

    let firstStartup = true
    let removed = false

    releaseDocument.mockImplementation(async () => {
      removed = true
    })
    tabs.get.mockImplementation(async id => {
      if (id !== 10) {
        return new Promise(() => {})
      }

      if (removed) {
        throw new Error('No tab')
      }

      return {
        active: phase === 'active' && firstStartup,
        url:
          phase === 'navigated' && firstStartup
            ? 'https://x.com/home'
            : urls.get(id),
      }
    })
    tabs.query.mockResolvedValue([])
    tabs.sendMessage.mockImplementation(async (_, msg) =>
      phase === 'refused' && firstStartup ? { error: 'detached' } : msg.marker,
    )
    const original = repository.deferCircleTabCleanup

    using _defer = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(async run => {
        await new Promise(resolve => setTimeout(resolve, 1500))

        if (outcome === 'fails') {
          throw new Error('transaction abort')
        }

        await original(run)
      })
    await restartCircleManager()
    expect((await recoverCircleRuns()).map(run => run.tabId)).not.toContain(10)
    firstStartup = false
    await restartCircleManager()
    expect(releaseDocument).toHaveBeenCalledTimes(phase === 'removed' ? 1 : 0)
    expect((await recoverCircleRuns()).map(r => r.tabId)).not.toContain(10)
  },
)

test.each(['success', 'failure'])(
  'releases an interrupted timeline after delayed retry write %s without changing its status',
  async outcome => {
    for (let tabId = 11; tabId <= 13; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    await repository.saveCircle({
      ...query,
      runId: crypto.randomUUID(),
      source: 'replies',
      status: 'running',
      updatedAtMs: Date.now(),
      tabId: 10,
      url: `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`,
      pages: 0,
      posts: 0,
      excluded: 0,
    })
    tabs.get.mockImplementation(async id =>
      id === 10 ? { active: true } : new Promise(() => {}),
    )
    const defer = repository.deferCircleTabCleanup

    using _defer = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(async run => {
        await new Promise(resolve => setTimeout(resolve, 1500))

        if (outcome === 'failure') {
          throw new Error('transaction abort')
        }

        await defer(run)
      })
    await restartCircleManager()
    expect(await readCircle(query)).toMatchObject({
      runs: [{ status: 'interrupted', cleanupPending: false }],
    })
    expect((await recoverCircleRuns()).map(run => run.tabId)).not.toContain(10)
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each([
  'get',
  'set',
  'slow',
  'none',
  'local read',
  'local write',
  'stale local',
  'stale session',
])(
  'rotates after partial retry write failures with storage condition %s',
  async phase => {
    for (let id = 10; id <= 16; id++) {
      await saveAvatarTab('1', {
        tabId: id,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    if (phase === 'local read') {
      local.get.mockImplementation(async key => {
        if (key === 'circleCleanupNextTab') {
          throw new Error('unavailable')
        }

        return {}
      })
    }

    if (phase === 'local write' || phase === 'stale local') {
      if (phase === 'stale local') {
        await local.set({ circleCleanupNextTab: `10:${'a'.repeat(64)}` })
      }

      local.set.mockRejectedValue(new Error('quota'))
    }

    if (phase === 'stale session') {
      await session.set({ circleCleanupNextTab: `10:${'a'.repeat(64)}` })
      session.set.mockRejectedValue(new Error('quota'))
    }

    if (phase === 'set') {
      session.set.mockRejectedValue(new Error('quota'))
    }

    if (phase === 'get' || phase === 'slow') {
      const get = session.get.getMockImplementation()!

      session.get.mockImplementation(async key => {
        if (key !== 'circleCleanupNextTab') {
          return get(key)
        }

        if (phase === 'slow') {
          return new Promise(() => {})
        }

        throw new Error('quota')
      })
    }

    tabs.get.mockImplementation(async id =>
      id === 10 ? { active: false } : new Promise(() => {}),
    )
    tabs.sendMessage.mockImplementation(async (_, msg) => msg.marker)
    const original = repository.deferCircleTabCleanup

    using _defer = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(async run => {
        if (run.tabId! >= 14) {
          throw new Error('transaction abort')
        }

        await original(run)
      })

    for (let i = 0; i < 6 && !releaseDocument.mock.calls.length; i++) {
      await restartCircleManager()
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
  },
)

test.each([
  'both fail',
  'local stalled',
  'set fail',
  'normal',
  'local get fail',
  'session both fail',
])(
  'uses the latest valid cleanup position when storage reports %s',
  async phase => {
    for (let id = 10; id <= 22; id++) {
      await saveAvatarTab('1', {
        tabId: id,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    tabs.get.mockImplementation(async id =>
      id === 10 ? { active: false } : new Promise(() => {}),
    )
    tabs.sendMessage.mockImplementation(async (_, m) => m.marker)
    using _spy = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockRejectedValue(new Error('quota'))
    await restartCircleManager()
    expect(tabs.get).not.toHaveBeenCalledWith(10)
    expect(local.set.mock.calls[0]![0]).toEqual(session.set.mock.calls[0]![0])
    expect(local.set.mock.calls[0]![0].circleCleanupNextTab.key).toMatch(/^16:/)

    if (phase === 'both fail' || phase === 'set fail') {
      local.set.mockRejectedValue(new Error('quota'))
    }

    if (phase === 'both fail') {
      local.remove.mockRejectedValue(new Error('unable to remove'))
    }

    if (phase === 'local stalled') {
      local.set.mockReturnValue(new Promise(() => {}))
    }

    if (phase === 'local get fail') {
      local.get.mockImplementation(async key => {
        if (key === 'circleCleanupNextTab') {
          throw new Error('unavailable')
        }

        return {}
      })
    }

    if (phase === 'session both fail') {
      session.set.mockRejectedValue(new Error('quota'))
      session.remove.mockRejectedValue(new Error('remove'))
    }

    await restartCircleManager()
    expect(tabs.get).not.toHaveBeenCalledWith(10)
    const first = session.set.mock.calls[0]![0].circleCleanupNextTab
    const next = session.set.mock.calls[1]![0].circleCleanupNextTab

    expect(next.revision).toBeGreaterThan(first.revision)
    expect(next.key).toMatch(/^10:/)

    for (let i = 0; i < 6 && !releaseDocument.mock.calls.length; i++) {
      await restartCircleManager()
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
  },
)

test.each(['resolve', 'reject'])(
  'keeps a newer position when an older local write finishes late: %s',
  async outcome => {
    for (let tabId = 10; tabId <= 22; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    tabs.get.mockReturnValue(new Promise(() => {}))
    using _defer = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockRejectedValue(new Error('quota'))
    const write = local.set.getMockImplementation()!
    const delayed = Promise.withResolvers<void>()

    local.set.mockImplementationOnce(async patch => {
      await delayed.promise

      return write(patch)
    })
    await restartCircleManager()
    await restartCircleManager()
    const latest = session.set.mock.calls.at(-1)![0]

    expect(latest.circleCleanupNextTab.key).toMatch(/^10:/)

    if (outcome === 'resolve') {
      delayed.resolve()
    } else {
      delayed.reject(new Error('old write failed'))
    }

    await vi.advanceTimersByTimeAsync(0)
    expect(await local.get('circleCleanupNextTab')).toEqual(latest)
    expect(local.remove).not.toHaveBeenCalled()
  },
)

test.each(['local', 'session'])(
  'honors a newer reset over a live stale %s key',
  async area => {
    for (let tabId = 10; tabId <= 13; tabId++) {
      const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      await saveAvatarTab('1', { tabId, url })

      if (tabId === 10) {
        const key = `10:${hash('sha256', JSON.stringify(['avatarTabs', '1', 10, url]))}`
        const stale = area === 'local' ? local : session
        const current = area === 'local' ? session : local

        await stale.set({ circleCleanupNextTab: { revision: 1, key } })
        await current.set({ circleCleanupNextTab: { revision: 2, key: null } })
      }
    }

    tabs.get.mockResolvedValue({ active: true })
    await restartCircleManager()
    expect(tabs.get).toHaveBeenNthCalledWith(1, 13)
  },
)

test('still removes a retired avatar when the release store cannot be written', async () => {
  const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

  await saveAvatarTab('1', { tabId: 10, url })
  const put = IDBObjectStore.prototype.put

  using _abort = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = put.apply(this, args)

      if (this.name === 'releasedTabs') {
        this.transaction.abort()
      }

      return request
    })
  tabs.get.mockResolvedValue({ active: true })
  await restartCircleManager()
  expect(await recoverCircleRuns()).toEqual([])
  expect(releaseDocument).not.toHaveBeenCalled()
})

test.each([0, 1, 3])(
  'skips rotation storage for %i checkpoints even when both position reads stall',
  async size => {
    for (let tabId = 10; tabId < 10 + size; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    session.get.mockReturnValue(new Promise(() => {}))
    local.get.mockReturnValue(new Promise(() => {}))
    tabs.get.mockResolvedValue({ active: true })
    let done = false
    const result = createCircleManager()(
      { ...query, type: 'circle-query' },
      sender,
    ).then(response => {
      done = true

      return response
    })

    await advanceUntil(() => done, 0)
    expect(await result).toMatchObject({ ok: true })
    expect(session.get).not.toHaveBeenCalledWith('circleCleanupNextTab')
    expect(local.get).not.toHaveBeenCalledWith('circleCleanupNextTab')
  },
)

for (const failure of [
  'none',
  'avatar',
  'timeline',
  'avatar double abort',
  'timeline double abort',
  'avatar stalled',
  'timeline stalled',
]) {
  const stalled = failure.endsWith('stalled')
  const doubleAbort = failure.endsWith('double abort')

  test.each(
    stalled ? ['reload', 'same'] : ['reload', 'same', 'clear', 'unrelated'],
  )(
    `preserves a user-owned tab across %s after a delayed retry and ${failure} transaction abort`,
    async phase => {
      const timeline = failure.startsWith('timeline')
      const profileUrl = timeline
        ? `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`
        : `https://x.com/owner#xtk-circle-profile/${crypto.randomUUID()}`

      if (timeline) {
        await repository.saveCircle({
          ...query,
          runId: crypto.randomUUID(),
          source: 'replies',
          status: 'interrupted',
          updatedAtMs: Date.now(),
          tabId: 10,
          url: profileUrl,
          pages: 0,
          posts: 0,
          excluded: 0,
          cleanupPending: true,
        })
      }

      for (let id = timeline ? 11 : 10; id <= 13; id++) {
        await saveAvatarTab('1', {
          tabId: id,
          url:
            id === 10
              ? profileUrl
              : `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
        })
      }

      function mount(hidden: boolean) {
        const doc = Object.assign(new EventTarget(), { hidden })

        vi.stubGlobal('location', new URL(profileUrl))
        vi.stubGlobal('document', doc)
        vi.stubGlobal('window', new EventTarget())
        observeCircle({
          addEventListener(
            target: EventTarget,
            type: string,
            fn: EventListener,
          ) {
            target.addEventListener(type, fn)
          },
          onInvalidated: vi.fn(),
        } as unknown as ContentScriptContext)
        doc.hidden = true
        doc.dispatchEvent(new Event('visibilitychange'))
        const poll = onMessage.addListener.mock.calls.at(-1)![0]

        tabs.sendMessage.mockImplementation(
          async (_, message) =>
            new Promise(resolve => poll(message, { id: 'xtk' }, resolve)),
        )
      }

      try {
        const { put, delete: remove } = IDBObjectStore.prototype
        let aborted = false
        let guardAborts = 0

        using _abortTimeline = vi
          .spyOn(IDBObjectStore.prototype, 'put')
          .mockImplementation(function (this: IDBObjectStore, ...args) {
            const request = put.apply(this, args)
            const value = args[0]

            if (doubleAbort && this.name === 'releasedTabs') {
              guardAborts++
              this.transaction.abort()
            }

            if (
              timeline
              && this.name === 'runs'
              && value.tabId === 10
              && value.cleanupPending === false
              && !aborted
            ) {
              aborted = true
              this.transaction.abort()
            }

            return request
          })
        using _abortAvatar = vi
          .spyOn(IDBObjectStore.prototype, 'delete')
          .mockImplementation(function (this: IDBObjectStore, ...args) {
            const request = remove.apply(this, args)
            const key = args[0]

            if (
              failure.startsWith('avatar')
              && this.name === 'avatarTabs'
              && Array.isArray(key)
              && key[1] === 10
              && !aborted
            ) {
              aborted = true
              this.transaction.abort()
            }

            return request
          })
        mount(false)
        tabs.get.mockImplementation(async id =>
          id === 10
            ? { active: false, url: profileUrl }
            : new Promise(() => {}),
        )
        const original = repository.deferCircleTabCleanup

        using _defer = vi
          .spyOn(repository, 'deferCircleTabCleanup')
          .mockImplementation(async run => {
            if (stalled) {
              return new Promise<void>(() => {})
            }

            await new Promise(r => setTimeout(r, 1500))
            await original(run)
          })
        const handle = createCircleManager()
        let done = false
        const first = handle({ ...query, type: 'circle-query' }, sender).then(
          () => (done = true),
        )

        await advanceUntil(() => done, 25)
        await first
        _defer.mockRestore()

        const pending = doubleAbort
        const key = `circleReleased:${hash('sha256', JSON.stringify([10, profileUrl]))}`
        const checkpoints = await repository.readPendingCircleTabs('1')
        const avatars = await repository.readAvatarTabs('1')

        expect(done).toBe(true)
        expect(aborted).toBe(failure !== 'none')
        expect(guardAborts).toBe(doubleAbort ? 2 : 0)
        expect(checkpoints.some(tab => tab.tabId === 10)).toBe(pending)
        expect(avatars.some(tab => tab.tabId === 10)).toBe(pending && !timeline)
        expect((await local.get(key))[key]).toBe(pending ? true : undefined)
        expect(tabs.sendMessage).toHaveBeenCalledOnce()
        expect(releaseDocument).not.toHaveBeenCalled()

        if (phase !== 'same') {
          mount(true)
        }

        if (phase === 'clear' || phase === 'unrelated') {
          done = false
          const clear = handle(
            { type: 'circle-clear', ownerId: phase === 'clear' ? '1' : '2' },
            sender,
          ).then(() => (done = true))

          await advanceUntil(() => done, 50)
          await clear
        } else {
          await restartCircleManager()
        }

        expect(releaseDocument).not.toHaveBeenCalledWith(10)
      } finally {
        vi.unstubAllGlobals()
      }
    },
  )
}

test.each(['reject', 'timeout', 'released'])(
  'keeps a verified tab when the release backup reports %s',
  async phase => {
    const profileUrl = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

    await saveAvatarTab('1', { tabId: 10, url: profileUrl })
    tabs.get.mockResolvedValue({ active: false, url: profileUrl })
    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)

    if (phase === 'released') {
      await local.set({
        [`circleReleased:${hash('sha256', JSON.stringify([10, profileUrl]))}`]: true,
      })
    } else if (phase === 'reject') {
      local.get.mockRejectedValueOnce(new Error('storage unavailable'))
    } else {
      local.get.mockReturnValueOnce(new Promise(() => {}))
    }

    await restartCircleManager()
    expect(releaseDocument).not.toHaveBeenCalled()
    await restartCircleManager()

    expect(releaseDocument.mock.calls).toEqual(
      phase === 'released' ? [] : [[10]],
    )

    expect(await recoverCircleRuns()).toEqual([])
  },
)

test.each([1901, 2010])(
  'discards a stale position when Web Crypto takes %i ms',
  async delayMs => {
    for (let tabId = 10; tabId <= 13; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    await session.set({ circleCleanupNextTab: `10:${'a'.repeat(64)}` })
    using _digest = vi
      .spyOn(crypto.subtle, 'digest')
      .mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, delayMs))

        return new ArrayBuffer(32)
      })
    tabs.get.mockResolvedValue({ active: false })
    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
    await restartCircleManager()
    expect(releaseDocument).toHaveBeenCalledTimes(4)
    expect(session.set).toHaveBeenLastCalledWith({
      circleCleanupNextTab: { key: null, revision: expect.any(Number) },
    })
    expect(await recoverCircleRuns()).toEqual([])
  },
)

test.each([0, 120])(
  'reaches the skipped tab on the second startup when retry writes fail after %i ms',
  async delayMs => {
    using _digest = vi
      .spyOn(crypto.subtle, 'digest')
      .mockImplementation(async (_, data) => {
        await new Promise(resolve => setTimeout(resolve, 101))

        return Uint8Array.from(
          hash('sha256', new Uint8Array(data as ArrayBuffer), 'buffer'),
        ).buffer
      })
    const urls = new Map<number, string>()

    for (let tabId = 10; tabId <= 16; tabId++) {
      const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      urls.set(tabId, url)
      await saveAvatarTab('1', { tabId, url })
    }

    tabs.get.mockImplementation(async id =>
      id === 10 ? { active: false, url: urls.get(id) } : new Promise(() => {}),
    )
    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
    const spy = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(async () => {
        if (delayMs) {
          await new Promise(resolve => setTimeout(resolve, delayMs))
        }

        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      })

    try {
      await restartCircleManager()
      expect(tabs.get).not.toHaveBeenCalledWith(10)
      expect(session.set).toHaveBeenCalledExactlyOnceWith({
        circleCleanupNextTab: {
          key: `10:${hash('sha256', JSON.stringify(['avatarTabs', '1', 10, urls.get(10)]))}`,
          revision: expect.any(Number),
        },
      })
      tabs.get.mockClear()
      await restartCircleManager()
      expect(tabs.get).toHaveBeenNthCalledWith(1, 10)
      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
      await restartCircleManager()
      await restartCircleManager()
      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
      expect(await recoverCircleRuns()).toHaveLength(6)
    } finally {
      spy.mockRestore()
    }
  },
)

test.each([
  [11, 'succeeds'],
  [11, 'fails'],
  [16, 'succeeds'],
  [16, 'fails'],
] as const)(
  'waits for the pending write for tab %i before deciding whether to save the position when it %s',
  async (pendingTabId, outcome) => {
    for (let tabId = 10; tabId <= 16; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    const lastWrite = Promise.withResolvers<void>()
    const defer = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(run =>
        run.tabId === pendingTabId ? lastWrite.promise : Promise.resolve(),
      )

    tabs.get.mockImplementation(async id => {
      if (id !== (pendingTabId === 16 ? 13 : 11)) {
        return new Promise(() => {})
      }

      await new Promise(resolve => setTimeout(resolve, 800))

      return {
        status: 'loading',
        url: 'about:blank',
      }
    })
    let finished = false
    const clear = createCircleManager()(
      { type: 'circle-clear', ownerId: '2' },
      sender,
    ).then(result => {
      finished = true

      return result
    })

    try {
      await advanceUntil(() => tabs.get.mock.calls.length === 3, 0)
      await vi.advanceTimersByTimeAsync(2020)
      expect(tabs.get).toHaveBeenCalledTimes(pendingTabId === 16 ? 6 : 7)
      expect(defer).toHaveBeenCalledTimes(pendingTabId === 16 ? 3 : 4)
      expect(session.set).not.toHaveBeenCalled()
      expect(finished).toBe(false)

      if (outcome === 'fails') {
        lastWrite.reject(
          new DOMException('Quota exceeded', 'QuotaExceededError'),
        )
      } else {
        lastWrite.resolve()
      }

      await advanceUntil(() => finished, 0)
      expect(await clear).toEqual({ ok: true })
      expect(defer).toHaveBeenCalledTimes(pendingTabId === 16 ? 3 : 4)
      expect(session.set).toHaveBeenCalledExactlyOnceWith({
        circleCleanupNextTab: {
          key: expect.stringMatching(/^10:[a-f0-9]{64}$/),
          revision: expect.any(Number),
        },
      })
      expect(releaseDocument).not.toHaveBeenCalled()
    } finally {
      lastWrite.resolve()
      defer.mockRestore()
    }
  },
)

test.each([99, 101])(
  'saves the position despite delayed writes and slow Web Crypto (%i ms digest)',
  async digestMs => {
    for (let tabId = 10; tabId <= 16; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    tabs.get.mockReturnValue(new Promise(() => {}))
    using _defer = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 120))

        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      })
    using digest = vi
      .spyOn(crypto.subtle, 'digest')
      .mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, digestMs))

        return new ArrayBuffer(32)
      })
    let finished = false
    const request = createCircleManager()(
      { ...query, type: 'circle-query' },
      sender,
    ).then(result => {
      finished = true

      return result
    })

    await advanceUntil(() => finished, 25)
    expect(await request).toMatchObject({ ok: true })
    expect(digest).not.toHaveBeenCalled()
    expect(session.set).toHaveBeenCalledOnce()
    expect(session.remove).not.toHaveBeenCalled()
  },
)

test.each(['lookup', 'save'])(
  'clears another account within the startup deadline when the %s digest stalls',
  async phase => {
    for (let tabId = 10; tabId <= 16; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    tabs.get.mockReturnValue(new Promise(() => {}))
    const defer = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockRejectedValue(
        new DOMException('Quota exceeded', 'QuotaExceededError'),
      )
    const delayed = Promise.withResolvers<ArrayBuffer>()

    try {
      if (phase === 'lookup') {
        await restartCircleManager()
      }

      expect(session.set).toHaveBeenCalledTimes(phase === 'lookup' ? 1 : 0)
      session.get.mockClear()
      session.set.mockClear()
      tabs.get.mockClear()
      using digest = vi
        .spyOn(crypto.subtle, 'digest')
        .mockReturnValueOnce(delayed.promise)
      let finished = false
      const clear = createCircleManager()(
        { type: 'circle-clear', ownerId: '2' },
        sender,
      ).then(result => {
        finished = true

        return result
      })

      await advanceUntil(() => session.get.mock.calls.length > 0, 0)
      await vi.advanceTimersByTimeAsync(2000)
      await advanceUntil(() => finished, 0)
      expect(await clear).toEqual({ ok: true })
      expect(digest).not.toHaveBeenCalled()
      expect(tabs.get).toHaveBeenCalledTimes(6)
      expect(tabs.get).toHaveBeenNthCalledWith(1, phase === 'lookup' ? 10 : 16)
      expect(session.set).toHaveBeenCalledOnce()
      expect(await recoverCircleRuns()).toHaveLength(7)
      delayed.resolve(new ArrayBuffer(32))
      await vi.advanceTimersByTimeAsync(30000)
      expect(session.set).toHaveBeenCalledOnce()
      expect(session.remove).not.toHaveBeenCalled()
      expect(releaseDocument).not.toHaveBeenCalled()
    } finally {
      delayed.resolve(new ArrayBuffer(32))
      defer.mockRestore()
    }
  },
)

test('bounds the cursor wait separately from verification when reading the fallback queue position stalls', async () => {
  for (let tabId = 10; tabId < 17; tabId++) {
    await saveAvatarTab('1', {
      tabId,
      url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
    })
  }

  const delayed = Promise.withResolvers<Record<string, string>>()

  session.get.mockReturnValueOnce(delayed.promise)
  tabs.get.mockReturnValue(new Promise(() => {}))
  let finished = false
  const request = createCircleManager()(
    { ...query, type: 'circle-query' },
    sender,
  ).then(result => {
    finished = true

    return result
  })

  await advanceUntil(() => session.get.mock.calls.length > 0, 0)
  await vi.advanceTimersByTimeAsync(2100)
  await advanceUntil(() => finished, 0)
  expect(await request).toMatchObject({ ok: true })
  expect(tabs.get).toHaveBeenCalled()
  const attempts = tabs.get.mock.calls.length

  delayed.resolve({
    circleCleanupNextTab: `10#xtk-circle-profile/${crypto.randomUUID()}`,
  })
  await vi.advanceTimersByTimeAsync(2000)
  expect(tabs.get).toHaveBeenCalledTimes(attempts)
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await recoverCircleRuns()).toHaveLength(7)
})

test('preserves the original request error and checkpoint when a retry write aborts', async () => {
  const tab = {
    tabId: 33,
    url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
  }

  await saveAvatarTab('1', tab)
  const [run] = await recoverCircleRuns()
  const put = IDBObjectStore.prototype.put
  let request: IDBRequest<IDBValidKey>
  const spy = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      request = put.apply(this, args)
      this.transaction.abort()

      return request
    })

  try {
    const error = await repository
      .deferCircleTabCleanup(run!)
      .catch(error => error)

    expect(error).toMatchObject({ name: 'AbortError' })
    expect(error).toBe(request!.error)
    expect(await recoverCircleRuns()).toEqual([{ ...tab, avatarOwnerId: '1' }])
  } finally {
    spy.mockRestore()
  }
})

test('continues startup cleanup after all three workers fail to save retry counts', async () => {
  const urls = new Map<number, string>()

  for (const tabId of [10, 11, 12, 13]) {
    const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

    urls.set(tabId, url)
    await saveAvatarTab('1', { tabId, url })
  }

  tabs.get.mockImplementation(async id => ({
    active: false,
    url: urls.get(id),
  }))
  tabs.sendMessage.mockImplementation(async (id, message) =>
    id === 10 ? message.marker : undefined,
  )
  const spy = vi
    .spyOn(repository, 'deferCircleTabCleanup')
    .mockRejectedValue(new DOMException('Quota exceeded', 'QuotaExceededError'))
  const request = { ...query, type: 'circle-query' }

  try {
    expect(await createCircleManager()(request, sender)).toMatchObject({
      ok: true,
    })
    expect(spy).toHaveBeenCalledTimes(3)
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
    expect(await recoverCircleRuns()).toHaveLength(3)
  } finally {
    spy.mockRestore()
  }

  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  await createCircleManager()(request, sender)
  expect(releaseDocument.mock.calls.flat().sort()).toEqual([10, 11, 12, 13])
  expect(await recoverCircleRuns()).toEqual([])
})

test('bounds startup cleanup across accounts and retains unfinished tabs for recovery', async () => {
  for (let tabId = 10; tabId < 22; tabId++) {
    await saveAvatarTab('1', {
      tabId,
      url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
    })
  }

  tabs.get.mockReturnValue(new Promise(() => {}))
  let finished = false
  const clear = createCircleManager()(
    { type: 'circle-clear', ownerId: '2' },
    sender,
  ).then(result => {
    finished = true

    return result
  })

  await advanceUntil(() => tabs.get.mock.calls.length > 0, 0)
  expect(tabs.get).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(2000)
  await advanceUntil(() => finished, 0)
  expect(await clear).toEqual({ ok: true })
  expect(await recoverCircleRuns()).toHaveLength(12)
  const attempts = tabs.get.mock.calls.length

  await vi.advanceTimersByTimeAsync(12000)
  expect(tabs.get).toHaveBeenCalledTimes(attempts)
  expect(releaseDocument).not.toHaveBeenCalled()
})

test('skips the fallback query when the tab lookup rejects after cleanup times out', async () => {
  const delayed = Promise.withResolvers<unknown>()

  tabs.get.mockReturnValue(delayed.promise)
  tabs.query.mockResolvedValue([])
  const close = releaseCircleTab(
    555,
    `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
  )

  await vi.advanceTimersByTimeAsync(1100)
  expect(await close).toBe(false)
  delayed.reject(new Error('Late failure'))
  await vi.advanceTimersByTimeAsync(0)
  expect(tabs.query).not.toHaveBeenCalled()
  expect(releaseDocument).not.toHaveBeenCalled()
})

test('skips fallback queries when both cleanup attempts reject after account deletion', async () => {
  const handle = createCircleManager()

  await handle({ type: 'circle-query', ...query }, sender)
  await saveAvatarTab('1', {
    tabId: 22,
    url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
  })
  const delayed = Promise.withResolvers<unknown>()

  tabs.get.mockReturnValue(delayed.promise)
  tabs.query.mockResolvedValue([])
  let finished = false
  const clear = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
    result => {
      finished = true

      return result
    },
  )

  await advanceUntil(() => finished, 25)
  expect(await clear).toEqual({ ok: true })
  expect(await recoverCircleRuns()).toEqual([])
  expect(tabs.get).toHaveBeenCalledTimes(2)
  delayed.reject(new Error('Late failure'))
  await vi.advanceTimersByTimeAsync(0)
  expect(tabs.query).not.toHaveBeenCalled()
  expect(releaseDocument).not.toHaveBeenCalled()
})

test('bounds startup verification and ignores late success until a fresh check', async () => {
  url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
  const tab = { tabId: 5, url }
  const delayed = Promise.withResolvers<string>()
  const request = { type: 'circle-query', ...query, ownerId: '2' }

  await saveAvatarTab('1', tab)
  tabs.sendMessage.mockReturnValueOnce(delayed.promise)
  let finished = false
  const pending = createCircleManager()(request, sender).then(result => {
    finished = true

    return result
  })

  await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0)
  await vi.advanceTimersByTimeAsync(1000)
  await advanceUntil(() => finished, 0)
  expect(await pending).toMatchObject({ ok: true })
  delayed.resolve(new URL(url).hash)
  await vi.advanceTimersByTimeAsync(0)
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await recoverCircleRuns()).toMatchObject([tab])
  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  await createCircleManager()(request, sender)
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  expect(await recoverCircleRuns()).toEqual([])
})

test('keeps an unreachable avatar tab until the browser confirms its removal', async () => {
  const tab = {
    tabId: 5,
    url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
  }
  const request = { type: 'circle-query', ...query }

  await saveAvatarTab('1', tab)
  tabs.get.mockRejectedValue(new Error('Lookup failed'))
  tabs.query
    .mockRejectedValueOnce(new Error('Query failed'))
    .mockResolvedValue([])
  await createCircleManager()(request, sender)
  expect(await recoverCircleRuns()).toMatchObject([tab])
  await createCircleManager()(request, sender)
  expect(await recoverCircleRuns()).toEqual([])
  expect(tabs.sendMessage).not.toHaveBeenCalled()
  expect(releaseDocument).not.toHaveBeenCalled()
})

test('continues other avatar lookups while a renamed participant has a pending tab', async () => {
  const pending = {
    tabId: 99,
    url: `https://x.com/old#xtk-circle-profile/${crypto.randomUUID()}`,
  }

  await saveAvatarTab('1', { ...pending, peerId: '3' })
  tabs.get.mockImplementation(async id =>
    id === pending.tabId ? { active: false } : { url, active: false },
  )
  tabs.sendMessage.mockImplementation(async (id, { marker, verify }) => {
    if (id === pending.tabId) {
      throw new Error('No receiving end')
    }

    if (verify) {
      return marker
    }

    if (marker.includes('profile/')) {
      return {
        marker,
        error: 'invalid',
      }
    }

    const batch = page('11')

    batch.terminal = true
    batch.profiles.push(
      { userId: '2', handle: 'newpeer' },
      { userId: '3', handle: 'renamed' },
    )
    batch.events.push({ ...batch.events[0]!, peerId: '3' })

    if (!marker.includes('replies/')) {
      batch.events = []
    }

    return {
      marker,
      viewer,
      page: batch,
    }
  })

  for (let i = 0; i < 2; i++) {
    await runScan()
  }

  expect((await readCircle(query)).ranking[0]?.profile?.handle).toBe('newpeer')
  expect(releaseDocument).not.toHaveBeenCalledWith(pending.tabId)
  const paths = tabs.create.mock.calls
    .filter(([options]) => options.url.includes('#xtk-circle-profile/'))
    .map(([options]) => new URL(options.url).pathname)

  expect(paths).toEqual(['/newpeer', '/newpeer'])
  expect(await recoverCircleRuns()).toMatchObject([pending])
})

test('skips a pending participant across scans and visits the next five missing portraits', async () => {
  const live = new Map<number, string>()
  const visits: string[] = []
  let nextId = 0

  tabs.create.mockImplementation(async options => {
    const id = ++nextId

    live.set(id, options.url)

    if (options.url.includes('#xtk-circle-profile/')) {
      visits.push(new URL(options.url).pathname)
    }

    return {
      id,
    }
  })
  tabs.get.mockImplementation(async id => ({
    id,
    active: false,
    url: live.get(id),
  }))
  releaseDocument.mockImplementation(async id => {
    live.delete(id)
  })
  tabs.sendMessage.mockImplementation(async (id, { marker, verify }) => {
    if (live.get(id)?.includes('/stuck#')) {
      throw new Error('No receiver')
    }

    if (verify) {
      return marker
    }

    if (marker.includes('profile/')) {
      return {
        marker,
        error: 'invalid',
      }
    }

    const batch = page('11')

    batch.terminal = true
    batch.profiles.push({ userId: '2', handle: 'stuck' })

    for (let i = 3; i <= 8; i++) {
      batch.profiles.push({ userId: String(i), handle: `peer${i}` })
      batch.events.push({ ...batch.events[0]!, peerId: String(i) })
    }

    if (!marker.includes('replies/')) {
      batch.events = []
    }

    return {
      marker,
      viewer,
      page: batch,
    }
  })

  for (let i = 0; i < 3; i++) {
    await runScan()
  }

  expect(live.size).toBe(1)
  expect(await recoverCircleRuns()).toHaveLength(1)
  expect(visits.filter(path => path === '/stuck')).toHaveLength(1)
  expect(visits.slice(-5)).toEqual([
    '/peer3',
    '/peer4',
    '/peer5',
    '/peer6',
    '/peer7',
  ])
  expect(visits).not.toContain('/peer8')
})

test.each(['receiver unavailable', 'release failed'])(
  'retries avatar cleanup after restart when %s',
  async failure => {
    url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    const tab = { tabId: 5, url }
    const request = { type: 'circle-query', ...query }

    await saveAvatarTab('1', tab)
    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)

    if (failure === 'receiver unavailable') {
      tabs.sendMessage.mockRejectedValueOnce(new Error('Receiver not ready'))
    } else {
      releaseDocument.mockRejectedValueOnce(new Error('Temporary failure'))
    }

    await createCircleManager()(request, sender)
    expect(releaseDocument).toHaveBeenCalledTimes(
      failure === 'receiver unavailable' ? 0 : 1,
    )
    expect(await recoverCircleRuns()).toMatchObject([tab])
    await createCircleManager()(request, sender)
    expect(tabs.sendMessage).toHaveBeenCalledTimes(2)
    expect(releaseDocument).toHaveBeenCalledTimes(
      failure === 'receiver unavailable' ? 1 : 2,
    )
    expect(releaseDocument).toHaveBeenLastCalledWith(5)
    expect(await recoverCircleRuns()).toEqual([])
  },
)

test('tab closure during startup releases only the departing ranking subscriber', async () => {
  const handle = createCircleManager()
  const request = {
    type: 'circle-query',
    ...query,
    requestId: crypto.randomUUID(),
  }
  const pending = handle(request, { ...sender, tab: { id: 19 } })
  const remaining = handle(
    { ...request, requestId: crypto.randomUUID() },
    { ...sender, tab: { id: 20 } },
  )

  handle.releaseTab(19)
  expect(await pending).toMatchObject({ ok: false, error: 'superseded' })
  expect(await remaining).toMatchObject({ ok: true, participants: 0 })
})

test('aborting portrait ranking detaches its scheduler subscription without reporting collection failure', async () => {
  const { createCircleQueryScheduler } =
    await import('~/features/interaction-circle/utils/queryScheduler')
  const controller = new AbortController()
  const queue = createCircleQueryScheduler()
  const cancel = vi.spyOn(queue, 'cancel')
  const pending = Promise.withResolvers<
    Awaited<ReturnType<typeof readCircle>> | undefined
  >()
  const request = vi.spyOn(queue, 'request').mockReturnValue(pending.promise)

  cancel.mockImplementation(() => pending.resolve(undefined))
  tabs.sendMessage.mockImplementation(async (_, message) => ({
    viewer,
    marker: message.marker,
    page: { ...page('1'), terminal: true },
  }))
  const runId = crypto.randomUUID()
  const task = collectCircle(runId, viewer, range, controller.signal, [], queue)

  await advanceUntil(() => request.mock.calls.length > 0)
  controller.abort()
  await task
  expect(cancel).toHaveBeenCalledWith(`portraits:${runId}`)
})

function mountHiddenCirclePage(address: string, claimed = true) {
  const doc = Object.assign(new EventTarget(), { hidden: true })

  vi.stubGlobal('location', new URL(address))
  vi.stubGlobal('document', doc)
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), { postMessage: vi.fn() }),
  )
  observeCircle({
    addEventListener(target: EventTarget, type: string, fn: EventListener) {
      target.addEventListener(type, fn)
    },
    onInvalidated: vi.fn(),
  } as unknown as ContentScriptContext)
  const poll = onMessage.addListener.mock.calls.at(-1)![0]
  const receive = async (_: number, message: unknown) =>
    new Promise(resolve => poll(message, { id: 'xtk' }, resolve))

  tabs.document.mockImplementation(receive)
  let documentId: string | undefined

  if (claimed) {
    poll(
      {
        type: 'circle-poll',
        url: address,
        marker: new URL(address).hash,
        identify: true,
      },
      { id: 'xtk' },
      (value: string) => (documentId = value),
    )
    poll(
      {
        type: 'circle-poll',
        url: address,
        marker: new URL(address).hash,
        ownerId: '1',
        claim: true,
        workerId: circleWorkerId,
        documentId,
      },
      { id: 'xtk' },
      vi.fn(),
    )
  }

  tabs.sendMessage.mockImplementation(
    async (_, message) =>
      new Promise(resolve => poll(message, { id: 'xtk' }, resolve)),
  )

  return doc
}

test.each(['before delivery', 'after delivery', 'untouched'])(
  'keeps the tab open when activation races the final release (%s)',
  async phase => {
    await savePendingCheckpoint(false)
    const listeners = trackActivations()
    const doc = mountHiddenCirclePage(url)
    const close = vi.fn()
    const gate = Promise.withResolvers<void>()

    Object.assign(window, { close })
    releaseDocument.mockReturnValueOnce(gate.promise)
    const handle = createCircleManager()
    const startup = handle({ type: 'circle-progress', ownerId: '1' }, sender)

    await advanceUntil(() => releaseDocument.mock.calls.length === 1, 0)
    const [id, message, frame] = releaseMessage.mock.calls[0]!

    expect(id).toBe(5)
    expect(frame).toEqual({ frameId: 0 })
    expect(message).toMatchObject({
      type: 'circle-release',
      workerId: circleWorkerId,
      documentId: expect.any(String),
      marker: new URL(url).hash,
      url,
    })

    function activate() {
      doc.hidden = false
      doc.dispatchEvent(new Event('visibilitychange'))

      for (const notify of listeners) {
        notify({ tabId: id })
      }
    }

    if (phase === 'before delivery') {
      activate()
    }

    const reply = await tabs.sendMessage(id, message, frame)

    expect(reply).toEqual(
      phase === 'before delivery'
        ? { marker: message.marker, error: 'detached' }
        : true,
    )

    if (phase === 'after delivery') {
      activate()
    }

    gate.resolve()
    await startup
    await clearAndWaitForCleanup(handle)
    expect(close).not.toHaveBeenCalled()
    expect(tabs.remove).not.toHaveBeenCalled()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await recoverCircleRuns()).toEqual([])
  },
)

test('rechecks document activation when storage finishes after ownership verification', async () => {
  url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
  await saveAvatarTab('1', { tabId: 5, url })
  const doc = mountHiddenCirclePage(url)

  local.get.mockImplementationOnce(async () => {
    await new Promise(resolve => setTimeout(resolve, 500))

    return {}
  })
  const ready = createCircleManager()(
    { type: 'circle-query', ...query },
    sender,
  )

  await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0, 0)
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(500)
  await ready
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
})

test('keeps a tab activated while the final navigation lookup is stalled', async () => {
  url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
  mountHiddenCirclePage(url)
  tabs.get
    .mockResolvedValueOnce({ url, active: false })
    .mockReturnValueOnce(new Promise(() => {}))
  const closing = releaseCircleTab(5, url)

  await advanceUntil(() => tabs.get.mock.calls.length === 2, 0)
  const activate = tabs.onActivated.addListener.mock.calls[0]![0]

  activate({ tabId: 5 })
  expect(await closing).toBe(true)
  expect(tabs.onActivated.removeListener).toHaveBeenCalledWith(activate)
  expect(releaseDocument).not.toHaveBeenCalled()
})

test.each(['reject', 'stall'])(
  'defers release when session backup reads %s despite a successful local read',
  async phase => {
    url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    await saveAvatarTab('1', { tabId: 5, url })
    mountHiddenCirclePage(url)

    if (phase === 'reject') {
      session.get.mockRejectedValueOnce(new Error('storage unavailable'))
    } else {
      session.get.mockReturnValueOnce(new Promise(() => {}))
    }

    await restartCircleManager()
    expect(releaseDocument).not.toHaveBeenCalled()
    await restartCircleManager()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  },
)

async function savePendingCheckpoint(timeline: boolean) {
  if (!timeline) {
    url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    await saveAvatarTab('1', { tabId: 5, url })

    return
  }

  url = `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`
  await repository.saveCircle({
    ...query,
    runId: crypto.randomUUID(),
    source: 'replies',
    status: 'interrupted',
    updatedAtMs: Date.now(),
    tabId: 5,
    url,
    pages: 0,
    posts: 0,
    excluded: 0,
    cleanupPending: true,
  })
}

test.each(['avatar', 'timeline'])(
  'allows unrelated queries during a stalled %s retry and ignores a late write after clear',
  async kind => {
    await savePendingCheckpoint(kind === 'timeline')
    tabs.get.mockResolvedValue({ active: false, url, pendingUrl: url })
    const delay = Promise.withResolvers<void>()
    const original = repository.deferCircleTabCleanup

    using spy = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockImplementation(async run => {
        await delay.promise
        await original(run)
      })
    let done = false
    const handle = createCircleManager()
    const result = handle(
      { ...query, type: 'circle-query', ownerId: '2' },
      sender,
    ).then(value => {
      done = true

      return value
    })

    await advanceUntil(() => spy.mock.calls.length === 1, 0)
    await vi.advanceTimersByTimeAsync(3100)
    await advanceUntil(() => done, 0)
    expect(await result).toMatchObject({ ok: true })
    tabs.get.mockResolvedValue({ active: true, url })
    done = false
    const clear = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
      value => {
        done = true

        return value
      },
    )

    await advanceUntil(() => done, 25)
    expect(await clear).toMatchObject({ ok: true })
    delay.resolve()
    await spy.mock.results[0]!.value
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect((await readCircle(query)).runs).toEqual([])
  },
)

function abortAvatarReleaseTransactions() {
  const { put, delete: remove } = IDBObjectStore.prototype

  const guard = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = put.apply(this, args)

      if (this.name === 'releasedTabs') {
        this.transaction.abort()
      }

      return request
    })
  const avatar = vi
    .spyOn(IDBObjectStore.prototype, 'delete')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = remove.apply(this, args)

      if (this.name === 'avatarTabs' && Array.isArray(args[0])) {
        this.transaction.abort()
      }

      return request
    })

  return () => {
    guard.mockRestore()
    avatar.mockRestore()
  }
}

test.each(['immediate', 'delayed'])(
  'clears %s release backups after guard and avatar transactions abort',
  async phase => {
    await savePendingCheckpoint(false)
    tabs.get.mockResolvedValue({ active: true, url })
    abortAvatarReleaseTransactions()
    const delay = Promise.withResolvers<void>()
    const write = local.set.getMockImplementation()!

    if (phase === 'delayed') {
      local.set.mockImplementation(async patch => {
        await delay.promise
        await write(patch)
      })
    }

    const handle = createCircleManager()

    await handle({ ...query, type: 'circle-query' }, sender)
    const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`

    expect((await session.get(key))[key]).toBe(true)
    let done = false
    const result = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
      value => {
        done = true

        return value
      },
    )

    await advanceUntil(() => done, 25)
    expect(await result).toEqual({ ok: true })
    delay.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect((await local.get(key))[key]).toBeUndefined()
    expect((await session.get(key))[key]).toBeUndefined()
  },
)

test.each(['avatar', 'timeline'])(
  'protects a reloaded %s page across a cold restart when a retry stalls and local backup fails',
  async kind => {
    await savePendingCheckpoint(kind === 'timeline')

    for (let tabId = 6; tabId <= 8; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    tabs.get.mockImplementation(async id =>
      id === 5 ? { active: true, url } : new Promise(() => {}),
    )
    local.set.mockRejectedValue(new Error('quota'))
    using spy = vi
      .spyOn(repository, 'deferCircleTabCleanup')
      .mockReturnValue(new Promise(() => {}))
    await restartCircleManager()
    expect(spy).toHaveBeenCalled()
    expect(local.set).toHaveBeenCalledWith({
      [`circleReleased:${hash('sha256', JSON.stringify([5, url]))}`]: true,
    })
    expect(await repository.readPendingCircleTabs('1')).not.toContainEqual({
      tabId: 5,
      url,
    })
    spy.mockRestore()
    vi.resetModules()
    const fresh = await import('~/entrypoints/background/interactionCircle')

    tabs.get.mockResolvedValue({ active: false, url })
    mountHiddenCirclePage(url)
    await fresh.createCircleManager()(
      { ...query, type: 'circle-query' },
      sender,
    )
    expect(releaseDocument).not.toHaveBeenCalledWith(5)
  },
)

test('uses only the surviving session backup after a cold restart and prunes unrelated orphan backups', async () => {
  await savePendingCheckpoint(false)
  const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`
  const orphan = `circleReleased:${'a'.repeat(64)}`
  const restore = abortAvatarReleaseTransactions()

  local.set.mockRejectedValue(new Error('quota'))
  tabs.get.mockResolvedValue({ active: true, url })
  await restartCircleManager()
  expect((await session.get(key))[key]).toBe(true)
  expect((await local.get(key))[key]).toBeUndefined()
  expect(await repository.readPendingCircleTabs('1')).toHaveLength(1)
  restore()
  await session.set({ [orphan]: true, unrelated: true })
  vi.resetModules()
  const fresh = await import('~/entrypoints/background/interactionCircle')

  tabs.get.mockResolvedValue({ active: false, url })
  mountHiddenCirclePage(url)
  await fresh.createCircleManager()({ ...query, type: 'circle-query' }, sender)
  expect(releaseDocument).not.toHaveBeenCalled()
  expect((await session.get(orphan))[orphan]).toBeUndefined()
  expect((await session.get(key))[key]).toBeUndefined()
  expect((await session.get('unrelated')).unrelated).toBe(true)
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
})

function trackActivations() {
  const listeners = new Set<(info: { tabId: number }) => void>()

  tabs.onActivated.addListener.mockImplementation(fn => listeners.add(fn))
  tabs.onActivated.removeListener.mockImplementation(fn => listeners.delete(fn))

  return listeners
}

function activateAndReload(
  listeners: ReturnType<typeof trackActivations>,
  doc: ReturnType<typeof mountHiddenCirclePage>,
) {
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))

  for (const listener of listeners) {
    listener({ tabId: 5 })
  }

  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  mountHiddenCirclePage(url, false)
}

test.each(['timeline', 'avatar'])(
  'remembers takeover of a queued %s before its first startup lookup',
  async kind => {
    await savePendingCheckpoint(kind === 'timeline')
    const listeners = trackActivations()

    for (let tabId = 6; tabId <= 8; tabId++) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    tabs.get.mockImplementation(async id =>
      id === 5 ? { url, active: false } : new Promise(() => {}),
    )
    const doc = mountHiddenCirclePage(url)
    const startup = restartCircleManager()

    await advanceUntil(() => tabs.get.mock.calls.length === 3, 0)
    expect(tabs.get).not.toHaveBeenCalledWith(5)
    activateAndReload(listeners, doc)
    await startup
    expect(tabs.get).not.toHaveBeenCalledWith(5)
    expect(releaseDocument).not.toHaveBeenCalledWith(5)
    expect(await repository.readPendingCircleTabs('1')).not.toContainEqual({
      tabId: 5,
      url,
    })
    expect(listeners.size).toBe(1)

    for (const fn of listeners) {
      for (const tabId of [6, 7, 8]) {
        fn({ tabId })
      }
    }

    expect(listeners.size).toBe(0)
  },
)

test('remembers activation between failed verification and the delayed account clear retry', async () => {
  await savePendingCheckpoint(false)
  const listeners = trackActivations()
  const doc = mountHiddenCirclePage(url)

  tabs.sendMessage.mockRejectedValueOnce(new Error('missing receiver'))
  const handle = createCircleManager()

  await handle({ ...query, type: 'circle-query' }, sender)
  expect(await repository.readPendingCircleTabs('1')).toHaveLength(1)
  let done = false
  const result = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
    value => {
      done = true

      return value
    },
  )

  await advanceUntil(() => listeners.size > 0, 0)
  await vi.advanceTimersByTimeAsync(50)
  activateAndReload(listeners, doc)
  await advanceUntil(() => done, 25)
  expect(await result).toEqual({ ok: true })
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(tabs.sendMessage).toHaveBeenCalledOnce()
  expect(listeners.size).toBe(0)
})

test('aborts a stalled pre-clear release and allows the next account to clear', async () => {
  const handle = createCircleManager()

  await handle({ ...query, type: 'circle-query' }, sender)
  await savePendingCheckpoint(false)
  tabs.get.mockResolvedValue({ active: true, url })
  const late = Promise.withResolvers<void>()
  const original = repository.recordCircleTabRelease

  using guard = vi
    .spyOn(repository, 'recordCircleTabRelease')
    .mockImplementation(async (...args) => {
      await late.promise

      return original(...args)
    })
  let done = false
  const result = handle({ type: 'circle-clear', ownerId: '1' }, sender).then(
    value => {
      done = true

      return value
    },
  )

  await advanceUntil(() => guard.mock.calls.length > 0, 25)
  await advanceUntil(() => done, 25)
  expect(await result).toEqual({ ok: true })
  expect(guard.mock.calls[0]![3]?.aborted).toBe(true)
  late.resolve()
  expect(await guard.mock.results[0]!.value).toBe(false)
  expect(await handle({ type: 'circle-clear', ownerId: '2' }, sender)).toEqual({
    ok: true,
  })
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
})

test('releases unrelated commands if initial recovery stalls and rejects a late recovery transaction', async () => {
  const late = Promise.withResolvers<void>()
  const original = repository.recoverCircleRuns

  using recovery = vi
    .spyOn(repository, 'recoverCircleRuns')
    .mockImplementation(async signal => {
      await late.promise

      return original(signal)
    })
  const handle = createCircleManager()
  const result = handle({ type: 'circle-progress', ownerId: '2' }, sender)

  await vi.advanceTimersByTimeAsync(5100)
  expect(recovery.mock.calls[0]![0]?.aborted).toBe(true)
  expect(await result).toEqual({ ok: true })
  await savePendingCheckpoint(false)
  late.resolve()
  await expect(recovery.mock.results[0]!.value).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(tabs.get).not.toHaveBeenCalled()
  expect(await repository.readPendingCircleTabs('1')).toEqual([
    { tabId: 5, url },
  ])
})

test.each([
  'reject',
  'missing receiver',
  'stall',
  'stalled receiver',
  'stalled lookup',
])('adopts the session release independently of %s', async mode => {
  await savePendingCheckpoint(false)
  const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`

  await session.set({ [key]: true })
  mountHiddenCirclePage(url)

  if (mode === 'reject') {
    local.get.mockRejectedValueOnce(new Error('offline'))
  }

  if (mode === 'stall') {
    local.get.mockReturnValueOnce(new Promise(() => {}))
  }

  if (mode === 'missing receiver') {
    tabs.sendMessage.mockRejectedValueOnce(new Error('no receiver'))
  }

  if (mode === 'stalled receiver') {
    tabs.sendMessage.mockReturnValueOnce(new Promise(() => {}))
  }

  if (mode === 'stalled lookup') {
    tabs.get.mockReturnValueOnce(new Promise(() => {}))
  }

  await restartCircleManager()
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
  expect((await session.get(key))[key]).toBeUndefined()
})

test('reclaims orphaned backups when removal failed and getKeys is unavailable', async () => {
  await savePendingCheckpoint(false)
  tabs.get.mockResolvedValue({ active: true, url })
  const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`

  await local.set({ unrelated: true })
  local.remove.mockRejectedValueOnce(new Error('unavailable'))
  await restartCircleManager()
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
  expect((await local.get(key))[key]).toBe(true)
  const get = local.getKeys

  try {
    Reflect.deleteProperty(local, 'getKeys')
    await restartCircleManager()
    expect((await local.get(key))[key]).toBeUndefined()
    expect((await local.get('unrelated')).unrelated).toBe(true)
  } finally {
    local.getKeys = get
  }
})

test.each(['local unavailable', 'no receiver', 'session alone', 'all fail'])(
  'keeps a reloaded document after cold restart with failed guard, deletion and local backup: %s',
  async phase => {
    await savePendingCheckpoint(false)
    const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`
    const restore = abortAvatarReleaseTransactions()

    tabs.get.mockResolvedValue({ active: true, url })
    local.set.mockRejectedValueOnce(new Error('quota'))

    if (phase === 'all fail') {
      session.set.mockRejectedValueOnce(new Error('quota'))
    }

    await restartCircleManager()
    restore()
    expect((await session.get(key))[key]).toBe(
      phase === 'all fail' ? undefined : true,
    )
    expect((await local.get(key))[key]).toBeUndefined()
    expect(await repository.readPendingCircleTabs('1')).toHaveLength(1)

    async function cold() {
      vi.resetModules()
      const fresh = await import('~/entrypoints/background/interactionCircle')

      tabs.get.mockResolvedValue({ active: false, url })
      mountHiddenCirclePage(url, false)
      await fresh.createCircleManager()(
        { ...query, type: 'circle-query' },
        sender,
      )
    }

    if (phase === 'local unavailable') {
      local.get.mockRejectedValueOnce(new Error('unavailable'))
    }

    if (phase === 'no receiver') {
      tabs.sendMessage.mockRejectedValueOnce(new Error('not ready'))
    }

    await cold()
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    await session.remove(key)
    await cold()
    expect(releaseDocument).not.toHaveBeenCalledWith(5)
  },
)

test('retries a blocked database open and closes only the late connection', async () => {
  vi.resetModules()
  const database = await import('~/features/interaction-circle/utils/database')
  const late = new IDBOpenDBRequest()
  const close = vi.fn()

  Object.assign(late, { result: { close }, readyState: 'done' })
  using open = vi.spyOn(indexedDB, 'open').mockReturnValueOnce(late)
  const expired = database.getCircleDatabase().catch(error => error)

  await vi.advanceTimersByTimeAsync(5100)
  expect(await expired).toMatchObject({ name: 'AbortError' })
  const current = await database.getCircleDatabase()

  late.dispatchEvent(new IDBVersionChangeEvent('success'))
  await vi.advanceTimersByTimeAsync(0)
  expect(open).toHaveBeenCalledTimes(2)
  expect(close).toHaveBeenCalledOnce()
  expect(await database.getCircleDatabase()).toBe(current)
  current.close()
})

test('releases the clear lock and prevents a late delete from wiping a new checkpoint', async () => {
  const handle = createCircleManager()

  await handle({ ...query, type: 'circle-query' }, sender)
  const late = Promise.withResolvers<void>()
  const original = repository.clearCircleAccount

  using clear = vi
    .spyOn(repository, 'clearCircleAccount')
    .mockImplementationOnce(async (...args) => {
      await late.promise

      return original(...args)
    })
  const expired = handle({ type: 'circle-clear', ownerId: '1' }, sender).catch(
    error => error,
  )

  await advanceUntil(() => clear.mock.calls.length === 1, 0)
  await vi.advanceTimersByTimeAsync(15100)
  expect(await expired).toMatchObject({ name: 'AbortError' })
  expect(await handle({ type: 'circle-clear', ownerId: '2' }, sender)).toEqual({
    ok: true,
  })
  await savePendingCheckpoint(false)
  late.resolve()
  await expect(clear.mock.results[0]!.value).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(await repository.readPendingCircleTabs('1')).toEqual([
    { tabId: 5, url },
  ])
})

test('a scan authorizes its first document only and stops when a hidden replacement answers', async () => {
  const send = vi.fn()

  tabs.create.mockImplementation(async options => {
    url = options.url
    mountHiddenCirclePage(url, false)
    const first = tabs.sendMessage.getMockImplementation()!

    tabs.sendMessage.mockImplementationOnce(async (id, message) => {
      send(message)
      const reply = await first(id, message)

      mountHiddenCirclePage(url, false)

      return reply
    })

    return {
      id: 5,
    }
  })
  await runScan()
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ claim: true }))
  expect(tabs.sendMessage.mock.calls[1]![1]).toMatchObject({ claim: false })
  expect(releaseDocument).not.toHaveBeenCalled()
  expect((await readCircle(query)).runs[0]?.status).toBe('detached')
})

const progressRequest = { type: 'circle-progress', ownerId: '1' }
const clearRequest = { type: 'circle-clear', ownerId: '1' }

test.each(['timeline', 'portrait'])(
  'preserves a same-URL replacement during the final %s lookup',
  async kind => {
    await savePendingCheckpoint(kind === 'timeline')
    mountHiddenCirclePage(url)
    tabs.get
      .mockResolvedValueOnce({ active: false, url })
      .mockImplementationOnce(async () => {
        mountHiddenCirclePage(url, false)

        return {
          active: false,
          url,
          status: 'complete',
        }
      })
    await createCircleManager()(progressRequest, sender)
    expect(tabs.get).toHaveBeenCalledTimes(2)
    expect(releaseDocument).not.toHaveBeenCalled()
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)

test.each(['cancel', 'clear', 'cancel loading', 'clear loading'])(
  'releases the original hidden document on %s before its first poll',
  async action => {
    if (action.endsWith('loading')) {
      tabs.get.mockResolvedValueOnce({
        url: 'about:blank',
        status: 'loading',
        active: false,
      })
    }

    tabs.create.mockImplementation(async options => {
      url = options.url
      mountHiddenCirclePage(url, false)

      return {
        id: 5,
      }
    })
    const handle = createCircleManager()
    const res = await handle(start, sender)

    if (!('runId' in res)) {
      throw new Error('Missing scan')
    }

    await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)
    let done = false
    const result = handle(
      action.startsWith('clear')
        ? clearRequest
        : { type: 'circle-cancel', runId: res.runId },
      sender,
    ).then(v => {
      done = true

      return v
    })

    await advanceUntil(() => done, 25)
    expect(await result).toEqual({ ok: true })
    expect(tabs.sendMessage.mock.calls[0]?.[1]).toMatchObject({ verify: true })
    expect(releaseDocument).toHaveBeenCalledWith(5)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)

test('bounds a stalled final checkpoint and rejects its write after clearing', async () => {
  const late = Promise.withResolvers<void>()
  const original = repository.saveCircle
  let stuck = false

  using saved = vi
    .spyOn(repository, 'saveCircle')
    .mockImplementation(async (...args) => {
      if (args[0].status === 'cancelled') {
        stuck = true
        await late.promise
      }

      return original(...args)
    })
  const handle = createCircleManager()

  await handle(start, sender)
  await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)
  tabs.get.mockResolvedValue({ active: true, url })
  let done = false
  const clear = handle(clearRequest, sender).then(v => {
    done = true

    return v
  })

  await advanceUntil(() => stuck, 25)
  await vi.advanceTimersByTimeAsync(10100)
  await advanceUntil(() => done, 25)
  expect(await clear).toEqual({ ok: true })
  expect(await handle({ ...clearRequest, ownerId: '2' }, sender)).toEqual({
    ok: true,
  })
  late.resolve()
  await expect(saved.mock.results.at(-1)!.value).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect((await readCircle(query)).runs).toEqual([])
})

test.each(['timeline', 'portrait'])(
  'recovers deleted %s checkpoints when the optional read times out',
  async kind => {
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    await savePendingCheckpoint(kind === 'timeline')
    mountHiddenCirclePage(url)
    const original = repository.readPendingCircleTabs

    using read = vi
      .spyOn(repository, 'readPendingCircleTabs')
      .mockImplementationOnce(async (...args) => {
        await new Promise(resolve => setTimeout(resolve, 1100))

        return original(...args)
      })
    let done = false
    const clear = handle(clearRequest, sender).then(v => {
      done = true

      return v
    })

    await advanceUntil(() => done, 25)
    expect(await clear).toEqual({ ok: true })
    expect(read).toHaveBeenCalledOnce()
    expect(releaseDocument).toHaveBeenCalledWith(5)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)

test('commits slow expiry batches across starts without starving an owned tab', async () => {
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)

  for (let i = 0; i < 25; i++) {
    await repository.saveCircle({
      ...query,
      ownerHandle: 'owner',
      runId: crypto.randomUUID(),
      source: 'replies',
      status: 'interrupted',
      updatedAtMs: 1,
      url,
      pages: 0,
      posts: 0,
      excluded: 0,
    })
  }

  expect((await readCircle(query)).runs).toEqual([])
  expect((await repository.readCircleAccounts()).has('1')).toBe(false)
  const original = IDBCursor.prototype.delete

  using deletes = vi
    .spyOn(IDBCursor.prototype, 'delete')
    .mockImplementation(function (this: IDBCursor) {
      const result = original.call(this)

      vi.advanceTimersByTime(250)

      return result
    })
  await createCircleManager()(progressRequest, sender)
  expect(releaseDocument).toHaveBeenCalledWith(5)
  await advanceUntil(() => deletes.mock.calls.length >= 25, 0)

  for (let i = 0; i < 2; i++) {
    await createCircleManager()(progressRequest, sender)
  }

  expect(deletes).toHaveBeenCalledTimes(25)
  expect((await readCircle(query)).runs).toEqual([])
})

function navigationEntry(type: string) {
  return Object.assign(new PerformanceMark('navigation'), { type })
}

test.each(['slow', 'fast', 'navigate', 'reload'])(
  'never transfers a lost first authorization to a replacement (%s)',
  async kind => {
    const nav = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([])

    if (kind === 'navigate' || kind === 'reload') {
      nav.mockReturnValue([navigationEntry('navigate')])
    }

    tabs.create.mockImplementation(async options => {
      url = options.url
      mountHiddenCirclePage(url, false)
      const first = tabs.sendMessage.getMockImplementation()!

      tabs.sendMessage.mockImplementationOnce(async (id, m) => {
        expect(await first(id, m)).toMatchObject({ marker: m.marker })

        if (kind === 'navigate' || kind === 'reload') {
          nav.mockReturnValue([navigationEntry(kind)])
        }

        mountHiddenCirclePage(url, false)

        if (kind === 'slow') {
          await new Promise(resolve => setTimeout(resolve, 1200))
        }

        throw new Error('Response lost')
      })

      return {
        id: 5,
      }
    })
    const controller = new AbortController()
    let done = false
    const task = collectCircle(
      crypto.randomUUID(),
      viewer,
      range,
      controller.signal,
    ).then(() => {
      done = true
    })

    await advanceUntil(() => tabs.sendMessage.mock.calls.length >= 2, 25)
    controller.abort()
    await advanceUntil(() => done, 25)
    await task
    const initial = tabs.sendMessage.mock.calls[0]![1]

    expect(initial).toMatchObject({
      claim: true,
      documentId: expect.any(String),
    })
    expect(tabs.sendMessage.mock.calls[1]![1].documentId).toBe(
      initial.documentId,
    )
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each(['get', 'query', 'after reply'])(
  'activation interrupts stalled %s while polling',
  async stage => {
    const listeners = trackActivations()
    const stalled = new Promise(() => {})

    if (stage === 'query') {
      tabs.get.mockRejectedValue(new Error('Unavailable'))
      tabs.query.mockReturnValue(stalled)
    } else {
      tabs.get.mockReturnValue(stalled)

      if (stage === 'after reply') {
        tabs.get.mockImplementationOnce(async () => ({
          active: false,
          url,
        }))
        tabs.sendMessage.mockImplementation(async (_, m) => ({
          marker: m.marker,
          viewer,
          page: page('1'),
        }))
      }
    }

    const handle = createCircleManager()

    await handle(start, sender)
    await advanceUntil(
      () =>
        stage === 'query'
          ? tabs.query.mock.calls.length === 1
          : tabs.get.mock.calls.length === (stage === 'get' ? 1 : 2),
      25,
    )

    for (const fn of listeners) {
      fn({ tabId: 5 })
    }

    await advanceUntil(() => listeners.size === 0, 0)
    await vi.advanceTimersByTimeAsync(360000)
    expect(await handle(progressRequest, sender)).toEqual({ ok: true })
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each(['normal', 'lookup timeout', 'late notification'])(
  'reconciles an irreversible clear when the complete event crosses its deadline (%s)',
  async phase => {
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    await savePendingCheckpoint(true)
    mountHiddenCirclePage(url)
    const request = { type: 'circle-query', ...query }

    expect(await handle(request, sender)).toMatchObject({
      runs: [{ tabId: 5 }],
    })

    if (phase === 'normal') {
      tabs.get.mockResolvedValue({ active: true, url })
    } else {
      vi.spyOn(repository, 'readPendingCircleTabs').mockReturnValueOnce(
        new Promise(() => {}),
      )
    }

    let notify: (() => void) | undefined
    const dispatch = IDBTransaction.prototype.dispatchEvent

    using completion = vi
      .spyOn(IDBTransaction.prototype, 'dispatchEvent')
      .mockImplementation(function (this: IDBTransaction, event: Event) {
        if (
          event.type === 'complete'
          && this.mode === 'readwrite'
          && this.objectStoreNames.contains('avatarTabs')
          && this.objectStoreNames.contains('runs')
        ) {
          notify = () => dispatch.call(this, event)

          return true
        }

        return dispatch.call(this, event)
      })
    const result = handle(clearRequest, sender).catch(error => error.name)

    await advanceUntil(() => !!notify, 25)
    await vi.advanceTimersByTimeAsync(16000)

    if (phase === 'late notification') {
      await result
      await vi.advanceTimersByTimeAsync(2000)
    }

    notify!()
    expect(await result).toEqual({ ok: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(await handle(request, sender)).toMatchObject({ runs: [] })
    expect(releaseDocument.mock.calls).toEqual(phase === 'normal' ? [] : [[5]])
    expect(completion).toHaveBeenCalled()
    expect((await readCircle(query)).runs).toEqual([])
  },
)

test.each(['navigate', 'reload'])(
  'checks authorization of a recovered %s document',
  async kind => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      navigationEntry(kind),
    ])
    await savePendingCheckpoint(true)
    mountHiddenCirclePage(url)
    await createCircleManager()(progressRequest, sender)

    expect(releaseDocument.mock.calls).toEqual(kind === 'navigate' ? [[5]] : [])
  },
)

test.each(['activation', 'release', 'backup'])(
  'preserves a surrendered tab after pre-clear timeout and %s',
  async phase => {
    const listeners = trackActivations()
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`

    if (phase === 'release') {
      await repository.recordCircleTabRelease('1', 5, url)
    }

    if (phase === 'backup') {
      await session.set({ [key]: true })
      local.get.mockRejectedValue(new Error('unavailable'))
    }

    using read = vi
      .spyOn(repository, 'readPendingCircleTabs')
      .mockReturnValueOnce(new Promise(() => {}))
    const result = handle(clearRequest, sender)

    await advanceUntil(() => read.mock.calls.length === 1, 0)

    if (phase === 'activation') {
      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    }

    await vi.advanceTimersByTimeAsync(1100)
    expect(await result).toEqual({ ok: true })
    expect(releaseDocument).not.toHaveBeenCalled()
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect((await session.get(key))[key]).toBeUndefined()
  },
)

test('stops waiting for a silent tab lookup without activation and ignores a late rejection', async () => {
  const late = Promise.withResolvers<never>()

  tabs.get.mockReturnValueOnce(late.promise).mockResolvedValue({ active: true })
  const handle = createCircleManager()

  await handle(start, sender)
  await advanceUntil(() => tabs.get.mock.calls.length === 1, 25)
  await vi.advanceTimersByTimeAsync(21000)
  await advanceUntil(() => tabs.create.mock.calls.length === 2, 25)
  late.reject(new Error('late lookup'))
  await vi.advanceTimersByTimeAsync(0)
  expect(tabs.query).not.toHaveBeenCalled()
  expect(releaseDocument).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(650)
  await advanceUntil(
    () =>
      tabs.onActivated.removeListener.mock.calls.length
      === tabs.onActivated.addListener.mock.calls.length,
    25,
  )
  expect(await handle(progressRequest, sender)).toEqual({ ok: true })
})

async function launchCancellableScan() {
  const handle = createCircleManager()
  const result = await handle(start, sender)

  if (!('runId' in result)) {
    throw new Error('No active scan')
  }

  async function stop(clear = false) {
    let done = false
    const task = handle(
      clear ? clearRequest : { type: 'circle-cancel', runId: result.runId },
      sender,
    ).finally(() => {
      done = true
    })

    await advanceUntil(() => done, 50)
    expect(await task).toMatchObject({ ok: true })
  }

  return {
    handle,
    stop,
  }
}

test.each(['lost', 'denied', 'stalled'])(
  'does not bind a replacement during cancellation after a %s identification response',
  async phase => {
    const hit = vi.fn()
    const nav = vi
      .spyOn(performance, 'getEntriesByType')
      .mockReturnValue([
        navigationEntry(phase === 'denied' ? 'reload' : 'navigate'),
      ])

    tabs.create.mockImplementation(async options => {
      url = options.url
      mountHiddenCirclePage(url, false)
      const first = tabs.document.getMockImplementation()!

      tabs.document.mockImplementationOnce(async (id, m) => {
        const reply = await first(id, m)

        hit(reply)
        nav.mockReturnValue([navigationEntry('navigate')])
        mountHiddenCirclePage(url, false)

        if (phase === 'denied') {
          return reply
        }

        if (phase === 'stalled') {
          return new Promise(() => {})
        }

        throw new Error('lost identify')
      })

      return {
        id: 5,
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => hit.mock.calls.length > 0, 0)
    const validId = expect.any(String)

    expect(hit).toHaveBeenCalledWith(phase === 'denied' ? false : validId)
    await stop()
    expect(tabs.document).toHaveBeenCalledOnce()
    expect(tabs.sendMessage).not.toHaveBeenCalled()
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each(['taken', 'loading', 'never returned', 'second navigation'])(
  'retains activation and navigation history for late creation (%s)',
  async phase => {
    const listeners = trackActivations()
    const late = Promise.withResolvers<{ id: number }>()
    const update = trackVisitUpdates()

    tabs.create.mockImplementation(async options => {
      url = options.url

      return late.promise
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length > 0, 0)
    await stop(true)
    expect(listeners.size).toBeGreaterThan(0)

    if (phase === 'taken') {
      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    }

    if (phase === 'loading') {
      tabs.get.mockResolvedValueOnce({
        active: false,
        url: 'about:blank',
        status: 'loading',
      })
    }

    if (phase === 'never returned') {
      await vi.advanceTimersByTimeAsync(11000)
    }

    if (phase === 'second navigation') {
      update({ url, status: 'loading' })
      update({ url, status: 'loading' })
    }

    mountHiddenCirclePage(url, false)
    late.resolve({ id: 5 })
    await vi.advanceTimersByTimeAsync(3000)
    expect(releaseDocument.mock.calls).toEqual(phase === 'loading' ? [[5]] : [])
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect(listeners.size).toBe(0)
    expect(tabs.onUpdated.removeListener.mock.calls.length).toBe(
      tabs.onUpdated.addListener.mock.calls.length,
    )
  },
)

test.each(['loading', 'url'])(
  'keeps the original visit eligible during its initial %s update',
  async phase => {
    tabs.create.mockImplementation(async options => {
      url = options.url
      mountHiddenCirclePage(url, false)

      return {
        id: 5,
      }
    })
    tabs.get.mockImplementationOnce(async () => {
      for (const [update] of tabs.onUpdated.addListener.mock.calls) {
        update(5, phase === 'url' ? { url } : { status: 'loading' })
      }

      return {
        url,
        active: false,
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length > 0, 0)
    await stop()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)

test.each(['cancel', 'activate', 'timeout'])(
  'keeps the last committed coverage when a page write stalls before %s',
  async phase => {
    const listeners = trackActivations()
    const original = repository.saveCircle
    let stuck = false

    using saved = vi
      .spyOn(repository, 'saveCircle')
      .mockImplementation(async (...args) => {
        if (args[1]) {
          stuck = true

          return new Promise(() => {})
        }

        return original(...args)
      })
    tabs.sendMessage.mockImplementation(async (_, m) =>
      m.verify ? m.marker : { marker: m.marker, viewer, page: page('11') },
    )
    const { handle, stop } = await launchCancellableScan()

    await advanceUntil(() => stuck, 25)
    expect(await handle(progressRequest, sender)).toMatchObject({
      runs: [{ pages: 0, posts: 0 }],
    })

    if (phase === 'cancel') {
      await stop()
    }

    if (phase === 'activate') {
      tabs.create.mockImplementationOnce(async options => {
        url = options.url

        return {
          id: 6,
        }
      })
      tabs.sendMessage.mockImplementation(async (_, m) =>
        m.verify ? m.marker : { marker: m.marker, error: 'rateLimit' },
      )

      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    }

    if (phase === 'timeout') {
      await vi.advanceTimersByTimeAsync(10100)
    }

    await advanceUntil(() => listeners.size === 0, 25)
    expect(saved).toHaveBeenCalled()
    const snapshot = await readCircle(query)

    expect(snapshot).toMatchObject({
      participants: 0,
      runs: [
        {
          pages: 0,
          posts: 0,
          status: {
            cancel: 'cancelled',
            activate: 'detached',
            timeout: 'error',
          }[phase],
        },
        ...(phase === 'activate' ? [{ tabId: 6, status: 'rateLimit' }] : []),
      ],
    })
    expect(snapshot.runs[0]?.earliestMs).toBeUndefined()
    expect(snapshot.runs[0]?.latestMs).toBeUndefined()
  },
)

test('rolls back a cancelled native ranking put without advancing the checkpoint', async () => {
  const controller = new AbortController()
  const put = IDBObjectStore.prototype.put
  let inserted = false

  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    const req = put.apply(this, args)

    if (this.name === 'ranking') {
      inserted = true
      controller.abort()
    }

    return req
  })
  tabs.sendMessage.mockImplementation(async (_, m) =>
    m.verify ? m.marker : { marker: m.marker, viewer, page: page('11') },
  )
  let done = false
  const task = collectCircle(
    crypto.randomUUID(),
    viewer,
    range,
    controller.signal,
  ).finally(() => {
    done = true
  })

  await advanceUntil(() => done, 25)
  await task
  expect(inserted).toBe(true)
  expect(await readCircle(query)).toMatchObject({
    participants: 0,
    runs: [{ pages: 0, posts: 0, status: 'cancelled' }],
  })
})

test.each(['readAvatarTabs', 'saveAvatarTab', 'create'] as const)(
  'treats cancellation during portrait %s as a normal stop',
  async stage => {
    let stuck = false
    const stall = async () => {
      stuck = true

      return new Promise<never>(() => {})
    }

    if (stage === 'create') {
      tabs.create.mockImplementation(async options => {
        url = options.url

        return url.includes('profile/') ? stall() : { id: 5 }
      })
    } else {
      vi.spyOn(repository, stage).mockImplementation(stall)
    }

    tabs.sendMessage.mockImplementation(async (_, m) => {
      if (m.verify) {
        return m.marker
      }

      const batch = page('11')

      batch.terminal = true
      batch.profiles.push({ userId: '2', handle: 'newpeer' })

      if (!m.marker.includes('replies/')) {
        batch.events = []
      }

      return {
        marker: m.marker,
        viewer,
        page: batch,
      }
    })
    const { handle, stop } = await launchCancellableScan()

    await advanceUntil(() => stuck, 100)
    await stop()
    await vi.advanceTimersByTimeAsync(11000)
    expect(
      await handle({ ...query, type: 'circle-query' }, sender),
    ).toMatchObject({ hasFailed: false, participants: 1 })
  },
)

test('commits released checkpoints in small batches without starving a live timeline', async () => {
  await savePendingCheckpoint(true)
  mountHiddenCirclePage(url)

  for (let i = 10; i < 35; i++) {
    await saveAvatarTab('1', { tabId: i, url })
    await repository.recordCircleTabRelease('1', i, url)
  }

  const native = IDBObjectStore.prototype.delete
  let deletes = 0
  const batches = new Set<IDBTransaction>()

  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    const req = native.apply(this, args)

    if (this.name === 'avatarTabs') {
      batches.add(this.transaction)
      deletes++
      vi.advanceTimersByTime(250)
    }

    return req
  })
  await createCircleManager()(progressRequest, sender)
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  await advanceUntil(() => deletes === 25, 0)
  const db = await getCircleDatabase()

  expect(await db.count('avatarTabs')).toBe(0)
  expect(await db.count('releasedTabs')).toBe(0)
  expect(batches.size).toBeGreaterThan(1)

  for (let i = 0; i < 2; i++) {
    await createCircleManager()(progressRequest, sender)
  }

  expect(releaseDocument).toHaveBeenCalledOnce()
  expect(deletes).toBe(25)
})

test.each(['timeline', 'portrait', 'missed'])(
  'retains release protection after failed expiry for %s',
  async kind => {
    const old = Date.now() - RETENTION_MS - 60000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(old)

    await savePendingCheckpoint(kind !== 'portrait')
    clock.mockRestore()
    mountHiddenCirclePage(url)
    const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`

    await session.set({ [key]: true })
    vi.spyOn(recovery, 'expireCircleData').mockRejectedValueOnce(
      new Error('maintenance aborted'),
    )
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    await vi.advanceTimersByTimeAsync(0)
    expect(tabs.get).not.toHaveBeenCalled()
    expect((await session.get(key))[key]).toBe(true)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect(await repository.readAvatarTabs('1')).toEqual([])

    if (kind === 'missed') {
      vi.spyOn(repository, 'readPendingCircleTabs').mockRejectedValueOnce(
        new Error('read failed'),
      )
    }

    let finished = false
    const task = handle(clearRequest, sender).finally(() => {
      finished = true
    })

    await advanceUntil(() => finished, 25)
    expect(await task).toEqual({ ok: true })
    expect(tabs.get).not.toHaveBeenCalled()
    expect(releaseDocument).not.toHaveBeenCalled()
    expect((await session.get(key))[key]).toBeUndefined()
  },
)

test.each(['reject', 'stall'])(
  'cleans up once when pre-read fails, commit notification is late and confirmation reads %s',
  async phase => {
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    await savePendingCheckpoint(true)
    mountHiddenCirclePage(url)
    vi.spyOn(repository, 'readPendingCircleTabs').mockRejectedValueOnce(
      new Error('read failed'),
    )
    vi.spyOn(repository, 'isCircleAccountEmpty').mockImplementation(
      async () => {
        if (phase === 'reject') {
          throw new Error('verify failed')
        }

        return new Promise(() => {})
      },
    )
    let notify: (() => void) | undefined
    const dispatch = IDBTransaction.prototype.dispatchEvent

    vi.spyOn(IDBTransaction.prototype, 'dispatchEvent').mockImplementation(
      function (this: IDBTransaction, event: Event) {
        if (
          !notify
          && event.type === 'complete'
          && this.mode === 'readwrite'
          && this.objectStoreNames.contains('avatarTabs')
          && this.objectStoreNames.contains('runs')
        ) {
          notify = () => dispatch.call(this, event)

          return true
        }

        return dispatch.call(this, event)
      },
    )
    const result = handle(clearRequest, sender).catch(error => error.name)

    await advanceUntil(() => !!notify, 25)
    await vi.advanceTimersByTimeAsync(18000)
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await handle({ ...clearRequest, ownerId: '2' }, sender)).toEqual({
      ok: true,
    })
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    await savePendingCheckpoint(false)
    notify!()
    expect(await result).toEqual({ ok: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(releaseDocument).toHaveBeenCalledOnce()
    expect(await repository.readPendingCircleTabs('1')).toEqual([
      { tabId: 5, url },
    ])
  },
)

test('preserves the first committed page when cancellation races its completion event', async () => {
  let notify: (() => void) | undefined
  const dispatch = IDBTransaction.prototype.dispatchEvent
  const { stop } = await launchCancellableScan()

  await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)
  tabs.sendMessage.mockImplementation(async (_, m) =>
    m.verify ? m.marker : { marker: m.marker, viewer, page: page('11') },
  )
  vi.spyOn(IDBTransaction.prototype, 'dispatchEvent').mockImplementation(
    function (this: IDBTransaction, event: Event) {
      if (
        !notify
        && tabs.sendMessage.mock.calls.length > 0
        && event.type === 'complete'
        && this.mode === 'readwrite'
        && this.objectStoreNames.contains('ranking')
        && this.objectStoreNames.contains('runs')
      ) {
        notify = () => dispatch.call(this, event)

        return true
      }

      return dispatch.call(this, event)
    },
  )
  await advanceUntil(() => !!notify, 25)
  await stop()
  notify!()
  expect(await readCircle(query)).toMatchObject({
    participants: 1,
    runs: [
      { pages: 1, posts: 1, status: 'cancelled', earliestMs: range.startMs },
    ],
  })
})

test('permits initial receiver startup without accepting a second navigation', async () => {
  tabs.create.mockImplementation(async options => {
    url = options.url
    mountHiddenCirclePage(url, false)
    tabs.document.mockRejectedValueOnce(
      new Error(
        'Could not establish connection. Receiving end does not exist.',
      ),
    )

    return {
      id: 5,
    }
  })
  const { stop } = await launchCancellableScan()

  await advanceUntil(() => tabs.sendMessage.mock.calls.length === 1, 25)
  await stop()
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
})

test('restores only the unfinished release batch after abort and keeps the other timeline eligible', async () => {
  for (let id = 10; id < 30; id++) {
    const address = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

    await saveAvatarTab('1', { tabId: id, url: address })
    await repository.recordCircleTabRelease('1', id, address)
  }

  await savePendingCheckpoint(true)
  await repository.recordCircleTabRelease('1', 5, url)
  const db = await getCircleDatabase()
  const native = IDBObjectStore.prototype.delete

  using remove = vi
    .spyOn(IDBObjectStore.prototype, 'delete')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const req = native.apply(this, args)

      if (
        this.name === 'releasedTabs'
        && Array.isArray(args[0])
        && args[0][1] === 27
      ) {
        this.transaction.abort()
      }

      return req
    })
  await expect(recoverCircleRuns()).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(await db.count('releasedTabs')).toBe(5)
  expect(await db.count('avatarTabs')).toBe(5)
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
  remove.mockRestore()
  await savePendingCheckpoint(true)
  mountHiddenCirclePage(url)
  await createCircleManager()(progressRequest, sender)
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  await recoverCircleRuns()
  expect(await db.count('releasedTabs')).toBe(0)
  expect(await db.count('avatarTabs')).toBe(0)
})

function trackVisitUpdates() {
  type Change = { url?: string; status?: string; title?: string }
  type Snapshot = {
    id?: number
    active: boolean
    url?: string
    status?: string
    pendingUrl?: string
    pinned?: boolean
  }
  const listeners = new Set<
    (id: number, info: Change, tab?: Snapshot) => void
  >()

  tabs.onUpdated.addListener.mockImplementation(fn => listeners.add(fn))
  tabs.onUpdated.removeListener.mockImplementation(fn => listeners.delete(fn))

  return (info: Change, tab?: Snapshot) => {
    for (const fn of listeners) {
      fn(5, info, tab)
    }
  }
}

test.each([
  ['late', 'url-only'],
  ['late', 'loading-only'],
  ['late', 'blank'],
  ['checkpoint', 'url-only'],
  ['checkpoint', 'blank'],
])('rejects split navigation during delayed %s (%s)', async (stage, phase) => {
  const listeners = trackActivations()
  const update = trackVisitUpdates()
  const late = Promise.withResolvers<{ id: number }>()
  const gap = Promise.withResolvers<void>()
  const save = repository.saveCircle
  let waiting = false

  vi.spyOn(repository, 'saveCircle').mockImplementation(async (...args) => {
    if (args[0].status === 'running' && args[0].tabId === 5) {
      waiting = true
      await gap.promise
    }

    return save(...args)
  })
  tabs.create.mockImplementation(async opts => {
    url = opts.url
    mountHiddenCirclePage(url, false)

    return stage === 'late' ? late.promise : { id: 5 }
  })
  const { stop, handle } = await launchCancellableScan()

  await advanceUntil(
    () => (stage === 'late' ? tabs.create.mock.calls.length > 0 : waiting),
    0,
  )

  if (stage === 'late') {
    await stop(true)
  }

  update(phase === 'url-only' ? { url } : { status: 'loading' })
  update({ status: 'complete' })

  if (phase === 'blank') {
    update({ url: 'about:blank', status: 'loading' })
  }

  update(phase === 'url-only' ? { status: 'loading' } : { url })
  update({ status: 'complete' })
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
    navigationEntry('navigate'),
  ])
  mountHiddenCirclePage(url, false)
  late.resolve({ id: 5 })
  gap.resolve()
  await advanceUntil(
    () =>
      listeners.size === 0
      && tabs.onUpdated.removeListener.mock.calls.length > 0,
    25,
  )
  await vi.advanceTimersByTimeAsync(3000)
  expect(tabs.document).not.toHaveBeenCalled()
  expect(tabs.sendMessage).not.toHaveBeenCalled()
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await handle(progressRequest, sender)).toEqual({ ok: true })
})

test.each(['url', 'loading'])(
  'allows the initial %s event while the receiver identifies itself',
  async phase => {
    const update = trackVisitUpdates()

    tabs.create.mockImplementation(async opts => {
      url = opts.url
      mountHiddenCirclePage(url, false)
      const first = tabs.document.getMockImplementation()!

      tabs.document.mockImplementationOnce(async (id, m) => {
        const result = await first(id, m)

        update(phase === 'url' ? { url } : { status: 'loading' })

        return result
      })

      return {
        id: 5,
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length > 0, 0)
    await stop()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)

test.each(['late', 'regular'])(
  'releases a %s visit still loading after the first two checks',
  async phase => {
    const late = Promise.withResolvers<{ id: number }>()

    tabs.create.mockImplementation(async opts => {
      url = opts.url
      mountHiddenCirclePage(url, false)

      return phase === 'late' ? late.promise : { id: 5 }
    })
    tabs.get
      .mockResolvedValueOnce({
        active: false,
        status: 'loading',
        url: 'about:blank',
      })
      .mockResolvedValueOnce({
        active: false,
        status: 'loading',
        url: 'about:blank',
      })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length > 0, 0)
    await stop(true)
    late.resolve({ id: 5 })
    await vi.advanceTimersByTimeAsync(5000)
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect(tabs.get.mock.calls.length).toBeGreaterThanOrEqual(4)
  },
)

test.each(['during response', 'after response'])(
  'discards a page when the tab navigates away and back %s',
  async phase => {
    const update = trackVisitUpdates()
    const navigate = () => {
      update({ url: 'https://x.com/home', status: 'loading' })
      update({ url, status: 'loading' })
    }

    tabs.sendMessage
      .mockImplementationOnce(async (_, m) => {
        if (phase === 'during response') {
          navigate()
        }

        return {
          marker: m.marker,
          viewer,
          page: page('11'),
        }
      })
      .mockImplementation(async (_, m) => ({
        marker: m.marker,
        error: 'detached',
      }))

    if (phase === 'after response') {
      tabs.get
        .mockImplementationOnce(async () => ({
          active: false,
          url,
        }))
        .mockImplementationOnce(async () => {
          navigate()

          return {
            active: false,
            url,
          }
        })
    }

    await runScan()
    expect(await readCircle(query)).toMatchObject({
      participants: 0,
      runs: [{ posts: 0, status: 'detached' }],
    })
    expect(tabs.sendMessage).toHaveBeenCalledOnce()
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test('ends polling after same-document routing away and back', async () => {
  const listeners = trackActivations()
  const update = trackVisitUpdates()

  tabs.create.mockImplementation(async options => {
    url = options.url
    mountHiddenCirclePage(url, false)

    return {
      id: 5,
    }
  })
  const { handle } = await launchCancellableScan()

  await advanceUntil(() => tabs.sendMessage.mock.calls.length === 1, 25)
  const pulse = vi.mocked(window.postMessage)

  expect(pulse).toHaveBeenCalledOnce()
  vi.stubGlobal('location', new URL('https://x.com/home'))
  update({ url: 'https://x.com/home' })
  vi.stubGlobal('location', new URL(url))
  update({ url })
  await advanceUntil(
    () =>
      listeners.size === 0
      && tabs.onUpdated.removeListener.mock.calls.length > 0,
    25,
  )
  await vi.advanceTimersByTimeAsync(1300)
  expect(pulse).toHaveBeenCalledOnce()
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await handle(progressRequest, sender)).toEqual({ ok: true })
})

test.each(['remove', 'receiver', 'storage'])(
  'retries %s failure after the pre-clear read failed',
  async phase => {
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    vi.spyOn(repository, 'readPendingCircleTabs').mockRejectedValueOnce(
      new Error('pre-read'),
    )

    if (phase === 'remove') {
      releaseDocument.mockRejectedValueOnce(new Error('busy'))
    }

    if (phase === 'receiver') {
      tabs.sendMessage.mockRejectedValueOnce(new Error('unavailable'))
    }

    if (phase === 'storage') {
      local.get.mockRejectedValueOnce(new Error('unavailable'))
    }

    let done = false
    const task = handle(clearRequest, sender).finally(() => {
      done = true
    })

    await advanceUntil(() => done, 25)
    expect(await task).toEqual({ ok: true })
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect(releaseDocument.mock.calls).toEqual(
      phase === 'remove' ? [[5], [5]] : [[5]],
    )
    await expect(
      releaseDocument.mock.results.at(-1)!.value,
    ).resolves.toBeUndefined()
  },
)

test.each(['reject', 'stall', 'newer failure'])(
  'scopes failed runs to the owner and scan during delayed clear (%s)',
  async phase => {
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    const failure = vi
      .spyOn(repository, 'saveCircle')
      .mockRejectedValue(new Error('write'))
    const listeners = trackActivations()

    await handle(start, sender)
    await advanceUntil(() => listeners.size === 0, 0)
    failure.mockRestore()
    const request = { ...query, type: 'circle-query' }

    expect(await handle(request, sender)).toMatchObject({ hasFailed: true })
    await savePendingCheckpoint(true)
    tabs.get.mockResolvedValue({ active: true, url })
    vi.spyOn(repository, 'isCircleAccountEmpty').mockImplementation(
      async () => {
        if (phase === 'reject') {
          throw new Error('read')
        }

        return new Promise(() => {})
      },
    )
    let notify: (() => void) | undefined
    const dispatch = IDBTransaction.prototype.dispatchEvent

    vi.spyOn(IDBTransaction.prototype, 'dispatchEvent').mockImplementation(
      function (this: IDBTransaction, event: Event) {
        if (
          !notify
          && event.type === 'complete'
          && this.mode === 'readwrite'
          && this.objectStoreNames.contains('avatarTabs')
          && this.objectStoreNames.contains('runs')
        ) {
          notify = () => dispatch.call(this, event)

          return true
        }

        return dispatch.call(this, event)
      },
    )
    const task = handle(clearRequest, sender)

    await advanceUntil(() => !!notify, 25)
    await vi.advanceTimersByTimeAsync(18000)
    expect(await handle({ ...clearRequest, ownerId: '2' }, sender)).toEqual({
      ok: true,
    })

    if (phase === 'newer failure') {
      vi.spyOn(repository, 'saveCircle').mockRejectedValue(
        new Error('second failure'),
      )
      await handle(start, sender)
      await advanceUntil(() => listeners.size === 0, 0)
    }

    notify!()
    expect(await task).toEqual({ ok: true })
    expect(await handle(request, sender)).toMatchObject({
      hasFailed: phase === 'newer failure',
      runs: [],
    })
  },
)

async function saveRunningTimeline(id: number) {
  const address = `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`

  await repository.saveCircle({
    ...query,
    ownerHandle: 'owner',
    runId: crypto.randomUUID(),
    source: 'replies',
    status: 'running',
    updatedAtMs: Date.now(),
    tabId: id,
    url: address,
    pages: 0,
    posts: 0,
    excluded: 0,
    cleanupPending: true,
  })

  return address
}

test.each(['success', 'abort'])(
  'publishes interrupted status before deferred retirement (%s)',
  async phase => {
    for (let i = 1; i < 20; i++) {
      await repository.recordCircleTabRelease(
        '1',
        i,
        `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      )
    }

    const address = await saveRunningTimeline(25)

    await repository.recordCircleTabRelease('1', 25, address)
    const native = IDBObjectStore.prototype.delete
    const settled = Promise.withResolvers<void>()

    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const req = native.apply(this, args)

      if (this.name === 'releasedTabs') {
        if (phase === 'abort') {
          this.transaction.addEventListener('abort', () => settled.resolve())
          this.transaction.abort()
        } else if (Array.isArray(args[0]) && args[0][1] === 25) {
          this.transaction.addEventListener('complete', () => settled.resolve())
        }
      }

      return req
    })
    const req = { ...query, type: 'circle-query' }
    const handle = createCircleManager()
    const first = await handle(req, sender)

    expect(first).toMatchObject({
      runs: [{ status: 'interrupted', cleanupPending: false }],
    })
    await settled.promise
    expect(await readCircle(query)).toMatchObject({
      runs: [{ status: 'interrupted' }],
    })
    expect(await handle(req, sender)).toMatchObject({
      runs: [{ status: 'interrupted' }],
    })
    expect(tabs.get).not.toHaveBeenCalled()
  },
)

test.each(['running', 'released'])(
  'reaches a pending portrait despite slow recovery cursor reads for %s timelines',
  async kind => {
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)

    for (let i = 10; i < 35; i++) {
      const addr = await saveRunningTimeline(i)

      if (kind === 'released') {
        await repository.recordCircleTabRelease('1', i, addr)
      }
    }

    const native = IDBRequest.prototype.dispatchEvent

    vi.spyOn(IDBRequest.prototype, 'dispatchEvent').mockImplementation(
      function (this: IDBRequest, event: Event) {
        if (
          event.type === 'success'
          && this.result instanceof IDBCursor
          && this.result.source.name === 'recovery'
        ) {
          vi.advanceTimersByTime(250)
        }

        return native.call(this, event)
      },
    )
    tabs.get.mockImplementation(async id => ({
      url,
      active: id !== 5,
    }))

    for (let i = 0; i < 3; i++) {
      await createCircleManager()(progressRequest, sender)
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    const db = await getCircleDatabase()

    expect(
      (await db.getAll('runs')).filter(run => run.status === 'interrupted'),
    ).toHaveLength(25)
  },
)

test.each(['cancel', 'timeout'])(
  'removes a committed portrait checkpoint after late completion and %s',
  async phase => {
    url = ''
    const listeners = trackActivations()
    const { stop } = await launchCancellableScan()

    tabs.sendMessage.mockImplementation(async (_, m) => {
      if (m.verify) {
        return m.marker
      }

      const batch = page('11')

      batch.terminal = true
      batch.profiles.push({ userId: '2', handle: 'newpeer' })

      if (!m.marker.includes('replies/')) {
        batch.events = []
      }

      return {
        marker: m.marker,
        viewer,
        page: batch,
      }
    })
    let notify: (() => void) | undefined
    const dispatch = IDBTransaction.prototype.dispatchEvent

    vi.spyOn(IDBTransaction.prototype, 'dispatchEvent').mockImplementation(
      function (this: IDBTransaction, event: Event) {
        if (
          !notify
          && url.includes('profile/')
          && event.type === 'complete'
          && this.mode === 'readwrite'
          && this.objectStoreNames.length === 1
          && this.objectStoreNames.contains('avatarTabs')
        ) {
          notify = () => dispatch.call(this, event)

          return true
        }

        return dispatch.call(this, event)
      },
    )
    await advanceUntil(() => !!notify, 100)

    if (phase === 'cancel') {
      await stop()
    } else {
      await vi.advanceTimersByTimeAsync(10100)
    }

    await advanceUntil(() => listeners.size === 0, 25)
    notify!()
    await vi.advanceTimersByTimeAsync(0)
    expect(releaseDocument).toHaveBeenCalledTimes(6)
    expect(await repository.readAvatarTabs('1')).toEqual([])
    const db = await getCircleDatabase()

    expect(await db.count('avatarTabs')).toBe(0)
  },
)

test('ignores a status-only completion of the initial blank placeholder', async () => {
  const update = trackVisitUpdates()

  tabs.create.mockImplementation(async options => {
    url = options.url
    update({ url: 'about:blank', status: 'loading' })
    update({ status: 'complete' })
    update({ url, status: 'loading' })
    update({ status: 'complete' })
    mountHiddenCirclePage(url, false)

    return {
      id: 5,
    }
  })
  const { stop } = await launchCancellableScan()

  await advanceUntil(() => tabs.sendMessage.mock.calls.length === 1, 25)
  await stop()
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
})

test('aborts an in-flight page transaction on a status-only reload after identification', async () => {
  const update = trackVisitUpdates()
  const put = IDBObjectStore.prototype.put
  let writes = 0

  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    const req = put.apply(this, args)

    if (this.name === 'ranking') {
      writes++
      update({ status: 'loading' })
    }

    return req
  })
  tabs.sendMessage.mockImplementation(async (_, m) =>
    m.verify ? m.marker : { marker: m.marker, viewer, page: page('11') },
  )
  await runScan()
  expect(writes).toBe(1)
  expect(await readCircle(query)).toMatchObject({
    participants: 0,
    runs: [{ status: 'detached', posts: 0 }],
  })
  expect(releaseDocument).not.toHaveBeenCalled()
})

test('honors takeover between supplemental attempts after an unavailable pre-read', async () => {
  const listeners = trackActivations()
  const handle = createCircleManager()

  await handle(progressRequest, sender)
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  vi.spyOn(repository, 'readPendingCircleTabs').mockRejectedValueOnce(
    new Error('unavailable'),
  )
  releaseDocument.mockRejectedValueOnce(new Error('busy'))
  const clear = handle(clearRequest, sender)

  await advanceUntil(() => releaseDocument.mock.calls.length === 1, 25)

  for (const fn of listeners) {
    fn({ tabId: 5 })
  }

  await vi.advanceTimersByTimeAsync(1000)
  expect(await clear).toEqual({ ok: true })
  expect(releaseDocument).toHaveBeenCalledOnce()
  expect(listeners.size).toBe(0)
})

test('keeps the first status batch committed through a second batch abort and restart', async () => {
  for (let id = 10; id < 35; id++) {
    await saveRunningTimeline(id)
  }

  const db = await getCircleDatabase()
  const put = IDBObjectStore.prototype.put
  const batches = new Set<IDBTransaction>()
  let interrupted = false

  using spy = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const req = put.apply(this, args)

      if (this.name === 'runs') {
        batches.add(this.transaction)

        if (batches.size === 2 && !interrupted) {
          interrupted = true
          this.transaction.abort()
        }
      }

      return req
    })
  await expect(recoverCircleRuns()).rejects.toMatchObject({
    name: 'AbortError',
  })
  spy.mockRestore()
  const partial = await db.getAll('runs')

  expect(partial.filter(run => run.status === 'interrupted')).toHaveLength(16)
  expect(partial.filter(run => run.status === 'running')).toHaveLength(9)
  expect(await recoverCircleRuns()).toHaveLength(25)
  expect(
    (await db.getAll('runs')).every(run => run.status === 'interrupted'),
  ).toBe(true)
})

test('shares recovery after two failed opens and preserves an earlier activation', async () => {
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  const listeners = trackActivations()

  vi.spyOn(database, 'getCircleDatabase')
    .mockRejectedValueOnce(new Error('open'))
    .mockRejectedValueOnce(new Error('retry'))
  const recovery = vi.spyOn(repository, 'recoverCircleRuns')
  const handle = createCircleManager()

  for (const listener of listeners) {
    listener({ tabId: 5 })
  }

  expect(await handle(progressRequest, sender)).toEqual({
    ok: false,
    error: 'storage',
  })
  expect(recovery).not.toHaveBeenCalled()
  const results = await Promise.all([
    handle(progressRequest, sender),
    handle(progressRequest, sender),
  ])

  expect(results).toEqual([{ ok: true }, { ok: true }])
  expect(recovery).toHaveBeenCalledOnce()
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
})

test('starts the interrupted run deadline after a slow database migration', async () => {
  const db = await getCircleDatabase()
  const ready = Promise.withResolvers<typeof db>()

  using connection = vi
    .spyOn(database, 'getCircleDatabase')
    .mockReturnValueOnce(ready.promise)
  using recovery = vi.spyOn(repository, 'recoverCircleRuns')
  const handle = createCircleManager()
  const result = handle({ type: 'circle-progress', ownerId: '2' }, sender)

  await vi.advanceTimersByTimeAsync(9500)
  expect(connection).toHaveBeenCalled()
  expect(recovery).not.toHaveBeenCalled()
  ready.resolve(db)
  expect(await result).toEqual({ ok: true })
  expect(recovery).toHaveBeenCalledOnce()
  expect(recovery.mock.calls[0]![0]?.aborted).toBe(false)
})

test.each([
  'regular',
  'missed',
  'startup',
  'during close',
  'activation',
  'snapshot',
])('revokes a recovered document throughout cleanup (%s)', async phase => {
  const listeners = trackActivations()
  const update = trackVisitUpdates()
  const handle = createCircleManager()

  await handle(progressRequest, sender)
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  const navigate = () => {
    vi.stubGlobal('location', new URL('https://x.com/home'))
    update({ url: location.href })
    vi.stubGlobal('location', new URL(url))
    update({ url })
  }

  if (phase === 'missed') {
    vi.spyOn(repository, 'readPendingCircleTabs').mockRejectedValueOnce(
      new Error('read'),
    )
  }

  if (phase === 'during close') {
    tabs.get.mockImplementationOnce(async () => {
      navigate()

      return {
        url,
        active: false,
      }
    })
  } else if (phase !== 'startup') {
    releaseDocument.mockRejectedValueOnce(new Error('busy'))
  }

  const task =
    phase === 'startup'
      ? createCircleManager()(progressRequest, sender)
      : handle(clearRequest, sender)

  if (phase === 'startup') {
    navigate()
  } else if (phase !== 'during close') {
    await advanceUntil(() => releaseDocument.mock.calls.length === 1, 20)

    if (phase === 'snapshot') {
      update({}, { active: true })
    } else if (phase === 'activation') {
      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    } else {
      navigate()
    }
  }

  await vi.advanceTimersByTimeAsync(2000)
  expect(await task).toEqual({ ok: true })
  expect(releaseDocument).toHaveBeenCalledTimes(
    phase === 'startup' || phase === 'during close' ? 0 : 1,
  )
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
  expect(listeners.size).toBe(0)
  expect(tabs.onUpdated.removeListener.mock.calls.length).toBe(
    tabs.onUpdated.addListener.mock.calls.length,
  )
})

test.each(['url', 'loading', 'blank URL', 'blank status'])(
  'accepts the late initial %s without detaching the original document',
  async phase => {
    const update = trackVisitUpdates()

    tabs.create.mockImplementation(async options => {
      url = options.url

      if (phase.startsWith('blank')) {
        if (phase === 'blank URL') {
          update({ status: 'loading' })
          update({ url: 'about:blank' })
        } else {
          update({ url: 'about:blank' })
          update({ status: 'loading' })
        }

        update({ status: 'complete' })
        update({ url, status: 'loading' })
      } else {
        update(phase === 'url' ? { status: 'loading' } : { url })
      }

      mountHiddenCirclePage(url, false)

      return {
        id: 5,
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.document.mock.calls.length > 0, 0)
    await vi.advanceTimersByTimeAsync(5)

    if (!phase.startsWith('blank')) {
      update(phase === 'url' ? { url } : { status: 'loading' })
    }

    await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0, 25)
    await stop()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    expect((await readCircle(query)).runs[0]?.status).toBe('cancelled')
  },
)

test.each([
  ['create', 'url'],
  ['create', 'loading'],
  ['lookup', 'url'],
  ['lookup', 'loading'],
])(
  'honors a completed %s snapshot before a replacement %s event',
  async (stage, phase) => {
    const update = trackVisitUpdates()
    const save = repository.saveCircle
    const gate = Promise.withResolvers<void>()
    let waiting = false

    vi.spyOn(repository, 'saveCircle').mockImplementation(async (...args) => {
      if (stage === 'create' && args[0].tabId && args[0].status === 'running') {
        waiting = true
        await gate.promise
      }

      return save(...args)
    })
    tabs.create.mockImplementation(async options => {
      url = options.url
      mountHiddenCirclePage(url, false)

      if (stage === 'lookup') {
        const error = new Error('Receiving end does not exist')

        tabs.document.mockRejectedValueOnce(error).mockRejectedValueOnce(error)

        return {
          id: 5,
        }
      }

      return {
        id: 5,
        url,
        status: 'complete',
        active: false,
      }
    })
    tabs.get.mockImplementation(async () => ({
      url,
      status: 'complete',
      active: false,
    }))
    const listeners = trackActivations()
    const { stop } = await launchCancellableScan()

    await advanceUntil(
      () =>
        stage === 'create' ? waiting : tabs.document.mock.calls.length === 2,
      25,
    )
    update(phase === 'url' ? { url } : { status: 'loading' })
    update({ status: 'complete' })
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      navigationEntry('navigate'),
    ])
    mountHiddenCirclePage(url, false)
    gate.resolve()

    if (stage === 'lookup') {
      await stop()
    } else {
      await advanceUntil(() => listeners.size === 0, 25)
    }

    expect(tabs.document).toHaveBeenCalledTimes(stage === 'create' ? 0 : 2)
    expect(tabs.sendMessage).not.toHaveBeenCalled()
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test('revokes the isolated document claim after routing away and back without a background listener', async () => {
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)

  for (const address of ['https://x.com/home', url]) {
    window.dispatchEvent(
      Object.assign(new Event('wxt:locationchange'), {
        newUrl: new URL(address),
      }),
    )
  }

  await restartCircleManager()
  expect(releaseDocument).not.toHaveBeenCalled()
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
})

test.each(['released', 'pending'])(
  'reports idle after the %s recovery transaction aborts',
  async kind => {
    const address = await saveRunningTimeline(5)

    if (kind === 'released') {
      await repository.recordCircleTabRelease('1', 5, address)
    }

    const put = IDBObjectStore.prototype.put

    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (
      this: IDBObjectStore,
      ...args
    ) {
      const req = put.apply(this, args)

      this.transaction.abort()

      return req
    })
    const handle = createCircleManager()

    expect(await handle(progressRequest, sender)).toEqual({ ok: true })
    expect(
      await handle({ ...query, type: 'circle-query' }, sender),
    ).toMatchObject({ runs: [{ status: 'interrupted' }] })
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each(['loading', 'no receiver'])(
  'retries a %s timeline after the initial checkpoint write fails',
  async mode => {
    const save = repository.saveCircle

    vi.spyOn(repository, 'saveCircle').mockImplementation(async (...args) => {
      if (args[0].tabId && args[0].status === 'running') {
        throw new Error('write')
      }

      return save(...args)
    })
    tabs.create.mockImplementation(async options => {
      url = options.url
      mountHiddenCirclePage(url, false)

      if (mode === 'loading') {
        tabs.get.mockResolvedValueOnce({
          active: false,
          status: 'loading',
          url: 'about:blank',
        })
      } else {
        tabs.document.mockRejectedValueOnce(
          new Error('Receiving end does not exist'),
        )
      }

      return {
        id: 5,
      }
    })
    await runScan()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
    await restartCircleManager()
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect(releaseDocument).toHaveBeenCalledOnce()
  },
)

test.each(['loading', 'remove', 'ready'])(
  'cleans up a %s portrait after the tab checkpoint fails',
  async phase => {
    tabs.create.mockImplementation(async options => {
      url = options.url

      if (url.includes('profile/')) {
        mountHiddenCirclePage(url, false)

        if (phase === 'loading') {
          tabs.get.mockResolvedValueOnce({
            active: false,
            status: 'loading',
            url: 'about:blank',
          })
        }

        if (phase === 'remove') {
          releaseDocument.mockRejectedValueOnce(new Error('busy'))
        }
      }

      return {
        id: url.includes('profile/') ? 25 : 5,
      }
    })
    tabs.sendMessage.mockImplementation(async (_, m) => {
      if (m.verify) {
        return m.marker
      }

      const batch = page('11')

      batch.terminal = true
      batch.profiles.push({ userId: '2', handle: 'newpeer' })

      if (!m.marker.includes('replies/')) {
        batch.events = []
      }

      return {
        marker: m.marker,
        viewer,
        page: batch,
      }
    })
    const spy = vi
      .spyOn(repository, 'saveAvatarTab')
      .mockRejectedValueOnce(new Error('write'))
    const listeners = trackActivations()
    const handle = createCircleManager()

    await handle(start, sender)
    await advanceUntil(() => listeners.size === 0, 50)
    expect(spy).toHaveBeenCalledOnce()
    await restartCircleManager()
    expect(await repository.readAvatarTabs('1')).toEqual([])
    expect(releaseDocument.mock.calls.filter(([id]) => id === 25)).toHaveLength(
      phase === 'remove' ? 2 : 1,
    )
    await expect(
      releaseDocument.mock.results.at(-1)!.value,
    ).resolves.toBeUndefined()
  },
)

test.each(['cancel', 'error'])(
  'reports a stopped run after %s and a failed final save',
  async phase => {
    const save = repository.saveCircle
    const listeners = trackActivations()

    vi.spyOn(repository, 'saveCircle').mockImplementation(async (...args) => {
      if (args[0].status !== 'running') {
        throw new Error('write')
      }

      return save(...args)
    })
    tabs.sendMessage.mockImplementation(async (_, m) =>
      m.verify ? m.marker : { marker: m.marker, error: 'accountChanged' },
    )
    const { handle, stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.document.mock.calls.length > 0, 0)

    if (phase === 'cancel') {
      await stop()
    }

    await advanceUntil(() => listeners.size === 0, 25)
    expect(await handle(progressRequest, sender)).toEqual({ ok: true })
    expect(
      await handle({ ...query, type: 'circle-query' }, sender),
    ).toMatchObject({ hasFailed: true, runs: [{ status: 'interrupted' }] })
  },
)

test.each(['running', 'released'])(
  'makes durable progress on slow %s timelines without starving a portrait',
  async phase => {
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)

    for (let i = 10; i < 28; i++) {
      const address = await saveRunningTimeline(i)

      if (phase === 'released') {
        await repository.recordCircleTabRelease('1', i, address)
      }
    }

    const dispatch = IDBRequest.prototype.dispatchEvent

    vi.spyOn(IDBRequest.prototype, 'dispatchEvent').mockImplementation(
      function (this: IDBRequest, event: Event) {
        if (
          event.type === 'success'
          && this.transaction?.mode === 'readwrite'
          && this.source instanceof IDBObjectStore
          && this.source.name === 'runs'
        ) {
          vi.advanceTimersByTime(175)
        }

        return dispatch.call(this, event)
      },
    )
    const db = await getCircleDatabase()

    for (let i = 0; i < 3; i++) {
      await createCircleManager()(progressRequest, sender)
      expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
      expect(
        (await db.getAll('runs')).filter(run => run.status === 'running')
          .length,
      ).toBeLessThan(18)
    }

    expect(
      (await db.getAll('runs')).filter(run => run.status === 'running'),
    ).toHaveLength(0)
  },
)

test('retries after stalled migration discovery and discards its late response', async () => {
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  vi.resetModules()
  const stalled = Promise.withResolvers<IDBDatabaseInfo[]>()
  const lookup = vi
    .spyOn(indexedDB, 'databases')
    .mockReturnValueOnce(stalled.promise)
  const { createCircleManager: make } =
    await import('~/entrypoints/background/interactionCircle')
  const handle = make()

  await advanceUntil(() => lookup.mock.calls.length > 0, 0)
  await vi.advanceTimersByTimeAsync(6000)
  expect(
    await handle({ ...query, type: 'circle-query' }, sender),
  ).toMatchObject({ ok: true })
  expect(lookup).toHaveBeenCalledTimes(2)
  expect(verificationAttempts()).toEqual([5])
  expect(releaseDocument).not.toHaveBeenCalled()
  const open = vi.spyOn(indexedDB, 'open')

  stalled.resolve([{ name: 'x-toolkit-interaction-circle', version: 2 }])
  await vi.advanceTimersByTimeAsync(0)
  expect(open).not.toHaveBeenCalled()
})

test('cleans a settled timeline while preserving a failed status batch and its release guard', async () => {
  await savePendingCheckpoint(true)
  mountHiddenCirclePage(url)
  const address = await saveRunningTimeline(17)

  await repository.recordCircleTabRelease('1', 17, address)
  const put = IDBObjectStore.prototype.put

  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (
    this: IDBObjectStore,
    ...args
  ) {
    const request = put.apply(this, args)

    this.transaction.abort()

    return request
  })
  await restartCircleManager()
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  const db = await getCircleDatabase()

  expect(await db.get('releasedTabs', ['1', 17, address])).toBe(true)
  await restartCircleManager()
  expect(releaseDocument).toHaveBeenCalledOnce()
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
})

test.each(['url', 'loading'])(
  'stops a claimed visit on a subsequent %s even without a completion event',
  async phase => {
    const update = trackVisitUpdates()
    const listeners = trackActivations()

    tabs.create.mockImplementation(async options => {
      url = options.url
      update(phase === 'url' ? { status: 'loading' } : { url })
      mountHiddenCirclePage(url, false)

      return {
        id: 5,
      }
    })
    await launchCancellableScan()
    await advanceUntil(() => tabs.sendMessage.mock.calls.length === 1, 25)
    update(phase === 'url' ? { url } : { status: 'loading' })
    await advanceUntil(() => listeners.size === 0, 25)
    expect(releaseDocument).not.toHaveBeenCalled()
    expect(tabs.sendMessage).toHaveBeenCalledOnce()
    expect((await readCircle(query)).runs[0]?.status).toBe('detached')
  },
)

test.each(['create', 'lookup', 'about:blank', 'active'])(
  'refuses a replacement or an active tab observed through %s',
  async phase => {
    const update = trackVisitUpdates()
    const gate = Promise.withResolvers<void>()
    let waiting = false
    const save = repository.saveCircle

    vi.spyOn(repository, 'saveCircle').mockImplementation(async (...args) => {
      if (phase !== 'lookup' && args[0].tabId && args[0].status === 'running') {
        waiting = true
        await gate.promise
      }

      return save(...args)
    })
    tabs.create.mockImplementation(async opts => {
      url = opts.url
      mountHiddenCirclePage(url, false)

      if (phase === 'lookup') {
        const error = new Error('Receiving end does not exist')

        tabs.document.mockRejectedValueOnce(error).mockRejectedValueOnce(error)

        return {
          id: 5,
        }
      }

      return {
        id: 5,
        url: phase === 'create' ? 'https://x.com/home' : url,
        status: phase === 'about:blank' ? 'loading' : 'complete',
        active: phase === 'active',
      }
    })
    tabs.get.mockImplementation(async () => ({
      url,
      active: false,
      status: 'loading',
    }))
    const { stop } = await launchCancellableScan()

    await advanceUntil(
      () =>
        phase === 'lookup' ? tabs.document.mock.calls.length === 2 : waiting,
      25,
    )

    if (phase === 'about:blank') {
      update({ url: 'about:blank', status: 'loading' })
      update({ status: 'complete' })
    }

    if (phase !== 'active') {
      update({ url, status: 'loading' })
      update({ status: 'complete' })
      mountHiddenCirclePage(url, false)
    }

    gate.resolve()
    await stop()
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each(['cancel', 'write failure', 'clear'])(
  'waits for the target after a completed blank placeholder on %s',
  async phase => {
    if (phase === 'write failure') {
      const save = repository.saveCircle

      vi.spyOn(repository, 'saveCircle').mockImplementation(async (...args) => {
        if (args[0].tabId && args[0].status === 'running') {
          throw new Error('write')
        }

        return save(...args)
      })
    }

    tabs.create.mockImplementation(async opts => {
      url = opts.url
      mountHiddenCirclePage(url, false)

      return {
        id: 5,
      }
    })
    tabs.get.mockResolvedValueOnce({
      url: 'about:blank',
      active: false,
      status: 'complete',
    })

    if (phase === 'write failure') {
      await runScan()
    } else {
      const { stop } = await launchCancellableScan()

      await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)
      await stop(phase === 'clear')
    }

    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  },
)

test.each(['url', 'loading'])(
  'discards the first reply after split navigation starting with %s',
  async phase => {
    const update = trackVisitUpdates()

    tabs.create.mockImplementation(async opts => {
      url = opts.url
      update(phase === 'url' ? { url } : { status: 'loading' })

      return {
        id: 5,
      }
    })
    tabs.sendMessage.mockImplementationOnce(async (_, m) => {
      const batch = page('11')

      update(phase === 'url' ? { status: 'loading' } : { url })
      update({ status: 'complete' })
      mountHiddenCirclePage(url, false)

      return {
        marker: m.marker,
        viewer,
        page: batch,
      }
    })
    await runScan()
    expect((await readCircle(query)).runs[0]?.status).toBe('detached')
    expect((await readCircle(query)).participants).toBe(0)
  },
)

test.each(['timeline', 'portrait'])(
  'resumes cleanup after reconnecting to the database for %s',
  async kind => {
    await savePendingCheckpoint(kind === 'timeline')
    mountHiddenCirclePage(url)
    vi.resetModules()
    const stalled = Promise.withResolvers<IDBDatabaseInfo[]>()
    const lookup = vi
      .spyOn(indexedDB, 'databases')
      .mockReturnValueOnce(stalled.promise)
    const { createCircleManager: make } =
      await import('~/entrypoints/background/interactionCircle')
    const handle = make()

    await advanceUntil(() => lookup.mock.calls.length > 0, 0)
    await vi.advanceTimersByTimeAsync(6000)
    expect(
      await handle({ ...query, type: 'circle-query' }, sender),
    ).toMatchObject({ ok: true })
    stalled.resolve([])
    await vi.advanceTimersByTimeAsync(2000)
    expect(verificationAttempts()).toContain(5)
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each(['first load', 'no event'])(
  'preserves the creator decision during account cleanup with %s',
  async phase => {
    const update = trackVisitUpdates()
    const gate = Promise.withResolvers<void>()

    tabs.create.mockImplementation(async opts => {
      url = opts.url
      mountHiddenCirclePage(url, false)

      return {
        id: 5,
      }
    })
    const save = repository.saveCircle
    let waiting = false

    vi.spyOn(repository, 'saveCircle').mockImplementation(async (...args) => {
      if (args[0].tabId && args[0].status === 'running') {
        waiting = true
        await gate.promise
      }

      return save(...args)
    })
    const { handle } = await launchCancellableScan()

    await advanceUntil(() => waiting, 0)

    if (phase === 'first load') {
      tabs.get.mockImplementationOnce(async () => {
        update({ url, status: 'loading' })

        return {
          url,
          active: false,
        }
      })
    }

    for (let i = 0; i < 4; i++) {
      releaseDocument.mockRejectedValueOnce(new Error('busy'))
    }

    let done = false
    const task = handle(clearRequest, sender).finally(() => (done = true))

    await vi.advanceTimersByTimeAsync(0)
    gate.resolve()
    await advanceUntil(() => done, 25)
    expect(await task).toEqual({ ok: true })
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
    expect(releaseDocument).toHaveBeenCalledTimes(5)
  },
)

test.each(['read', 'write', 'fast'])(
  'renews the migration timeout within a batch during %s',
  async phase => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', new IDBFactory())
    const { openDB } = await import('idb')
    const legacy = await openDB('x-toolkit-interaction-circle', 2, {
      upgrade(db) {
        db.createObjectStore('profiles', { keyPath: ['ownerId', 'userId'] })
      },
    })
    const fresh = await import('~/features/interaction-circle/utils/database')

    // Each of the two batches resolves its first key from the range read.
    // Interleave destination keys after both starts to force 255 + 45 lookups.
    const sourceCount = phase === 'read' ? 302 : 300

    if (phase === 'read') {
      const existing = await fresh.openCircleDatabase()
      const seed = existing.transaction('profiles', 'readwrite')

      for (let i = 0; i < sourceCount; i++) {
        await seed.store.put({
          ownerId: '1',
          userId: String(1000 + i),
          updatedAtMs: 0,
        })
      }

      for (let i = 0; i < 300; i++) {
        await seed.store.put({
          ownerId: '1',
          userId: String((i < 255 ? 1_000_000 : 1_256_000) + i),
          updatedAtMs: 0,
        })
      }

      await seed.done
      existing.close()
    }

    const tx = legacy.transaction('profiles', 'readwrite')

    for (let i = 0; i < sourceCount; i++) {
      await tx.store.put({
        ownerId: '1',
        userId: String(1000 + i),
        updatedAtMs: Date.now(),
      })
    }

    await tx.done
    const dispatch = IDBRequest.prototype.dispatchEvent
    let count = 0

    vi.spyOn(IDBRequest.prototype, 'dispatchEvent').mockImplementation(
      function (this: IDBRequest, e: Event) {
        if (
          e.type === 'success'
          && this.transaction?.mode === 'readwrite'
          && this.transaction.db.name === 'x-toolkit-circle'
          && this.source instanceof IDBObjectStore
          && this.source.name === 'profiles'
          && (phase === 'read'
            ? this.result?.ownerId === '1'
            : Array.isArray(this.result) && this.result[0] === '1')
        ) {
          count++
          vi.advanceTimersByTime(phase === 'fast' ? 5 : 20)
        }

        return dispatch.call(this, e)
      },
    )
    const failures: unknown[] = []

    for (let i = 0; i < 2; i++) {
      try {
        const db = await fresh.getCircleDatabase()

        db.close()
        break
      } catch (error) {
        failures.push([
          error instanceof Error ? error.name : String(error),
          count,
          await legacy.count('profiles'),
        ])
      }
    }

    legacy.close()
    expect(count).toBe(300)
    expect(failures).toEqual([])
  },
)

test.each(['timeline', 'portrait', 'route', 'visible'])(
  'retains a takeover when the startup queue skips %s',
  async kind => {
    const listeners = trackActivations()
    const update = trackVisitUpdates()

    if (kind === 'timeline') {
      url = await saveRunningTimeline(5)
    } else {
      await savePendingCheckpoint(false)
    }

    mountHiddenCirclePage(url)
    const native = IDBObjectStore.prototype.put

    if (kind === 'timeline') {
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
        function (this: IDBObjectStore, ...args) {
          const req = native.apply(this, args)

          this.transaction.abort()

          return req
        },
      )
    } else {
      for (let i = 6; i <= 11; i++) {
        await saveAvatarTab('1', {
          tabId: i,
          url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
        })
      }

      tabs.get.mockImplementation(async id =>
        id === 5 ? { active: false, url } : new Promise(() => {}),
      )
    }

    const handle = createCircleManager()
    const task = handle(progressRequest, sender)

    if (kind !== 'route') {
      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    }

    if (kind === 'route') {
      update({ url: 'https://x.com/home' })
      update({ url })
    }

    if (kind === 'visible') {
      Object.assign(document, { hidden: false })
      document.dispatchEvent(new Event('visibilitychange'))
      Object.assign(document, { hidden: true })
    }

    if (kind !== 'timeline') {
      await advanceUntil(() => tabs.get.mock.calls.length >= 3, 10)
      await vi.advanceTimersByTimeAsync(3500)
    }

    await task
    expect(releaseDocument).not.toHaveBeenCalled()
    tabs.get.mockImplementation(async id => ({
      url,
      active: id !== 5,
    }))
    let done = false
    const clear = handle(clearRequest, sender).finally(() => (done = true))

    await advanceUntil(() => done, 25)
    await clear
    expect(releaseDocument).not.toHaveBeenCalledWith(5)
  },
)

test.each([
  'abort',
  'stall',
  'control',
  'session read',
  'session write',
  'healthy session',
  'both writes',
  'abort with timeout',
  'stale session',
  'malformed session',
  'same manager',
  'fresh worker',
  'local survives',
  'session survives',
  'shared modules',
])(
  'recovers another account after a status write or cursor failure (%s)',
  async phase => {
    await saveRunningTimeline(7)

    const dualFailure = [
      'both writes',
      'same manager',
      'fresh worker',
      'shared modules',
    ].includes(phase)

    if (
      phase === 'session write'
      || phase === 'local survives'
      || dualFailure
    ) {
      session.set.mockRejectedValue(new Error('session'))
    }

    if (phase === 'session survives' || dualFailure) {
      local.set.mockRejectedValue(new Error('local'))
    }

    if (phase === 'session read') {
      session.get.mockImplementation(async key => {
        if (key === 'circleStatusOffset') {
          throw new Error('session')
        }

        return {}
      })
    }

    const address = `https://x.com/peer/with_replies#xtk-circle-replies/${crypto.randomUUID()}`

    await repository.saveCircle({
      ...query,
      ownerId: '2',
      ownerHandle: 'peer',
      runId: crypto.randomUUID(),
      status: 'running',
      source: 'replies',
      tabId: 8,
      url: address,
      pages: 0,
      posts: 0,
      excluded: 0,
      updatedAtMs: Date.now(),
      cleanupPending: true,
    })
    mountHiddenCirclePage(address)
    tabs.get.mockImplementation(async id => ({
      active: id !== 8,
      url: address,
    }))
    const native = IDBObjectStore.prototype.get

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const req = native.apply(this, args)

      if (
        this.name === 'runs'
        && this.transaction.mode === 'readwrite'
        && Array.isArray(args[0])
        && args[0][0] === '1'
      ) {
        if (phase === 'abort' || phase === 'abort with timeout') {
          this.transaction.abort()
        }

        if (phase !== 'control' && phase !== 'abort') {
          vi.advanceTimersByTime(5010)
        }
      }

      return req
    })

    vi.resetModules()
    const initial = await import('~/entrypoints/background/interactionCircle')
    let restart = initial.createCircleManager

    const handle = restart()

    await handle(progressRequest, sender)
    expect(verificationAttempts()).toHaveLength(
      phase === 'control' || phase === 'abort' || dualFailure ? 1 : 0,
    )

    const reload =
      phase.includes('session')
      || phase === 'local survives'
      || phase === 'fresh worker'

    if (reload) {
      if (phase === 'stale session' || phase === 'malformed session') {
        await session.set({
          circleStatusOffset:
            phase === 'stale session'
              ? { key: null, revision: 1 }
              : { key: 'NaN', revision: Number.MAX_SAFE_INTEGER - 1 },
        })
      }

      vi.resetModules()
      const fresh = await import('~/entrypoints/background/interactionCircle')

      restart = fresh.createCircleManager
    }

    const resume = () =>
      (phase === 'same manager' ? handle : restart())(progressRequest, sender)

    await resume()
    const db = await getCircleDatabase()
    const value = (await db.getAll('runs')).find(x => x.ownerId === '2')

    for (let i = 0; i < 2; i++) {
      if (reload) {
        vi.resetModules()
        restart = (await import('~/entrypoints/background/interactionCircle'))
          .createCircleManager
      }

      await resume()
    }

    await clearCircleAccount('2')
    expect([value?.status, verificationAttempts()]).toEqual([
      'interrupted',
      [8],
    ])
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each(['complete snapshot', 'status event'])(
  'rejects navigation after observing completion via %s',
  async phase => {
    const listeners = new Set<
      (
        id: number,
        change: { status?: string; title?: string },
        tab: { id: number; url: string; status: string; active: boolean },
      ) => void
    >()

    tabs.onUpdated.addListener.mockImplementation(fn => listeners.add(fn))
    tabs.onUpdated.removeListener.mockImplementation(fn => listeners.delete(fn))
    const gate = Promise.withResolvers<void>()
    let waiting = false
    const save = repository.saveCircle

    vi.spyOn(repository, 'saveCircle').mockImplementation(async (...args) => {
      if (args[0].tabId && args[0].status === 'running') {
        waiting = true
        await gate.promise
      }

      return save(...args)
    })
    tabs.create.mockImplementation(async opts => {
      url = opts.url
      mountHiddenCirclePage(url, false)

      return {
        id: 5,
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => waiting, 0)

    for (const fn of listeners) {
      fn(
        5,
        phase === 'status event'
          ? { status: 'complete' }
          : { title: 'initial' },
        { id: 5, url, status: 'complete', active: false },
      )
    }

    for (const fn of listeners) {
      fn(
        5,
        { status: 'loading' },
        { id: 5, url, status: 'loading', active: false },
      )
    }

    mountHiddenCirclePage(url, false)
    gate.resolve()
    await stop()
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

async function clearAndWaitForCleanup(
  handle: ReturnType<typeof createCircleManager>,
) {
  let done = false
  const task = handle(clearRequest, sender).finally(() => (done = true))

  await advanceUntil(() => done, 25)
  expect(await task).toMatchObject({ ok: true })
}

test.each(['snapshot', 'gap', 'prior', 'clear', 'control', 'visible'])(
  'preserves a portrait takeover across recovery and clear retries (%s)',
  async kind => {
    await savePendingCheckpoint(false)
    const doc = mountHiddenCirclePage(url)
    const listeners = trackActivations()
    const activate = () => {
      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    }

    if (kind === 'snapshot' || kind === 'visible') {
      vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
        new Error('snapshot'),
      )
    }

    if (kind === 'gap' || kind === 'prior') {
      vi.spyOn(database, 'getCircleDatabase')
        .mockRejectedValueOnce(new Error('a'))
        .mockRejectedValueOnce(new Error('b'))
    }

    if (kind === 'clear') {
      releaseDocument.mockRejectedValueOnce(new Error('busy'))
    }

    const handle = createCircleManager()

    if (kind !== 'gap' && kind !== 'clear') {
      activate()
    }

    if (kind === 'visible') {
      doc.hidden = false
      doc.dispatchEvent(new Event('visibilitychange'))
      doc.hidden = true
    }

    await handle(progressRequest, sender)

    if (kind === 'gap') {
      activate()
      await handle(progressRequest, sender)
    }

    let observedClear = false

    if (kind === 'clear') {
      releaseDocument.mockClear()
      vi.spyOn(repository, 'readPendingCircleTabs').mockImplementationOnce(
        async () => {
          observedClear = listeners.size > 0
          activate()

          throw new Error('read')
        },
      )
      vi.spyOn(repository, 'clearCircleAccount').mockRejectedValueOnce(
        new Error('clear'),
      )
      const task = handle(clearRequest, sender).catch(() => null)

      await vi.advanceTimersByTimeAsync(0)
      await task
    }

    expect(observedClear).toBe(kind === 'clear')
    await clearAndWaitForCleanup(handle)
    expect(releaseDocument).not.toHaveBeenCalled()
    expect(listeners.size).toBe(0)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)

test.each([
  'blank',
  'blank initial',
  'blank loading',
  'blank control',
  'no placeholder event',
])(
  'releases the original document after initial placeholder updates (%s)',
  async phase => {
    const update = trackVisitUpdates()
    const fire = (
      change: { url?: string; status: string },
      address: string,
    ) => {
      update(change, {
        id: 5,
        active: false,
        url: address,
        status: change.status,
      })
    }

    tabs.create.mockImplementation(async opts => {
      url = opts.url

      if (phase === 'blank control') {
        fire({ url: 'about:blank', status: 'loading' }, 'about:blank')
      }

      if (phase === 'blank loading') {
        fire({ status: 'loading' }, 'about:blank')
      }

      if (phase === 'blank control') {
        fire({ status: 'complete' }, 'about:blank')
      }

      mountHiddenCirclePage(url, false)

      return {
        id: 5,
        active: false,
        url: 'about:blank',
        status: phase === 'blank initial' ? 'complete' : 'loading',
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)

    if (phase.startsWith('blank') && phase !== 'blank control') {
      fire({ status: 'complete' }, 'about:blank')
    }

    fire({ url, status: 'loading' }, url)
    fire({ status: 'complete' }, url)
    await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0, 25)
    await stop()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  },
)

test.each(['terminated', 'control'])(
  'shares a usable database connection after %s',
  async phase => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', new IDBFactory())
    const { unwrap } = await import('idb')
    const { forceCloseDatabase } = await import('fake-indexeddb')
    const fresh = await import('~/features/interaction-circle/utils/database')
    const db = await fresh.getCircleDatabase()

    if (phase === 'terminated') {
      const done = new Promise(resolve =>
        db.addEventListener('close', resolve, { once: true }),
      )
      const close = forceCloseDatabase as unknown as (
        connection: IDBDatabase,
      ) => void

      close(unwrap(db))
      await done
    }

    const [first, second] = await Promise.all([
      fresh.getCircleDatabase(),
      fresh.getCircleDatabase(),
    ])

    expect(first === db).toBe(phase === 'control')
    expect(first).toBe(second)
    expect(await first.count('runs')).toBe(0)
    expect(await second.count('runs')).toBe(0)
    first.close()
  },
)

test.each([
  'pending',
  'route',
  'active',
  'regular',
  'restored',
  'different marker',
])('uses the full tab snapshot during recovery (%s)', async phase => {
  const update = trackVisitUpdates()

  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  const handle = createCircleManager()

  update(
    { title: 'page' },
    {
      id: 5,
      active: phase === 'active',
      url:
        phase === 'route' || phase === 'restored'
          ? 'https://x.com/home'
          : phase === 'different marker'
            ? `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
            : url,
      pendingUrl: phase === 'pending' ? 'https://x.com/home' : undefined,
    },
  )

  if (phase === 'restored') {
    update({ title: 'back' }, { active: false, url })
  }

  await handle(progressRequest, sender)
  expect(releaseDocument).toHaveBeenCalledTimes(phase === 'regular' ? 1 : 0)
  expect(await repository.readPendingCircleTabs('1')).toEqual([])
})

test.each([
  'startup abort',
  'clear abort',
  'preclear only',
  'activation only',
  'page visible',
])(
  'retains a timeline takeover across interrupted transactions (%s)',
  async phase => {
    await savePendingCheckpoint(true)
    const doc = mountHiddenCirclePage(url)
    const listeners = trackActivations()
    const activate = () => {
      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    }
    const read = IDBIndex.prototype.getAll
    let abortRead = phase === 'startup abort'
    let observed = 0

    vi.spyOn(IDBIndex.prototype, 'getAll').mockImplementation(function (
      this: IDBIndex,
      ...args
    ) {
      const req = read.apply(this, args)

      if (this.name === 'recovery' && abortRead) {
        observed = listeners.size
        activate()
        abortRead = false
        queueMicrotask(() => this.objectStore.transaction.abort())
      }

      return req
    })

    if (phase !== 'startup abort') {
      releaseDocument.mockRejectedValueOnce(new Error('busy'))
    }

    const handle = createCircleManager()

    await handle(progressRequest, sender)
    releaseDocument.mockClear()

    if (phase !== 'startup abort') {
      abortRead = phase !== 'activation only'

      if (phase === 'page visible') {
        doc.hidden = false
        doc.dispatchEvent(new Event('visibilitychange'))
        doc.hidden = true
      }

      if (phase !== 'preclear only') {
        const del = IDBObjectStore.prototype.delete

        vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(
          function (this: IDBObjectStore, ...args) {
            const req = del.apply(this, args)

            queueMicrotask(() => this.transaction.abort())

            return req
          },
        )
      }

      const task = handle(clearRequest, sender).catch(() => null)

      if (!abortRead) {
        await advanceUntil(() => listeners.size > 0, 0)
        activate()
      }

      let done = false

      task.finally(() => (done = true))
      await advanceUntil(() => done, 25)
    }

    expect(observed > 0).toBe(phase !== 'activation only')

    await clearAndWaitForCleanup(handle)
    expect(releaseDocument).not.toHaveBeenCalled()
    expect(listeners.size).toBe(0)
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)
test.each([
  'same worker',
  'after failure',
  'after restart',
  'double open restart',
  'clear restart',
  'visible restart',
  'navigation restart',
  'session failure restart',
  'no fault',
])(
  'preserves takeovers across unavailable snapshots and worker restarts (%s)',
  async phase => {
    const listeners = trackActivations()
    const update = trackVisitUpdates()

    await savePendingCheckpoint(false)
    const doc = mountHiddenCirclePage(url)
    const activate = () => {
      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    }

    if (phase === 'session failure restart') {
      session.set.mockRejectedValue(new Error('session'))
    }

    if (phase === 'double open restart') {
      vi.spyOn(database, 'getCircleDatabase')
        .mockRejectedValueOnce(new Error('a'))
        .mockRejectedValueOnce(new Error('b'))
    } else if (phase === 'clear restart') {
      releaseDocument.mockRejectedValueOnce(new Error('busy'))
    } else if (phase !== 'no fault') {
      vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
        new Error('snapshot'),
      )
    }

    const handle = createCircleManager()

    if (phase === 'navigation restart') {
      update({ url: 'https://x.com/home' })
      update({ url })
    } else if (phase !== 'after failure' && phase !== 'clear restart') {
      activate()
    }

    if (phase === 'visible restart') {
      doc.hidden = false
      doc.dispatchEvent(new Event('visibilitychange'))
      doc.hidden = true
    }

    await handle(progressRequest, sender)

    if (phase === 'after failure') {
      activate()
    }

    let deletionError: unknown

    if (phase === 'clear restart') {
      releaseDocument.mockClear()
      vi.spyOn(repository, 'readPendingCircleTabs').mockImplementationOnce(
        async () => {
          activate()

          throw new Error('preclear')
        },
      )
      vi.spyOn(repository, 'clearCircleAccount').mockRejectedValueOnce(
        new Error('delete'),
      )
      deletionError = await handle(clearRequest, sender).catch(
        (error: unknown) => error,
      )
    }

    expect(deletionError).toEqual(
      phase === 'clear restart' ? new Error('delete') : undefined,
    )

    if (phase.includes('restart')) {
      vi.resetModules()
      const fresh = await import('~/entrypoints/background/interactionCircle')

      await fresh.createCircleManager()(progressRequest, sender)
    } else {
      await clearAndWaitForCleanup(handle)
    }

    expect(releaseDocument).not.toHaveBeenCalled()
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)

test.each([
  'fresh',
  'terminated',
  'deleted',
  'deleted expired',
  'deleted in flight',
])(
  'uses the current database for repeated ranking queries (%s)',
  async phase => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', new IDBFactory())
    const { unwrap, deleteDB } = await import('idb')
    const { forceCloseDatabase } = await import('fake-indexeddb')
    const fresh = await import('~/features/interaction-circle/utils/database')
    const repo = await import('~/features/interaction-circle/utils/repository')
    const bg = await import('~/entrypoints/background/interactionCircle')
    const db = await fresh.getCircleDatabase()
    const handle = bg.createCircleManager()

    await handle(progressRequest, sender)
    await repo.saveCircle(
      {
        ...query,
        ownerHandle: 'owner',
        runId: crypto.randomUUID(),
        source: 'replies',
        pages: 1,
        posts: 1,
        excluded: 0,
        url: 'https://x.com/owner',
        updatedAtMs: Date.now(),
        status: 'end',
      },
      page('111'),
    )
    const message = { ...query, type: 'circle-query' }
    const captured = Promise.withResolvers<number>()
    const release = Promise.withResolvers<void>()
    const read = repo.readCircle

    vi.spyOn(repo, 'readCircle').mockImplementationOnce(async (...args) => {
      const snapshot = await read(...args)

      captured.resolve(snapshot.participants)

      if (phase === 'deleted in flight') {
        await release.promise
      }

      return snapshot
    })
    const first = handle(message, sender)

    expect(await captured.promise).toBe(1)

    if (phase !== 'deleted in flight') {
      await first
    }

    if (phase !== 'fresh') {
      const done = new Promise(resolve =>
        db.addEventListener('close', resolve, { once: true }),
      )
      const close = forceCloseDatabase as unknown as (
        connection: IDBDatabase,
      ) => void

      close(unwrap(db))
      await done
    }

    if (phase.startsWith('deleted')) {
      await deleteDB('x-toolkit-circle')
    }

    if (phase === 'deleted expired') {
      await vi.advanceTimersByTimeAsync(5500)
    }

    const actual = await repo.readCircle(query)

    release.resolve()
    expect(await first).toMatchObject({
      participants: phase === 'deleted in flight' ? 0 : 1,
    })
    const again = await handle(message, sender)

    const reopened = await fresh.getCircleDatabase()

    reopened.close()
    expect(again).toMatchObject({
      participants: actual.participants,
      runs: actual.runs,
    })
  },
)

test.each([
  'active snapshot',
  'unexpected destination',
  'unmarked reload',
  'known target',
  'replacement reload',
])(
  'protects a replacement after an addressless completion (%s)',
  async phase => {
    const update = trackVisitUpdates()

    tabs.create.mockImplementation(async options => {
      url = options.url

      return {
        id: 5,
        active: false,
        status: 'loading',
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)

    if (phase === 'known target') {
      update({ url }, { active: false, url })
    }

    update(
      { status: 'complete' },
      {
        id: 5,
        status: 'complete',
        active: phase === 'active snapshot',
        pendingUrl:
          phase === 'unexpected destination' ? 'https://x.com/home' : undefined,
      },
    )

    if (phase === 'unmarked reload') {
      update({ status: 'loading' }, { active: false })
    }

    if (phase === 'replacement reload') {
      vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
        navigationEntry('reload'),
      ])
    }

    update({ status: 'loading', url }, { active: false, url })
    mountHiddenCirclePage(url, false)
    update({ status: 'complete' }, { active: false, url })
    await stop()
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each([
  'initial known',
  'blank disclosed',
  'blank hidden',
  'no blank status',
  'initial then hidden',
  'no URL',
])(
  'accepts the first marked load after a placeholder with restricted tab access (%s)',
  async phase => {
    const update = trackVisitUpdates()

    tabs.create.mockImplementation(async opts => {
      url = opts.url

      if (phase === 'initial known') {
        update({ url: 'about:blank', status: 'loading' })
      }

      if (phase === 'initial then hidden') {
        update(
          { status: 'loading' },
          { id: 5, active: false, url: 'about:blank' },
        )
      }

      return {
        id: 5,
        active: false,
        url: phase === 'no URL' ? undefined : 'about:blank',
        status: 'loading',
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)

    if (phase !== 'no blank status') {
      update(
        { status: 'complete' },
        {
          id: 5,
          status: 'complete',
          active: false,
          url: phase === 'blank disclosed' ? 'about:blank' : undefined,
        },
      )
    }

    update({ status: 'loading', url }, { active: false, url })
    mountHiddenCirclePage(url, false)
    update({ status: 'complete' }, { active: false, url })
    await stop()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  },
)

test.each([
  'active',
  'pending',
  'route',
  'fallback active',
  'recover active',
  'recover pending',
  'recover active on time',
  'recover active during confirmation',
  'active during confirmation',
  'regular',
  'recover regular',
])(
  'retains only negative evidence from a timed out tab lookup (%s)',
  async phase => {
    const recovered = phase.startsWith('recover')
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    const late = Promise.withResolvers<unknown>()

    if (recovered) {
      await savePendingCheckpoint(false)
      mountHiddenCirclePage(url)
    } else {
      tabs.create.mockImplementation(async options => {
        url = options.url
        mountHiddenCirclePage(url, false)

        return {
          id: 5,
        }
      })
      await handle(start, sender)
      await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0, 25)
    }

    const fallback = phase.startsWith('fallback')

    if (fallback) {
      tabs.get.mockRejectedValueOnce(new Error('busy'))
      tabs.query.mockReturnValueOnce(late.promise)
    } else {
      tabs.get.mockReturnValueOnce(late.promise)
    }

    const n = tabs.get.mock.calls.length
    const task = handle(clearRequest, sender)

    await advanceUntil(
      () =>
        fallback
          ? tabs.query.mock.calls.length > 0
          : tabs.get.mock.calls.length > n,
      20,
    )

    if (phase.endsWith('during confirmation')) {
      const confirm = tabs.document.getMockImplementation()!

      tabs.document.mockImplementationOnce(async (id, message) => {
        const result = await confirm(id, message)

        late.resolve({ id, active: true, url })
        await vi.advanceTimersByTimeAsync(0)

        return result
      })
      await advanceUntil(() => tabs.get.mock.calls.length >= n + 3, 25)
    } else {
      await vi.advanceTimersByTimeAsync(phase.endsWith('on time') ? 250 : 1100)
    }

    const tab = {
      id: 5,
      active: phase.includes('active'),
      url: phase === 'route' ? 'https://x.com/home' : url,
      pendingUrl: phase.includes('pending') ? 'https://x.com/home' : undefined,
    }

    late.resolve(fallback ? [tab] : tab)
    let done = false

    task.finally(() => (done = true))
    await advanceUntil(() => done, 25)
    expect(await task).toEqual({ ok: true })
    expect(releaseDocument).toHaveBeenCalledTimes(
      phase.endsWith('regular') ? 1 : 0,
    )
  },
)

for (const timeline of [true, false]) {
  test.each([
    'normal',
    'snapshot',
    'session hidden',
    'session visible',
    'session lookup failure',
    'idle remove',
    'idle busy',
    'idle visible',
    'idle restart',
    'idle control',
    'session pending',
  ])(
    `protects a pending ${timeline ? 'timeline' : 'portrait'} between cleanup attempts (%s)`,
    async phase => {
      const listeners = trackActivations()

      await savePendingCheckpoint(timeline)
      const doc = mountHiddenCirclePage(url)
      const activate = () => {
        for (const fn of listeners) {
          fn({ tabId: 5 })
        }
      }

      if (phase === 'snapshot' || phase.startsWith('session')) {
        vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
          new Error('snapshot'),
        )
      }

      if (phase.startsWith('session')) {
        session.set.mockRejectedValue(new Error('session'))
      }

      if (phase === 'session hidden') {
        tabs.get.mockResolvedValue({ active: false })
      }

      if (phase === 'session lookup failure') {
        tabs.get.mockRejectedValueOnce(new Error('busy'))
      }

      if (phase === 'session pending') {
        tabs.get.mockReturnValueOnce(new Promise(() => {}))
      }

      if (phase.startsWith('idle')) {
        if (phase === 'idle busy') {
          tabs.sendMessage.mockResolvedValueOnce(undefined)
        } else {
          releaseDocument.mockRejectedValueOnce(new Error('busy'))
        }
      }

      const handle = createCircleManager()

      if (!phase.startsWith('idle')) {
        activate()
      }

      await handle(progressRequest, sender)

      const pending = phase.startsWith('idle')
        ? await repository.readPendingCircleTabs('1')
        : undefined

      expect(pending?.length).toBe(phase.startsWith('idle') ? 1 : undefined)

      if (phase.startsWith('idle')) {
        releaseDocument.mockClear()

        if (phase !== 'idle control') {
          activate()
        }

        if (phase === 'idle visible') {
          doc.hidden = false
          doc.dispatchEvent(new Event('visibilitychange'))
          doc.hidden = true
        }
      }

      if (phase.startsWith('idle') && phase !== 'idle restart') {
        await clearAndWaitForCleanup(handle)
      } else {
        vi.resetModules()
        const fresh = await import('~/entrypoints/background/interactionCircle')

        await fresh.createCircleManager()(progressRequest, sender)
      }

      expect(releaseDocument).toHaveBeenCalledTimes(
        phase === 'idle control' ? 1 : 0,
      )
      expect(await repository.readPendingCircleTabs('1')).toEqual([])
    },
  )
}

test.each([1, 2, 5, 6, 7])(
  'reaches a healthy account after %i stalled owners across restarts without extension storage',
  async stalled => {
    const db = await getCircleDatabase()
    const healthy = String(stalled + 1)

    for (let i = 1; i <= stalled + 1; i++) {
      await repository.saveCircle({
        ...query,
        ownerId: String(i),
        ownerHandle: 'owner',
        runId: crypto.randomUUID(),
        source: 'replies',
        status: 'running',
        updatedAtMs: Date.now(),
        pages: 0,
        posts: 0,
        excluded: 0,
        url: 'https://x.com/',
      })
    }

    session.set.mockRejectedValue(new Error('session'))
    local.set.mockRejectedValue(new Error('local'))
    const native = IDBObjectStore.prototype.get

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const ret = native.apply(this, args)

      if (
        this.name === 'runs'
        && this.transaction.mode === 'readwrite'
        && Array.isArray(args[0])
        && Number(args[0][0]) <= stalled
      ) {
        vi.advanceTimersByTime(args[0][0] === '1' ? 5010 : 210)
      }

      return ret
    })
    const states = []

    for (let i = 0; i < 4; i++) {
      vi.resetModules()
      const fresh = await import('~/entrypoints/background/interactionCircle')

      await fresh.createCircleManager()(progressRequest, sender)
      states.push(
        (await db.getAll('runs')).find(x => x.ownerId === healthy)?.status,
      )
    }

    for (let i = 1; i <= stalled + 1; i++) {
      await clearCircleAccount(String(i))
    }

    expect(states.at(-1)).toBe('interrupted')
  },
)
test.each(['ok', 'snapshot', 'snapshot shared'])(
  'releases a ranking subscriber even when startup recovery is incomplete (%s)',
  async phase => {
    if (phase !== 'ok') {
      vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
        new Error('snapshot'),
      )
    }

    const gate = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    const read = repository.readCircle

    vi.spyOn(repository, 'readCircle').mockImplementation(async (...args) => {
      entered.resolve()
      await gate.promise

      return read(...args)
    })
    const handle = createCircleManager()
    const request = {
      type: 'circle-query',
      ...query,
      requestId: crypto.randomUUID(),
    }
    const result = handle(request, { ...sender, tab: { id: 19 } })
    const remaining = phase.includes('shared')
      ? handle(
          { ...request, requestId: crypto.randomUUID() },
          { ...sender, tab: { id: 20 } },
        )
      : undefined

    await entered.promise
    await handle.releaseTab(19)
    gate.resolve()

    expect((await remaining)?.ok).toBe(
      phase.includes('shared') ? true : undefined,
    )

    expect(await result).toMatchObject({ ok: false, error: 'superseded' })
  },
)
test.each([
  'same',
  'route',
  'different marker',
  'different marker same worker',
])(
  'preserves the observed document fingerprint through recovery failure (%s)',
  async phase => {
    const update = trackVisitUpdates()

    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
      new Error('snapshot'),
    )
    const handle = createCircleManager()

    update(
      { title: 'new' },
      {
        active: false,
        url:
          phase === 'same'
            ? url
            : phase === 'route'
              ? 'https://x.com/home'
              : `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      },
    )
    await handle(progressRequest, sender)

    if (phase.includes('same worker')) {
      await handle(progressRequest, sender)
    } else {
      vi.resetModules()
      const fresh = await import('~/entrypoints/background/interactionCircle')

      await fresh.createCircleManager()(progressRequest, sender)
    }

    expect(releaseDocument).not.toHaveBeenCalled()

    expect(verificationAttempts()).toEqual(
      phase.includes('same worker') ? [] : [5],
    )
  },
)
test.each(['late blank', 'blank', 'late foreign', 'late original'])(
  'applies the same terminal address checks before and after a timeout (%s)',
  async phase => {
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const late = Promise.withResolvers<unknown>()

    tabs.get.mockReturnValueOnce(late.promise)
    const task = handle(clearRequest, sender)

    await advanceUntil(() => tabs.get.mock.calls.length > 0, 20)
    await vi.advanceTimersByTimeAsync(phase.startsWith('late') ? 1100 : 250)
    late.resolve({
      id: 5,
      status: 'complete',
      active: false,
      url: phase.includes('blank')
        ? 'about:blank'
        : phase === 'late original'
          ? url
          : 'https://x.com/home',
    })
    let done = false

    task.finally(() => (done = true))
    await advanceUntil(() => done, 25)
    expect(releaseDocument).toHaveBeenCalledTimes(
      phase === 'late original' ? 1 : 0,
    )
  },
)
test.each(['loading first', 'url first', 'together', 'snapshot url'])(
  'recognizes complementary target events after an addressless placeholder (%s)',
  async phase => {
    const update = trackVisitUpdates()

    tabs.create.mockImplementation(async opts => {
      url = opts.url

      return {
        id: 5,
        active: false,
        url: 'about:blank',
        status: 'loading',
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)
    update({ status: 'complete' }, { id: 5, active: false, status: 'complete' })

    if (phase === 'loading first') {
      update({ status: 'loading' }, { active: false })
      update({ url }, { active: false, url })
    }

    if (phase === 'url first') {
      update({ url }, { active: false, url })
      update({ status: 'loading' }, { active: false, url })
    }

    if (phase === 'snapshot url') {
      update({ status: 'loading' }, { active: false, url })
    }

    if (phase === 'together') {
      update({ status: 'loading', url }, { active: false, url })
    }

    mountHiddenCirclePage(url, false)
    update({ status: 'complete' }, { active: false, url })
    await stop()
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  },
)

test.each(['active', 'foreign', 'repeat', 'no address', 'pending'])(
  'rejects a takeover between split placeholder updates (%s)',
  async phase => {
    const update = trackVisitUpdates()
    const activated = trackActivations()

    tabs.create.mockImplementation(async opts => {
      url = opts.url

      return {
        id: 5,
        active: false,
        url: 'about:blank',
        status: 'loading',
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)
    update({ status: 'complete' }, { id: 5, active: false, status: 'complete' })
    update({ status: 'loading' }, { active: false })

    if (phase === 'active') {
      for (const notify of activated) {
        notify({ tabId: 5 })
      }
    }

    if (phase === 'foreign') {
      update({ url: 'https://x.com/home' }, { active: false })
    }

    if (phase === 'repeat') {
      update({ status: 'loading' }, { active: false })
    }

    if (phase === 'pending') {
      update(
        { title: 'redirect' },
        { active: false, pendingUrl: 'https://x.com/home' },
      )
    }

    if (phase !== 'no address') {
      update({ url }, { active: false, url })
    }

    mountHiddenCirclePage(url, false)
    update({ status: 'complete' }, { active: false, status: 'complete' })
    await stop()
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each([
  'silent session',
  'database abort',
  'different marker',
  'both areas full',
])(
  'retains a takeover across simultaneous snapshot and backup failures (%s)',
  async phase => {
    const activated = trackActivations()
    const update = trackVisitUpdates()

    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    tabs.get.mockResolvedValue({ active: false })
    vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
      new Error('snapshot'),
    )

    if (phase === 'silent session') {
      session.set.mockReturnValueOnce(new Promise(() => {}))
    } else {
      session.set.mockRejectedValue(new Error('session'))
    }

    if (phase === 'both areas full') {
      local.set.mockRejectedValue(new Error('quota'))
    }

    if (phase === 'database abort') {
      const put = IDBObjectStore.prototype.put

      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args
      ) {
        const request = put.apply(this, args)

        if (this.name === 'releasedTabs') {
          this.transaction.abort()
        }

        return request
      })
    }

    const handle = createCircleManager()

    if (phase === 'different marker') {
      update(
        { title: 'new' },
        {
          active: false,
          url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
        },
      )
    } else {
      for (const fn of activated) {
        fn({ tabId: 5 })
      }
    }

    await handle(progressRequest, sender)
    await vi.advanceTimersByTimeAsync(150)
    const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`

    await advanceUntil(
      () =>
        phase === 'database abort'
          ? local.set.mock.calls.some(([patch]) => patch[key])
          : session.set.mock.calls.length > 0,
      0,
    )
    vi.resetModules()
    const fresh = await import('~/entrypoints/background/interactionCircle')

    await fresh.createCircleManager()(progressRequest, sender)
    expect(releaseDocument).not.toHaveBeenCalled()
    expect(await repository.readPendingCircleTabs('1')).toEqual([])
  },
)

for (const timeline of [true, false]) {
  test.each([
    'healthy',
    'session',
    'local',
    'both',
    'both update',
    'both visible',
    'both same worker',
    'both no takeover',
    'both stalled',
    'both query',
  ])(
    `preserves an idle ${timeline ? 'timeline' : 'portrait'} takeover despite storage failure (%s)`,
    async phase => {
      const listeners = trackActivations()
      const update = trackVisitUpdates()

      await savePendingCheckpoint(timeline)
      const doc = mountHiddenCirclePage(url)

      releaseDocument.mockRejectedValueOnce(new Error('busy'))
      const handle = createCircleManager()

      await handle(progressRequest, sender)
      expect(await repository.readPendingCircleTabs('1')).toHaveLength(1)
      releaseDocument.mockClear()

      if (phase === 'session' || phase.startsWith('both')) {
        session.set.mockRejectedValue(new Error('session'))
      }

      if (phase === 'local' || phase.startsWith('both')) {
        local.set.mockRejectedValue(new Error('local'))
      }

      if (phase === 'both stalled') {
        session.set.mockReturnValue(new Promise(() => {}))
        local.set.mockReturnValue(new Promise(() => {}))
      }

      if (phase === 'both update') {
        update({ title: 'active' }, { id: 5, active: true, url })
      } else if (phase !== 'both no takeover') {
        for (const fn of listeners) {
          fn({ tabId: 5 })
        }
      }

      if (phase === 'both visible') {
        doc.hidden = false
        doc.dispatchEvent(new Event('visibilitychange'))
        doc.hidden = true
      }

      await vi.advanceTimersByTimeAsync(5000)

      if (phase === 'both query') {
        await handle({ ...query, type: 'circle-query' }, sender)
      }

      if (phase === 'both same worker') {
        await clearAndWaitForCleanup(handle)
      } else {
        vi.resetModules()
        const fresh = await import('~/entrypoints/background/interactionCircle')

        await fresh.createCircleManager()(progressRequest, sender)
      }

      expect(releaseDocument).not.toHaveBeenCalled()

      expect(verificationAttempts()).toEqual(
        phase === 'both no takeover' ? [5, 5] : [5],
      )
    },
  )
}

test.each([
  'normal',
  'snapshot',
  'reopen',
  'reopen shared',
  'reopen tab',
  'delayed',
])(
  'cancels an existing subscriber without waiting for a new database connection (%s)',
  async phase => {
    if (phase !== 'normal') {
      vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
        new Error('snapshot'),
      )
    }

    const entered = Promise.withResolvers<void>()
    const gate = Promise.withResolvers<void>()
    const read = repository.readCircle

    vi.spyOn(repository, 'readCircle').mockImplementation(async (...args) => {
      const result = await read(...args)

      entered.resolve()
      await gate.promise

      return result
    })
    const handle = createCircleManager()
    const request = {
      ...query,
      type: 'circle-query',
      requestId: crypto.randomUUID(),
    }
    const owner = { ...sender, tab: { id: 19 } }
    const result = handle(request, owner)
    const other = phase.includes('shared')
      ? handle(
          { ...request, requestId: crypto.randomUUID() },
          { ...sender, tab: { id: 20 } },
        )
      : undefined

    await entered.promise

    if (phase.startsWith('reopen')) {
      vi.spyOn(database, 'getCircleDatabase')
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockRejectedValueOnce(new Error('unavailable'))
    }

    const hold =
      Promise.withResolvers<Awaited<ReturnType<typeof getCircleDatabase>>>()
    const db = await database.openCircleDatabase()

    if (phase === 'delayed') {
      vi.spyOn(database, 'getCircleDatabase').mockReturnValueOnce(hold.promise)
    }

    const stop = phase.includes('tab')
      ? handle.releaseTab(19)
      : handle(
          { type: 'circle-cancel-query', requestId: request.requestId },
          owner,
        )

    if (phase === 'delayed') {
      gate.resolve()
      await vi.advanceTimersByTimeAsync(100)
      hold.resolve(db)
    }

    const cancelled = await stop

    gate.resolve()
    const first = await result

    expect((await other)?.ok).toBe(phase.includes('shared') ? true : undefined)
    db.close()
    expect([cancelled, first.ok]).toEqual([
      phase.includes('tab') ? undefined : { ok: true },
      false,
    ])
  },
)
test.each([
  'before',
  'after',
  'before timeout',
  'before reject',
  'activation',
  'clear',
])(
  'retires a removed tab even when the browser operation settles out of order (%s)',
  async phase => {
    const listeners = trackActivations()

    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const gate = Promise.withResolvers<void>()

    releaseDocument.mockReturnValueOnce(gate.promise)
    const handle = createCircleManager()
    const startup = handle(progressRequest, sender)

    await advanceUntil(() => releaseDocument.mock.calls.length === 1, 0)

    if (phase.startsWith('before')) {
      handle.releaseTab(5)
    }

    if (phase === 'before') {
      gate.resolve()
    } else if (phase === 'before timeout') {
      await vi.advanceTimersByTimeAsync(1200)
    } else {
      gate.reject(new Error('gone'))
    }

    await startup

    if (phase === 'after') {
      await handle.releaseTab(5)
    }

    if (phase === 'activation') {
      for (const fn of listeners) {
        fn({ tabId: 5 })
      }
    }

    if (phase === 'clear') {
      await clearAndWaitForCleanup(handle)
    }

    gate.resolve()
    await vi.advanceTimersByTimeAsync(50)
    expect(listeners.size).toBe(0)
  },
)
test.each([
  ['fresh', 0],
  ['warm', 0],
  ['fresh', 125],
  ['warm', 125],
  ['fresh', 80],
  ['fresh local', 125],
  ['warm recovery', 0],
  ['fresh recovery', 0],
  ['fresh 2', 125],
  ['fresh', 550],
  ['fresh local', 550],
  ['warm', 550],
  ['fresh 2', 550],
  ['fresh', 450],
  ['fresh', 1200],
  ['fresh recovery', 550],
] as const)(
  'resumes deferred status and tab cleanup despite slow cursor reads (%s, %i ms)',
  async (phase, delayMs) => {
    const db = await getCircleDatabase()
    const stalled = phase.endsWith('2') ? 2 : 6
    const owner = String(stalled + 1)
    const destination = `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`

    mountHiddenCirclePage(destination)
    tabs.get.mockResolvedValue({ active: false, url: destination })

    for (let i = 1; i <= stalled + 1; i++) {
      await repository.saveCircle({
        ...query,
        ownerId: String(i),
        ownerHandle: 'owner',
        runId: crypto.randomUUID(),
        source: 'replies',
        status: 'running',
        updatedAtMs: Date.now(),
        pages: 0,
        posts: 0,
        excluded: 0,
        ...(String(i) === owner
          ? { url: destination, tabId: 88, cleanupPending: true }
          : { url: 'https://x.com/' }),
      })
    }

    session.set.mockRejectedValue(new Error('session'))

    if (!phase.endsWith('local')) {
      local.set.mockRejectedValue(new Error('local'))
    }

    let attempt = 0
    const native = IDBObjectStore.prototype.get

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const ret = native.apply(this, args)

      if (this.name === 'maintenance' && this.transaction.mode === 'readonly') {
        vi.advanceTimersByTime(delayMs)
      }

      if (
        this.name === 'runs'
        && this.transaction.mode === 'readwrite'
        && Array.isArray(args[0])
        && Number(args[0][0]) <= stalled
        && (attempt === 0 || !phase.includes('recovery'))
      ) {
        vi.advanceTimersByTime(args[0][0] === '1' ? 5010 : 210)
      }

      return ret
    })
    const states = []
    let handle

    for (; attempt < 5; attempt++) {
      if (!handle || phase.startsWith('fresh')) {
        vi.resetModules()
        const fresh = await import('~/entrypoints/background/interactionCircle')

        handle = fresh.createCircleManager()
      }

      await handle(progressRequest, sender)
      states.push(
        (await db.getAll('runs')).find(x => x.ownerId === owner)?.status,
      )
      await vi.advanceTimersByTimeAsync(10000)
    }

    for (let i = 1; i <= stalled + 1; i++) {
      await clearCircleAccount(String(i))
    }

    expect(states.at(-1)).toBe('interrupted')
    expect(verificationAttempts()).toEqual([88])
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each([
  'normal',
  'loading and address',
  'loading and status',
  'loading and snapshot',
  'activation',
  'reload',
  'double loading',
  'address only',
  'foreign',
  'in flight',
  'in flight control',
  'in flight complete',
  'in flight activation',
  'in flight double loading',
  'in flight foreign',
  'in flight reload',
])(
  'combines only complementary initial events during document identification (%s)',
  async phase => {
    const activated = trackActivations()
    const update = trackVisitUpdates()
    const delivered = Promise.withResolvers<unknown>()
    const gate = Promise.withResolvers<void>()

    tabs.create.mockImplementation(async opts => {
      url = opts.url
      mountHiddenCirclePage(url, false)

      if (phase.includes('in flight')) {
        update({ status: 'complete' }, { active: false, status: 'complete' })
      }

      const original = tabs.document.getMockImplementation()!

      if (phase.includes('in flight')) {
        tabs.document.mockImplementationOnce(async (...args) => {
          const result = await original(...args)

          delivered.resolve(result)
          await gate.promise

          return result
        })
      }

      return {
        id: 5,
        active: false,
        status: 'loading',
        url: 'about:blank',
      }
    })
    const { stop } = await launchCancellableScan()

    await advanceUntil(() => tabs.create.mock.calls.length === 1, 0)

    if (phase.includes('in flight')) {
      await delivered.promise
    } else {
      update({ status: 'complete' }, { active: false, status: 'complete' })
    }

    if (phase === 'address only') {
      update({ url }, { active: false, url })
    } else if (phase === 'loading and snapshot') {
      update({ status: 'loading' }, { active: false, url })
    } else if (phase === 'normal' || phase === 'in flight control') {
      update({ status: 'loading', url }, { active: false, url })
    } else {
      update({ status: 'loading' }, { active: false })

      if (phase.startsWith('in flight')) {
        gate.resolve()
        await vi.advanceTimersByTimeAsync(0)
      }

      if (phase.endsWith('activation')) {
        for (const fn of activated) {
          fn({ tabId: 5 })
        }
      }

      if (phase.endsWith('double loading')) {
        update({ status: 'loading' }, { active: false })
      }

      if (phase.endsWith('foreign')) {
        update({ url: 'https://x.com/home' }, { active: false })
      }

      if (!['loading and status', 'in flight complete'].includes(phase)) {
        update({ url }, { active: false, url })
      }
    }

    gate.resolve()
    await vi.advanceTimersByTimeAsync(0)
    update({ status: 'complete' }, { active: false, url, status: 'complete' })

    if (phase.endsWith('reload')) {
      update({ status: 'loading' }, { active: false, url })
    }

    await stop()
    expect(releaseDocument).toHaveBeenCalledTimes(
      ['activation', 'reload', 'foreign', 'double loading'].some(kind =>
        phase.endsWith(kind),
      )
        ? 0
        : 1,
    )
  },
)

test.each([
  'explicit',
  'removed',
  'other page',
  'older request',
  'invalid sender',
])(
  'binds cancellation to the validated subscriber while startup is blocked (%s)',
  async phase => {
    const hold = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    const original = repository.recoverCircleRuns

    vi.spyOn(repository, 'recoverCircleRuns').mockImplementationOnce(
      async (...args) => {
        entered.resolve()
        await hold.promise

        return original(...args)
      },
    )
    const read = vi.spyOn(repository, 'readCircle')
    const handle = createCircleManager()
    const owner = { ...sender, tab: { id: 19 } }
    const requestId = crypto.randomUUID()
    const request = { ...query, type: 'circle-query', requestId }
    let settled = false
    const first = handle(request, owner).finally(() => (settled = true))

    await entered.promise

    if (phase === 'removed') {
      handle.releaseTab(19)
    } else {
      await handle(
        {
          type: 'circle-cancel-query',
          requestId:
            phase === 'older request' ? crypto.randomUUID() : requestId,
        },
        {
          ...owner,
          id: phase === 'invalid sender' ? 'external' : sender.id,
          tab: { id: phase === 'other page' ? 20 : 19 },
        },
      )
    }

    await vi.advanceTimersByTimeAsync(0)
    const cancelled = phase === 'explicit' || phase === 'removed'

    expect(settled).toBe(cancelled)
    expect(read).not.toHaveBeenCalled()
    hold.resolve()
    expect((await first).ok).toBe(!cancelled)
    expect(
      await handle({ ...request, requestId: crypto.randomUUID() }, owner),
    ).toMatchObject({ ok: true })
    expect(read).toHaveBeenCalledOnce()
  },
)

test.each(['quiet', 'command burst', 'takeover', 'removed'])(
  'retries deferred writes once without reopening a surrendered visit (%s)',
  async phase => {
    const listeners = trackActivations()

    url = await saveRunningTimeline(7)
    mountHiddenCirclePage(url)
    const original = IDBObjectStore.prototype.get
    let abort = true

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const result = original.apply(this, args)

      if (
        abort
        && this.name === 'runs'
        && this.transaction.mode === 'readwrite'
      ) {
        abort = false
        this.transaction.abort()
      }

      return result
    })
    const recover = vi.spyOn(repository, 'recoverCircleRuns')
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    const db = await getCircleDatabase()

    expect((await db.getAll('runs'))[0]?.status).toBe('running')

    if (phase === 'takeover') {
      session.set.mockRejectedValue(new Error('storage'))
      local.set.mockRejectedValue(new Error('storage'))

      for (const notify of listeners) {
        notify({ tabId: 7 })
      }
    }

    if (phase === 'removed') {
      handle.releaseTab(7)
      tabs.get.mockRejectedValue(new Error('closed'))
      tabs.query.mockRejectedValue(new Error('unavailable'))
    }

    if (phase === 'command burst') {
      await vi.advanceTimersByTimeAsync(5100)
      await Promise.all(
        Array.from({ length: 5 }, () => handle(progressRequest, sender)),
      )
    } else {
      await vi.advanceTimersByTimeAsync(60000)
      await advanceUntil(() => recover.mock.calls.length === 2, 0)
      await handle(progressRequest, sender)
    }

    expect((await db.getAll('runs'))[0]?.status).toBe('interrupted')
    expect(releaseDocument).toHaveBeenCalledTimes(
      ['removed', 'takeover'].includes(phase) ? 0 : 1,
    )
    expect(listeners.size).toBe(0)
    await vi.advanceTimersByTimeAsync(61000)
    expect(recover).toHaveBeenCalledTimes(2)
  },
)

test.each(['session', 'local'])(
  'uses the %s status cursor if the maintenance store cannot be read',
  async area => {
    await saveRunningTimeline(7)
    const db = await getCircleDatabase()
    const [row] = await db.getAll('runs')

    await repository.saveCircle({
      ...row!,
      ownerId: '2',
      tabId: 8,
      runId: crypto.randomUUID(),
    })
    await (area === 'session' ? session : local).set({
      circleStatusOffset: { key: '1', revision: 1 },
    })
    const native = IDBObjectStore.prototype.get
    const order: string[] = []

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (this.name === 'maintenance') {
        throw new Error('unavailable')
      }

      if (
        this.name === 'runs'
        && this.transaction.mode === 'readwrite'
        && Array.isArray(args[0])
      ) {
        order.push(String(args[0][0]))
      }

      return native.apply(this, args)
    })
    tabs.get.mockResolvedValue({ active: true })
    vi.resetModules()
    const fresh = await import('~/entrypoints/background/interactionCircle')

    await fresh.createCircleManager()(progressRequest, sender)
    const states = (await db.getAll('runs')).map(run => run.status)

    await clearCircleAccount('2')
    expect(order[0]).toBe('2')
    expect(states).toEqual(['interrupted', 'interrupted'])
  },
)

for (const timeline of [true, false]) {
  test.each([
    'normal',
    'active both',
    'foreign both',
    'pending both',
    'fallback both',
    'active local',
    'active session',
    'active same',
    'active visible',
    'active event',
    'active stalled',
    'active aborted release',
    'active reused id',
  ])(
    `preserves late takeover evidence for a ${timeline ? 'timeline' : 'portrait'} across storage failures (%s)`,
    async phase => {
      const listeners = trackActivations()

      await savePendingCheckpoint(timeline)
      const doc = mountHiddenCirclePage(url)
      const late = Promise.withResolvers<unknown>()

      if (phase === 'fallback both') {
        tabs.get.mockRejectedValueOnce(new Error('temp'))
        tabs.query.mockReturnValueOnce(late.promise)
      } else {
        tabs.get.mockReturnValueOnce(late.promise)
      }

      const handle = createCircleManager()
      const ready = handle(progressRequest, sender)

      await advanceUntil(() => tabs.get.mock.calls.length > 0, 0)
      await vi.advanceTimersByTimeAsync(1050)
      await ready
      expect(await repository.readPendingCircleTabs('1')).toHaveLength(1)

      if (phase !== 'active local') {
        session.set.mockRejectedValue(new Error('session'))
      }

      if (phase !== 'active session') {
        local.set.mockRejectedValue(new Error('local'))
      }

      if (phase === 'active stalled') {
        session.set.mockReturnValue(new Promise(() => {}))
        local.set.mockReturnValue(new Promise(() => {}))
      }

      if (phase === 'active event') {
        for (const notify of listeners) {
          notify({ tabId: 5 })
        }
      }

      if (phase === 'active visible') {
        doc.hidden = false
        doc.dispatchEvent(new Event('visibilitychange'))
        doc.hidden = true
      }

      const replacement = `https://x.com/other#xtk-circle-profile/${crypto.randomUUID()}`

      if (phase === 'active reused id') {
        await saveAvatarTab('1', { tabId: 5, url: replacement })
      }

      let aborted = false

      if (phase === 'active aborted release') {
        const put = IDBObjectStore.prototype.put

        vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
          this: IDBObjectStore,
          ...args
        ) {
          const request = put.apply(this, args)

          if (!aborted && this.name === 'releasedTabs') {
            aborted = true
            this.transaction.abort()
          }

          return request
        })
      }

      const tab = {
        id: 5,
        url: phase === 'foreign both' ? 'https://x.com/home' : url,
        pendingUrl: phase === 'pending both' ? 'https://x.com/home' : undefined,
        active: phase.startsWith('active') || phase.startsWith('fallback'),
      }

      late.resolve(phase === 'fallback both' ? [tab] : tab)
      await vi.advanceTimersByTimeAsync(2000)
      expect(listeners.size).toBe(phase === 'normal' ? 1 : 0)

      if (phase === 'active aborted release') {
        await advanceUntil(() => aborted, 0)
        await advanceUntil(
          () =>
            local.remove.mock.calls.some(([key]) =>
              key.startsWith('circleReleased:'),
            ),
          0,
        )
      }

      const expected =
        phase === 'active reused id'
          ? replacement
          : phase === 'normal'
            ? url
            : undefined

      expect(await repository.readPendingCircleTabs('1')).toEqual(
        expected ? [{ tabId: 5, url: expected }] : [],
      )

      if (phase === 'active reused id') {
        url = replacement
        mountHiddenCirclePage(url)
      }

      if (phase === 'active same') {
        await clearAndWaitForCleanup(handle)
      } else {
        vi.resetModules()
        const fresh = await import('~/entrypoints/background/interactionCircle')

        await fresh.createCircleManager()(progressRequest, sender)
      }

      expect(releaseDocument).not.toHaveBeenCalled()

      expect(verificationAttempts()).toEqual(
        phase === 'normal' || phase === 'active reused id' ? [5] : [],
      )
    },
  )
}

test.each([
  'none',
  'only status',
  'only tab',
  'both',
  'both slow',
  'throw',
  'both fast',
])(
  'skips unused recovery positions when cleaning a single portrait (%s)',
  async phase => {
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const native = IDBObjectStore.prototype.get
    let reads = 0

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (this.name === 'maintenance' && this.transaction.mode === 'readonly') {
        reads++

        if (phase === 'throw') {
          throw new Error('bad')
        }

        if (
          phase.startsWith('both')
          || (phase === 'only status' && args[0] === 'circleStatusOffset')
          || (phase === 'only tab' && args[0] === 'circleCleanupNextTab')
        ) {
          vi.advanceTimersByTime(
            phase === 'both fast' ? 120 : phase === 'both slow' ? 2600 : 5100,
          )
        }
      }

      return native.apply(this, args)
    })
    const handle = createCircleManager()

    for (let n = 0; n < 3; n++) {
      await handle(progressRequest, sender)
    }

    expect(reads).toBe(0)
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
  },
)

test.each([
  'during snapshot',
  'during abort',
  'during snapshot query ok',
  'after abort',
  'after abort quiet',
  'no removal',
])(
  'retains removal evidence across an aborted status transaction (%s)',
  async phase => {
    const listeners = trackActivations()

    url = await saveRunningTimeline(7)
    mountHiddenCirclePage(url)
    let handle: ReturnType<typeof createCircleManager>
    const native = IDBObjectStore.prototype.get
    let failed = false

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const request = native.apply(this, args)

      if (
        !failed
        && this.name === 'runs'
        && this.transaction.mode === 'readwrite'
      ) {
        failed = true

        if (phase === 'during abort') {
          handle.releaseTab(7)
        }

        this.transaction.abort()
      }

      return request
    })
    handle = createCircleManager()

    if (phase.startsWith('during snapshot')) {
      handle.releaseTab(7)
    }

    await handle(progressRequest, sender)

    if (phase.startsWith('after abort')) {
      handle.releaseTab(7)
    }

    if (phase !== 'no removal') {
      tabs.get.mockRejectedValue(new Error('closed'))

      if (phase.endsWith('query ok')) {
        tabs.query.mockResolvedValue([])
      } else {
        tabs.query.mockRejectedValue(new Error('busy'))
      }
    }

    await vi.advanceTimersByTimeAsync(phase.endsWith('quiet') ? 60000 : 10000)
    await handle(progressRequest, sender)
    const pending = await repository.readPendingCircleTabs('1')

    expect([
      listeners.size,
      pending.length,
      releaseDocument.mock.calls.length,
    ]).toEqual([0, 0, phase === 'no removal' ? 1 : 0])
  },
)
test.each(['snapshot', 'open', 'snapshot command', 'open command', 'normal'])(
  'retries initial recovery while idle and stops observing unrelated tabs (%s)',
  async phase => {
    const listeners = trackActivations()

    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)

    if (phase.startsWith('snapshot')) {
      vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
        new Error('temp'),
      )
    }

    if (phase.startsWith('open')) {
      vi.spyOn(database, 'getCircleDatabase')
        .mockRejectedValueOnce(new Error('temp'))
        .mockRejectedValueOnce(new Error('temp'))
    }

    const handle = createCircleManager()

    await handle(progressRequest, sender)

    if (phase.endsWith('command')) {
      await handle(progressRequest, sender)
    }

    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(60000)
      await advanceUntil(() => listeners.size === 0, 0)
    }

    const writes = session.set.mock.calls.length

    for (const notify of listeners) {
      notify({ tabId: 123 })
    }

    expect([
      listeners.size,
      releaseDocument.mock.calls.length,
      session.set.mock.calls.length - writes,
    ]).toEqual([0, 1, 0])
  },
)
test.each(['cancel', 'removed', 'both', 'same page', 'wrong id', 'control'])(
  'isolates queued subscribers when cancellation and tab removal overlap (%s)',
  async phase => {
    const gate = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    const original = repository.recoverCircleRuns

    vi.spyOn(repository, 'recoverCircleRuns').mockImplementationOnce(
      async (...args) => {
        entered.resolve()
        await gate.promise

        return original(...args)
      },
    )
    const handle = createCircleManager()
    const owner = { ...sender, tab: { id: 19 } }
    const requestId = crypto.randomUUID()
    const request = { ...query, type: 'circle-query', requestId }
    const first = handle(request, owner)
    const second = handle(
      { ...request, requestId: crypto.randomUUID() },
      { ...sender, tab: { id: phase === 'same page' ? 19 : 20 } },
    )

    await entered.promise
    let settled = false

    first.then(() => {
      settled = true
    })

    if (phase !== 'removed' && phase !== 'control') {
      await handle(
        {
          type: 'circle-cancel-query',
          requestId: phase === 'wrong id' ? crypto.randomUUID() : requestId,
        },
        owner,
      )
    }

    if (phase === 'removed' || phase === 'both') {
      handle.releaseTab(19)
    }

    await vi.advanceTimersByTimeAsync(0)
    const early = settled

    gate.resolve()
    expect([(await first).ok, (await second).ok, early]).toEqual([
      phase === 'wrong id' || phase === 'control',
      true,
      phase !== 'wrong id' && phase !== 'control',
    ])
  },
)

test.each(['status', 'tabs', 'both'])(
  'finishes independent queues when required rotation hints time out (%s)',
  async phase => {
    await saveRunningTimeline(7)
    const db = await getCircleDatabase()
    const [row] = await db.getAll('runs')

    await repository.saveCircle({
      ...row!,
      ownerId: '2',
      tabId: 8,
      runId: crypto.randomUUID(),
    })

    for (const tabId of [9, 10]) {
      await saveAvatarTab('1', {
        tabId,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    const native = IDBObjectStore.prototype.get
    const reads: unknown[] = []

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const request = native.apply(this, args)

      if (this.name === 'maintenance' && this.transaction.mode === 'readonly') {
        reads.push(args[0])

        if (
          phase === 'both'
          || (phase === 'status') === (args[0] === 'circleStatusOffset')
        ) {
          vi.advanceTimersByTime(550)
        }
      }

      return request
    })
    tabs.get.mockResolvedValue({ active: true })
    await createCircleManager()(progressRequest, sender)
    const states = (await db.getAll('runs')).map(run => run.status)
    const pending = await repository.readPendingCircleTabs('1')

    await clearCircleAccount('2')
    expect(reads).toEqual(['circleStatusOffset', 'circleCleanupNextTab'])
    expect(states).toEqual(['interrupted', 'interrupted'])
    expect(pending).toEqual([])
    expect(tabs.get).toHaveBeenCalledTimes(4)
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test('shares an idle retry after consecutive open and snapshot failures with a command burst', async () => {
  const listeners = trackActivations()

  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  vi.spyOn(database, 'getCircleDatabase')
    .mockRejectedValueOnce(new Error('open'))
    .mockRejectedValueOnce(new Error('open'))
  const recover = vi
    .spyOn(repository, 'recoverCircleRuns')
    .mockRejectedValueOnce(new Error('snapshot'))
  const handle = createCircleManager()

  await handle(progressRequest, sender)
  await vi.advanceTimersByTimeAsync(60000)
  await advanceUntil(() => recover.mock.calls.length === 1, 0)
  expect(listeners.size).toBe(1)
  await vi.advanceTimersByTimeAsync(60000)
  await Promise.all(
    Array.from({ length: 5 }, () => handle(progressRequest, sender)),
  )
  expect(listeners.size).toBe(0)
  await vi.advanceTimersByTimeAsync(120000)
  expect(recover).toHaveBeenCalledTimes(2)
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
})
test.each([
  'fast',
  'slow',
  'slower',
  'slow session',
  'slow local',
  'slow retries',
  'slow read',
  'slow warm',
])(
  'rotates past stalled tabs across slow position reads and failed writes (%s)',
  async phase => {
    for (let id = 10; id <= 16; id++) {
      await saveAvatarTab('1', {
        tabId: id,
        url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
      })
    }

    tabs.get.mockImplementation(async id =>
      id === 10 ? { active: false } : new Promise(() => {}),
    )
    tabs.sendMessage.mockImplementation(async (_, m) => m.marker)

    if (!phase.endsWith('session') && !phase.endsWith('read')) {
      session.set.mockRejectedValue(new Error('quota'))
    }

    if (!phase.endsWith('local') && !phase.endsWith('read')) {
      local.set.mockRejectedValue(new Error('quota'))
    }

    if (phase.endsWith('read')) {
      for (const area of [local, session]) {
        area.get.mockImplementation(async key => {
          if (key === 'circleCleanupNextTab') {
            throw new Error('busy')
          }

          return {}
        })
      }
    }

    const native = IDBObjectStore.prototype.get

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const ret = native.apply(this, args)

      if (
        this.name === 'maintenance'
        && this.transaction.mode === 'readonly'
        && args[0] === 'circleCleanupNextTab'
      ) {
        vi.advanceTimersByTime(
          phase === 'fast' ? 450 : phase === 'slower' ? 1200 : 550,
        )
      }

      if (
        this.name === 'avatarTabs'
        && this.transaction.mode === 'readwrite'
        && !phase.endsWith('retries')
      ) {
        this.transaction.abort()
      }

      return ret
    })

    for (let i = 0; i < 5 && !releaseDocument.mock.calls.length; i++) {
      if (!phase.endsWith('warm')) {
        vi.resetModules()
      }

      const fresh = await import('~/entrypoints/background/interactionCircle')
      let finished = false
      const ready = fresh
        .createCircleManager()(progressRequest, sender)
        .finally(() => (finished = true))

      await advanceUntil(() => finished, 25)
      await ready
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
  },
)

for (const timeline of [true, false]) {
  test.each([
    'early empty',
    'late empty',
    'late others',
    'late active',
    'late rejected',
    'late inactive',
    'late empty removed',
  ])(
    `distinguishes late absence from a failed ${timeline ? 'timeline' : 'portrait'} lookup (%s)`,
    async phase => {
      const listeners = trackActivations()

      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      const deferred = Promise.withResolvers<unknown>()

      tabs.get.mockRejectedValueOnce(new Error('gone'))
      tabs.query.mockReturnValueOnce(deferred.promise)
      const handle = createCircleManager()
      const ready = handle(progressRequest, sender)

      await advanceUntil(() => tabs.query.mock.calls.length > 0, 0)

      if (phase.startsWith('late')) {
        await vi.advanceTimersByTimeAsync(1050)
        await ready
      }

      if (phase.endsWith('removed')) {
        handle.releaseTab(5)
      }

      if (phase.endsWith('rejected')) {
        deferred.reject(new Error('busy'))
      } else {
        deferred.resolve(
          phase.includes('empty')
            ? []
            : phase.endsWith('others')
              ? [{ id: 9 }]
              : [{ id: 5, active: phase === 'late active', url }],
        )
      }

      await ready
      await vi.advanceTimersByTimeAsync(0)
      const pending = await repository.readPendingCircleTabs('1')
      const remain = Number(['late inactive', 'late rejected'].includes(phase))

      expect([
        listeners.size,
        pending.length,
        releaseDocument.mock.calls.length,
      ]).toEqual([remain, remain, 0])
    },
  )
  test.each([
    'clear',
    'removed',
    'clear inactive',
    'clear fallback',
    'clear foreign',
    'clear activation',
    'clear refresh',
  ])(
    `ignores late ${timeline ? 'timeline' : 'portrait'} replies after an account clear (%s)`,
    async phase => {
      const listeners = trackActivations()

      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      const late = Promise.withResolvers<unknown>()

      if (phase === 'clear fallback') {
        tabs.get.mockRejectedValueOnce(new Error('busy'))
        tabs.query.mockReturnValueOnce(late.promise)
      } else {
        tabs.get.mockReturnValueOnce(late.promise)
      }

      const handle = createCircleManager()
      const ready = handle(progressRequest, sender)

      await advanceUntil(() => tabs.get.mock.calls.length > 0, 0)
      await vi.advanceTimersByTimeAsync(1050)
      await ready

      if (phase === 'removed') {
        handle.releaseTab(5)
      }

      if (phase === 'clear activation') {
        for (const fn of listeners) {
          fn({ tabId: 5 })
        }
      }

      await clearAndWaitForCleanup(handle)
      expect(await repository.readPendingCircleTabs('1')).toEqual([])
      const current = {
        id: 5,
        active: !['clear inactive', 'clear foreign'].includes(phase),
        url: phase === 'clear foreign' ? 'https://x.com/home' : url,
      }

      late.resolve(phase === 'clear fallback' ? [current] : current)
      await vi.advanceTimersByTimeAsync(0)
      const db = await getCircleDatabase()

      await db.getAll('releasedTabs')

      if (phase.endsWith('refresh')) {
        await createCircleManager()(progressRequest, sender)
      }

      await vi.advanceTimersByTimeAsync(0)
      const key = `circleReleased:${hash('sha256', JSON.stringify([5, url]))}`

      expect([
        (await session.get(key))[key],
        (await local.get(key))[key],
      ]).toEqual([undefined, undefined])
    },
  )
}

for (const timeline of [true, false]) {
  test.each([
    'no abort',
    'one abort',
    'two abort',
    'two abort local',
    'two abort session',
    'two abort clear',
    'two abort event',
    'two abort event later',
    'two abort no command',
  ])(
    `persists the revoked ${timeline ? 'timeline' : 'portrait'} after repeated storage failures (%s)`,
    async phase => {
      const listeners = trackActivations()

      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      const late = Promise.withResolvers<unknown>()

      tabs.get.mockReturnValueOnce(late.promise)
      const handle = createCircleManager()
      const ready = handle(progressRequest, sender)

      await advanceUntil(() => tabs.get.mock.calls.length > 0, 0)
      await vi.advanceTimersByTimeAsync(1050)
      await ready
      const setLocal = local.set.getMockImplementation()!
      const setSession = session.set.getMockImplementation()!

      if (!phase.endsWith('local')) {
        local.set.mockRejectedValue(new Error('busy'))
      }

      if (!phase.endsWith('session')) {
        session.set.mockRejectedValue(new Error('busy'))
      }

      const put = IDBObjectStore.prototype.put
      let attempts = 0
      const aborts = phase.startsWith('two')
        ? 2
        : phase.startsWith('one')
          ? 1
          : 0
      const spy = vi
        .spyOn(IDBObjectStore.prototype, 'put')
        .mockImplementation(function (this: IDBObjectStore, ...args) {
          const req = put.apply(this, args)

          if (this.name === 'releasedTabs' && ++attempts <= aborts) {
            this.transaction.abort()
          }

          return req
        })

      if (phase.endsWith('event')) {
        for (const fn of listeners) {
          fn({ tabId: 5 })
        }
      }

      late.resolve({ id: 5, active: !phase.endsWith('event'), url })

      await advanceUntil(() => attempts >= Math.max(1, aborts), 0)
      const db = await getCircleDatabase()

      await db.getAll('releasedTabs')
      spy.mockRestore()
      session.set.mockImplementation(setSession)
      local.set.mockImplementation(setLocal)

      if (phase.endsWith('later')) {
        for (const fn of listeners) {
          fn({ tabId: 5 })
        }
      }

      for (let i = 0; i < 3; i++) {
        await vi.advanceTimersByTimeAsync(60000)

        if (!phase.endsWith('no command')) {
          await handle(progressRequest, sender)
        }

        await db.getAll('releasedTabs')
      }

      if (phase.endsWith('clear')) {
        await clearAndWaitForCleanup(handle)
      }

      vi.resetModules()
      const fresh = await import('~/entrypoints/background/interactionCircle')

      await fresh.createCircleManager()(progressRequest, sender)
      expect(releaseDocument).not.toHaveBeenCalled()
    },
  )
}

test.each(['idle', 'clear', 'new marker', 'delayed storage'])(
  'keeps release retries scoped to the original visit during a prolonged outage (%s)',
  async phase => {
    const listeners = trackActivations()

    await savePendingCheckpoint(false)
    const originalUrl = url

    mountHiddenCirclePage(url)
    tabs.get.mockRejectedValueOnce(new Error('busy'))
    tabs.query.mockRejectedValueOnce(new Error('busy'))
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    const localWrite = local.set.getMockImplementation()!
    const delayed = Promise.withResolvers<void>()

    local.set.mockRejectedValue(new Error('quota'))
    session.set.mockRejectedValue(new Error('quota'))

    if (phase === 'delayed storage') {
      local.set.mockImplementationOnce(async patch => {
        await delayed.promise

        return localWrite(patch)
      })
    }

    const put = IDBObjectStore.prototype.put
    let failed = true
    let attempts = 0

    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const request = put.apply(this, args)

      if (this.name === 'releasedTabs') {
        attempts++

        if (failed) {
          this.transaction.abort()
        }
      }

      return request
    })

    for (const notify of listeners) {
      notify({ tabId: 5 })
    }

    const db = await getCircleDatabase()

    for (const delay of [0, 5000, 10000]) {
      const previous = attempts

      await vi.advanceTimersByTimeAsync(delay)
      await advanceUntil(() => attempts >= previous + 2, 0)
      await db.getAll('releasedTabs')
    }

    expect(attempts).toBe(6)

    if (phase === 'clear' || phase === 'delayed storage') {
      await clearAndWaitForCleanup(handle)
    }

    if (phase === 'new marker') {
      await savePendingCheckpoint(false)
      mountHiddenCirclePage(url)
    }

    failed = false
    delayed.resolve()
    await vi.advanceTimersByTimeAsync(20000)
    await db.getAll('releasedTabs')
    const completed = attempts

    await vi.advanceTimersByTimeAsync(120000)
    expect(attempts).toBe(completed)
    const key = `circleReleased:${hash('sha256', JSON.stringify([5, originalUrl]))}`

    expect((await local.get(key))[key]).toBeUndefined()
    expect(await repository.readPendingCircleTabs('1')).toEqual(
      phase === 'new marker' ? [{ tabId: 5, url }] : [],
    )
    vi.resetModules()
    const fresh = await import('~/entrypoints/background/interactionCircle')

    await fresh.createCircleManager()(progressRequest, sender)
    expect(releaseDocument).not.toHaveBeenCalled()

    expect(verificationAttempts()).toEqual(phase === 'new marker' ? [5] : [])
  },
)

test.each(['unreadable', 'timeout', 'reset'])(
  'preserves a hidden tab position when all readable copies are missing (%s)',
  async phase => {
    const db = await getCircleDatabase()
    const storageKey = 'circleCleanupNextTab'
    let previous: string | null = null

    for (let tabId = 10; tabId <= 16; tabId++) {
      const address = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      await saveAvatarTab('1', { tabId, url: address })

      if (tabId === 11 && phase !== 'reset') {
        previous = `11:${hash('sha256', JSON.stringify(['avatarTabs', '1', 11, address]))}`
      }
    }

    await db.put('maintenance', { key: previous, revision: 10 }, storageKey)
    const native = IDBObjectStore.prototype.get

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (this.name === 'maintenance' && this.transaction.mode === 'readonly') {
        if (phase === 'unreadable') {
          throw new Error('read failed')
        }

        const result = native.apply(this, args)

        vi.advanceTimersByTime(2100)

        return result
      }

      return native.apply(this, args)
    })
    vi.spyOn(Math, 'random').mockReturnValue(0)
    tabs.get.mockReturnValue(new Promise(() => {}))
    vi.resetModules()
    const fresh = await import('~/entrypoints/background/interactionCircle')
    const repo = await import('~/features/interaction-circle/utils/repository')

    vi.spyOn(repo, 'deferCircleTabCleanup').mockRejectedValue(
      new Error('quota'),
    )
    let done = false
    const ready = fresh
      .createCircleManager()(progressRequest, sender)
      .finally(() => (done = true))

    await advanceUntil(() => done, 25)
    await ready
    const stored = await db.getAll('maintenance')

    expect(stored).toEqual([{ key: previous, revision: 10 }])

    for (const area of [local, session]) {
      expect((await area.get(storageKey))[storageKey].key).toBe(previous)
    }

    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

for (const timeline of [false, true]) {
  test.each([
    'active',
    'foreign',
    'pending',
    'fallback',
    'active unavailable',
    'inactive',
    'active immediate',
    'preclear',
    'missing',
  ])(
    `checks late ownership evidence before closing a cleared ${timeline ? 'timeline' : 'portrait'} (%s)`,
    async phase => {
      const handle = createCircleManager()

      await handle(progressRequest, sender)
      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)

      if (phase !== 'preclear') {
        vi.spyOn(repository, 'readPendingCircleTabs').mockRejectedValueOnce(
          new Error('busy'),
        )
      }

      const late = Promise.withResolvers<unknown>()

      if (['fallback', 'missing'].includes(phase)) {
        tabs.get.mockRejectedValueOnce(new Error('busy'))
        tabs.query.mockReturnValueOnce(late.promise)
      } else {
        tabs.get.mockReturnValueOnce(late.promise)
      }

      if (phase.endsWith('unavailable')) {
        session.set.mockRejectedValue(new Error('busy'))
        local.set.mockRejectedValue(new Error('busy'))
      }

      const entered = Promise.withResolvers<void>()
      const gate = Promise.withResolvers<void>()
      const getDocument = tabs.document.getMockImplementation()!

      tabs.document.mockImplementationOnce(async (...args) => {
        const reply = await getDocument(...args)

        entered.resolve()
        await gate.promise

        return reply
      })
      let done = false
      const clearing = handle(clearRequest, sender).finally(() => (done = true))

      await advanceUntil(() => tabs.document.mock.calls.length > 0, 25)
      await entered.promise
      const tab = {
        id: 5,
        url: phase === 'foreign' ? 'https://x.com/home' : url,
        active:
          phase.startsWith('active')
          || phase === 'fallback'
          || phase === 'preclear',
        pendingUrl: phase === 'pending' ? 'https://x.com/home' : undefined,
      }

      late.resolve(
        phase === 'fallback' ? [tab] : phase === 'missing' ? [] : tab,
      )

      if (!phase.endsWith('immediate')) {
        await vi.advanceTimersByTimeAsync(0)
        await (await getCircleDatabase()).getAll('releasedTabs')
        await vi.advanceTimersByTimeAsync(0)
      }

      gate.resolve()
      await advanceUntil(() => done, 25)
      expect(await clearing).toMatchObject({ ok: true })
      expect(releaseDocument.mock.calls).toEqual(
        phase === 'inactive' ? [[5]] : [],
      )
    },
  )
}

test.each([
  'slow old reset',
  'slow old key',
  'slow newer key',
  'slow healthy local',
  'fast old reset',
  'fast old key',
  'slow recovered',
  'slow warm',
  'slow no copy',
  'frozen replicas',
])(
  'reaches a healthy tab despite stale cleanup positions and stalled lookups (%s)',
  async phase => {
    const db = await getCircleDatabase()
    const key = 'circleCleanupNextTab'
    const keys = new Map<number, string>()

    for (let id = 10; id <= 16; id++) {
      const url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      await saveAvatarTab('1', { tabId: id, url })
      keys.set(
        id,
        `${id}:${hash('sha256', JSON.stringify(['avatarTabs', '1', id, url]))}`,
      )
    }

    await db.put('maintenance', { key: keys.get(10)!, revision: 100 }, key)

    if (!phase.endsWith('no copy')) {
      await session.set({
        [key]: {
          key: phase.endsWith('reset') ? null : keys.get(16),
          revision: phase.includes('newer') ? 150 : 50,
        },
      })
    }

    session.set.mockRejectedValue(new Error('quota'))

    if (!phase.endsWith('local')) {
      local.set.mockRejectedValue(new Error('quota'))
    }

    const native = IDBObjectStore.prototype.get
    let attempt = 0

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (phase === 'frozen replicas' && this.name === 'maintenance') {
        throw new Error('unavailable')
      }

      const req = native.apply(this, args)

      if (
        this.name === 'maintenance'
        && this.transaction.mode === 'readonly'
        && args[0] === key
      ) {
        vi.advanceTimersByTime(
          phase.startsWith('fast')
            || (phase.endsWith('recovered') && attempt >= 2)
            ? 1200
            : 2100,
        )
      }

      if (this.name === 'avatarTabs' && this.transaction.mode === 'readwrite') {
        this.transaction.abort()
      }

      return req
    })
    tabs.get.mockImplementation(async id =>
      id === 10 ? { active: false } : new Promise(() => {}),
    )
    tabs.sendMessage.mockImplementation(async (_, m) => m.marker)
    vi.spyOn(Math, 'random').mockReturnValue(0.91)

    for (; attempt < 5 && !releaseDocument.mock.calls.length; attempt++) {
      if (!attempt || !phase.endsWith('warm')) {
        vi.resetModules()
      }

      const fresh = await import('~/entrypoints/background/interactionCircle')
      let finished = false
      const ready = fresh
        .createCircleManager()(progressRequest, sender)
        .finally(() => (finished = true))

      await advanceUntil(() => finished, 25)
      await ready
      await db.getAll('maintenance')
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
  },
)

test.each([
  'healthy',
  'one abort',
  'persistent',
  'persistent other owner',
  'persistent separated',
  'rebatched',
  'rebatched recovery',
  'persistent local',
  'persistent retry',
  'recovery',
  'recovery local',
])(
  'persists independent tab releases through transaction failures and worker restart (%s)',
  async phase => {
    const listeners = trackActivations()

    await savePendingCheckpoint(false)
    const peer = `https://x.com/second#xtk-circle-profile/${crypto.randomUUID()}`
    const otherOwner = phase.includes('other') ? '2' : '1'

    await saveAvatarTab(otherOwner, { tabId: 6, url: peer })
    mountHiddenCirclePage(url)
    tabs.get.mockRejectedValue(new Error('busy'))
    tabs.query.mockRejectedValue(new Error('busy'))
    const handle = createCircleManager()

    await handle(progressRequest, sender)
    const put = IDBObjectStore.prototype.put
    let failed = 0
    let allow = phase === 'healthy'
    let transient = phase.startsWith('rebatched')
    const storage = local.set.getMockImplementation()!

    session.set.mockRejectedValue(new Error('session'))

    if (phase !== 'persistent local') {
      local.set.mockRejectedValue(new Error('local'))
    }

    const spy = vi
      .spyOn(IDBObjectStore.prototype, 'put')
      .mockImplementation(function (this: IDBObjectStore, ...args) {
        const req = put.apply(this, args)

        if (
          this.name === 'releasedTabs'
          && Array.isArray(args[1])
          && ((args[1][1] === 6 && !allow) || (args[1][1] === 5 && transient))
        ) {
          failed++

          if (phase === 'one abort') {
            allow = true
          }

          this.transaction.abort()
        }

        return req
      })
    const db = await getCircleDatabase()

    async function flush() {
      for (let i = 0; i < 20; i++) {
        await new Promise<void>(resolve => setImmediate(resolve))
      }

      await db.getAll('releasedTabs')
    }

    for (const fn of listeners) {
      fn({ tabId: 5 })
    }

    if (phase.endsWith('separated') || transient) {
      await flush()
    }

    transient = false

    for (const fn of listeners) {
      fn({ tabId: 6 })
    }

    await flush()

    for (const delay of [5000, 10000, 20000, 40000, 60000]) {
      if (delay >= 20000 && phase.endsWith('recovery')) {
        allow = true
      }

      if (delay >= 20000 && phase === 'recovery local') {
        local.set.mockImplementation(storage)
      }

      await vi.advanceTimersByTimeAsync(delay)
      await flush()

      if (phase === 'persistent retry') {
        await handle(progressRequest, sender)
      }
    }

    expect(await db.get('releasedTabs', ['1', 5, url])).toBe(true)
    expect(await db.get('releasedTabs', [otherOwner, 6, peer])).toBe(
      allow ? true : undefined,
    )
    spy.mockRestore()
    tabs.get.mockImplementation(async id => ({
      id,
      active: id === 6,
      url: id === 5 ? url : peer,
    }))
    vi.resetModules()
    const fresh = await import('~/entrypoints/background/interactionCircle')

    await fresh.createCircleManager()(progressRequest, sender)
    await clearCircleAccount('2')
    expect(failed > 0).toBe(phase !== 'healthy')
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

for (const timeline of [true, false]) {
  test.each([
    'hidden',
    'get fails',
    'disclosed',
    'session',
    'normal db',
    'idle',
    'command',
    'delayed session',
    'delayed removed',
    'removed address',
    'removed after',
  ])(
    `preserves a ${timeline ? 'timeline' : 'portrait'} takeover only for the active tab lifetime after snapshot failure (%s)`,
    async phase => {
      const listeners = trackActivations()
      const update = trackVisitUpdates()

      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      vi.spyOn(repository, 'recoverCircleRuns').mockRejectedValueOnce(
        new Error('transient'),
      )
      const handle = createCircleManager()

      await handle(progressRequest, sender)
      const save = session.set.getMockImplementation()!
      const gate = Promise.withResolvers<void>()

      if (phase.startsWith('delayed')) {
        session.set.mockImplementationOnce(async data => {
          await gate.promise

          return save(data)
        })
      } else if (!phase.startsWith('removed') && phase !== 'session') {
        session.set.mockRejectedValueOnce(new Error('busy'))
      }

      if (
        ![
          'normal db',
          'session',
          'removed address',
          'removed after',
          'delayed removed',
        ].includes(phase)
      ) {
        vi.spyOn(database, 'getCircleDatabase').mockRejectedValueOnce(
          new Error('offline'),
        )

        if (phase === 'get fails') {
          tabs.get.mockRejectedValueOnce(new Error('unavailable'))
        } else if (phase !== 'disclosed') {
          tabs.get.mockResolvedValueOnce({ id: 5, active: true })
        }
      }

      if (phase === 'removed address') {
        session.get.mockImplementationOnce(async () => {
          await gate.promise

          return {}
        })
        update({ title: 'changed' }, { id: 5, url, active: false })
        handle.releaseTab(5)
        gate.resolve()
      } else {
        for (const fn of listeners) {
          fn({ tabId: 5 })
        }
      }

      if (phase === 'delayed removed') {
        handle.releaseTab(5)
      }

      await vi.advanceTimersByTimeAsync(150)

      if (phase === 'removed after') {
        handle.releaseTab(5)
      }

      gate.resolve()
      await vi.advanceTimersByTimeAsync(0)
      tabs.get.mockResolvedValue({ id: 5, active: false, url })
      const db = await getCircleDatabase()

      await db.getAll('releasedTabs')

      for (const delay of [5000, 10000, 10000]) {
        await vi.advanceTimersByTimeAsync(delay)
        await db.getAll('releasedTabs')
      }

      if (phase.includes('removed')) {
        await expectNoSessionGuards(5)

        return
      }

      if (phase === 'command') {
        await handle(progressRequest, sender)
      }

      if (phase === 'idle') {
        await vi.advanceTimersByTimeAsync(35000)
        await advanceUntil(() => listeners.size === 0, 0)
      }

      vi.resetModules()
      const fresh = await import('~/entrypoints/background/interactionCircle')

      await fresh.createCircleManager()(progressRequest, sender)
      expect(releaseDocument.mock.calls).toEqual([])
    },
  )
}

test.each([
  'fresh old',
  'fresh reset',
  'fresh recovered',
  'fresh fast',
  'fresh local',
  'fresh frozen',
  'fresh thaw',
  'warm old',
])(
  'recovers another owner despite a stale status offset and slow transactions (%s)',
  async phase => {
    const db = await getCircleDatabase()
    const stalled = 6
    const owner = String(stalled + 1)
    const destination = `https://x.com/owner/with_replies#xtk-circle-replies/${crypto.randomUUID()}`

    mountHiddenCirclePage(destination)
    tabs.get.mockResolvedValue({ active: false, url: destination })

    for (let i = 1; i <= stalled + 1; i++) {
      await repository.saveCircle({
        ...query,
        ownerId: String(i),
        ownerHandle: 'owner',
        runId: crypto.randomUUID(),
        source: 'replies',
        status: 'running',
        updatedAtMs: Date.now(),
        pages: 0,
        posts: 0,
        excluded: 0,
        ...(String(i) === owner
          ? { url: destination, tabId: 88, cleanupPending: true }
          : { url: 'https://x.com/' }),
      })
    }

    const readable = phase === 'fresh frozen' || phase === 'fresh thaw'

    await db.put(
      'maintenance',
      { key: readable ? '0' : '6', revision: 100 },
      'circleStatusOffset',
    )
    await session.set({
      circleStatusOffset: {
        key: phase.endsWith('reset') ? null : '0',
        revision: 10,
      },
    })
    session.set.mockRejectedValue(new Error('session'))

    if (!phase.endsWith('local')) {
      local.set.mockRejectedValue(new Error('local'))
    }

    let attempt = 0

    if (readable) {
      vi.spyOn(Math, 'random').mockImplementation(() =>
        attempt < 2 ? 0 : 0.99,
      )
      const put = IDBObjectStore.prototype.put

      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args
      ) {
        if (
          this.name === 'maintenance'
          && (phase === 'fresh frozen' || attempt < 2)
        ) {
          throw new Error('quota')
        }

        return put.apply(this, args)
      })
    }

    const native = IDBObjectStore.prototype.get

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const ret = native.apply(this, args)

      if (
        !readable
        && this.name === 'maintenance'
        && this.transaction.mode === 'readonly'
      ) {
        vi.advanceTimersByTime(
          phase.includes('fast')
            || (phase.includes('recovered') && attempt >= 2)
            ? 1200
            : 2100,
        )
      }

      if (
        this.name === 'runs'
        && this.transaction.mode === 'readwrite'
        && Array.isArray(args[0])
        && Number(args[0][0]) <= stalled
      ) {
        vi.advanceTimersByTime(args[0][0] === '1' ? 5010 : 210)
      }

      return ret
    })
    const states = []
    let handle

    for (; attempt < (readable ? 12 : 5); attempt++) {
      if (!handle || phase.startsWith('fresh')) {
        vi.resetModules()
        const fresh = await import('~/entrypoints/background/interactionCircle')

        handle = fresh.createCircleManager()
      }

      await handle(progressRequest, sender)
      states.push(
        (await db.getAll('runs')).find(x => x.ownerId === owner)?.status,
      )
      await vi.advanceTimersByTimeAsync(10000)
    }

    for (let i = 1; i <= stalled + 1; i++) {
      await clearCircleAccount(String(i))
    }

    expect(states.at(-1)).toBe('interrupted')
    expect(verificationAttempts()).toEqual([88])
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each(['takeover', 'address', 'removal'])(
  'keeps the new session guard when a previous %s finishes after tab ID reuse',
  async phase => {
    const { saveCircleTakeover } =
      await import('~/features/interaction-circle/utils/tabRelease')
    const gate = Promise.withResolvers<void>()
    const save = session.set.getMockImplementation()!
    const remove = session.remove.getMockImplementation()!
    const next = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
    const entered = Promise.withResolvers<void>()

    if (phase === 'removal') {
      session.remove.mockImplementationOnce(async key => {
        entered.resolve()
        await gate.promise

        return remove(key)
      })
    } else {
      session.set.mockImplementationOnce(async patch => {
        entered.resolve()
        await gate.promise

        return save(patch)
      })
    }

    const previous = saveCircleTakeover(
      5,
      phase === 'removal' ? false : phase === 'address' ? `${next}old` : null,
    )

    await entered.promise
    await vi.advanceTimersByTimeAsync(150)

    if (phase !== 'removal') {
      await saveCircleTakeover(5, false)
    }

    await saveCircleTakeover(5, phase === 'removal' ? null : next)
    gate.resolve()
    await previous
    await vi.advanceTimersByTimeAsync(0)
    const values = await session.get(null)

    expect(values['circleTakeover:5']).toBe(
      phase === 'removal' ? true : undefined,
    )
    expect(values['circleObserved:5']).toBe(
      phase === 'removal'
        ? undefined
        : `circleReleased:${hash('sha256', JSON.stringify([5, next]))}`,
    )
  },
)

async function expectNoSessionGuards(tabId: number) {
  const values = await session.get(null)

  expect(values[`circleObserved:${tabId}`]).toBeUndefined()
  expect(values[`circleTakeover:${tabId}`]).toBeUndefined()
}

async function restartCircleWorker() {
  vi.clearAllTimers()
  vi.resetModules()
  const fresh = await import('~/entrypoints/background/interactionCircle')
  let done = false
  const ready = fresh
    .createCircleManager()(progressRequest, sender)
    .finally(() => (done = true))

  await advanceUntil(() => done, 25)
  await ready
  await (await getCircleDatabase()).getAll('maintenance')
}

for (const timeline of [true, false]) {
  test.each([
    'delayed removal',
    'repair fails',
    'no delay',
    'repair and snapshot fail',
  ])(
    `preserves a ${timeline ? 'timeline' : 'portrait'} takeover after ID reuse (%s)`,
    async phase => {
      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      const { saveCircleTakeover } =
        await import('~/features/interaction-circle/utils/tabRelease')
      const gate = Promise.withResolvers<void>()
      const remove = session.remove.getMockImplementation()!

      if (phase !== 'no delay') {
        session.remove.mockImplementationOnce(async k => {
          await gate.promise

          return remove(k)
        })
      }

      const old = saveCircleTakeover(5, false)

      await saveCircleTakeover(5, null)
      expect((await session.get(null))['circleTakeover:5']).toBe(true)

      if (phase.startsWith('repair')) {
        session.set.mockRejectedValueOnce(new Error('temporary'))
      }

      let failures = 0

      if (phase === 'repair and snapshot fail') {
        vi.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementation(
          () => {
            failures++

            throw new Error('unavailable')
          },
        )
        local.set.mockRejectedValue(new Error('quota'))
        tabs.get.mockRejectedValue(new Error('hidden'))
      }

      gate.resolve()
      await old
      expect((await session.get(null))['circleTakeover:5']).toBe(true)

      if (phase === 'repair and snapshot fail') {
        await advanceUntil(() => failures === 2, 0)
        vi.restoreAllMocks()
        tabs.get.mockResolvedValue({ active: false, url })
      } else {
        await vi.advanceTimersByTimeAsync(135000)
      }

      await restartCircleWorker()
      expect(releaseDocument.mock.calls).toEqual([])
    },
  )

  test.each(['activated', 'foreign', 'healthy'])(
    `rechecks a ${timeline ? 'timeline' : 'portrait'} before clearing after a snapshot failure (%s)`,
    async phase => {
      const handle = createCircleManager()

      await handle(progressRequest, sender)
      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      vi.spyOn(repository, 'readPendingCircleTabs').mockRejectedValueOnce(
        new Error('busy'),
      )
      const late = Promise.withResolvers<unknown>()

      tabs.get.mockReturnValueOnce(late.promise)

      for (const area of [session, local]) {
        area.set.mockRejectedValue(new Error('quota'))
      }

      const reply = tabs.document.getMockImplementation()!

      tabs.document.mockImplementationOnce(async (...args) => {
        const value = await reply(...args)

        late.resolve({
          id: 5,
          url: phase === 'foreign' ? 'https://x.com/home' : url,
          active: phase === 'activated',
        })

        return value
      })
      let done = false
      const clearing = handle(clearRequest, sender).finally(() => (done = true))

      await advanceUntil(() => done, 25)
      expect(await clearing).toMatchObject({ ok: true })
      expect(tabs.document).toHaveBeenCalled()
      expect(releaseDocument.mock.calls).toEqual(
        phase === 'healthy' ? [[5]] : [],
      )
    },
  )
}

test.each(['frozen', 'empty', 'local recovers', 'full recovery', 'healthy'])(
  'reaches the last portrait across cold starts with a readable cursor (%s)',
  async phase => {
    const db = await getCircleDatabase()
    const key = 'circleCleanupNextTab'
    const addresses = new Map<number, string>()

    for (let id = 10; id <= 26; id++) {
      const address = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      addresses.set(id, address)
      await saveAvatarTab('1', { tabId: id, url: address })
    }

    if (phase !== 'empty') {
      await db.put('maintenance', { key: null, revision: 42 }, key)
    }

    const save = local.set.getMockImplementation()!
    const saveSession = session.set.getMockImplementation()!

    session.set.mockRejectedValue(new Error('session'))
    local.set.mockRejectedValue(new Error('local'))
    const put = IDBObjectStore.prototype.put
    let frozen = phase !== 'healthy'

    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (
        this.name === 'avatarTabs'
        || (this.name === 'maintenance' && frozen)
      ) {
        throw new Error('quota')
      }

      return put.apply(this, args)
    })
    tabs.get.mockImplementation(async id =>
      id === 10
        ? { id, url: addresses.get(id), active: false }
        : new Promise(() => {}),
    )
    tabs.sendMessage.mockImplementation(async (_, m) => m.marker)
    const nativeGet = IDBObjectStore.prototype.get

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (this.name === 'avatarTabs' && this.transaction.mode === 'readwrite') {
        this.transaction.abort()
      }

      return nativeGet.apply(this, args)
    })
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)

    for (let i = 0; i < 10 && !releaseDocument.mock.calls.length; i++) {
      if (i === 5) {
        random.mockReturnValue(0.99)
      }

      if (i === 3 && phase.includes('recover')) {
        local.set.mockImplementation(save)
      }

      if (i === 4 && phase === 'full recovery') {
        frozen = false
        session.set.mockImplementation(saveSession)
      }

      await restartCircleWorker()
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
    const fallbackCount =
      phase === 'healthy' ? 0 : phase.includes('recover') ? 3 : 6

    expect(random).toHaveBeenCalledTimes(fallbackCount)
  },
)

test.each([1, 2, 5])(
  'one snapshot failure before restart, batch %i',
  async size => {
    const release =
      await import('~/features/interaction-circle/utils/tabRelease')

    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const urls = [url]

    for (let i = 1; i < size; i++) {
      const address = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      urls.push(address)
      await saveAvatarTab('1', { tabId: 5 + i, url: address })
    }

    for (const area of [local, session]) {
      area.set.mockRejectedValue(new Error('busy'))
    }

    const original = IDBObjectStore.prototype.getAllKeys
    let snapshots = 0

    vi.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementation(
      function (this: IDBObjectStore, ...args) {
        if (this.name === 'avatarTabs' && ++snapshots === 1) {
          const req = original.apply(this, args)

          this.transaction.abort()

          return req
        }

        return original.apply(this, args)
      },
    )
    urls.forEach((address, index) =>
      release.releaseCircleVisit(5 + index, address),
    )
    await vi.advanceTimersByTimeAsync(1000)

    const db = await getCircleDatabase()

    await advanceUntil(() => snapshots === 2, 0)
    const saved = await db.getAll('releasedTabs')

    expect(snapshots).toBe(2)

    tabs.get.mockImplementation(async id => ({
      id,
      url: urls[id - 5],
      active: id !== 5,
    }))
    await restartCircleWorker()
    expect(saved).toHaveLength(size)
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

for (const delayed of [false, true]) {
  test.each(['session', 'db', 'both', 'sustained then full', 'removed'])(
    `preserves concurrent takeovers after snapshot failure ${delayed ? 'with' : 'without'} a late removal (%s)`,
    async phase => {
      const release =
        await import('~/features/interaction-circle/utils/tabRelease')
      const db = await getCircleDatabase()

      await savePendingCheckpoint(false)
      mountHiddenCirclePage(url)
      const peer = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      await saveAvatarTab('1', { tabId: 6, url: peer })
      tabs.get.mockRejectedValue(new Error('hidden'))
      const save = session.set.getMockImplementation()!
      const saveLocal = local.set.getMockImplementation()!
      const gate = Promise.withResolvers<void>()
      const remove = session.remove.getMockImplementation()!
      let removal

      if (delayed) {
        session.remove.mockImplementationOnce(async key => {
          await gate.promise

          return remove(key)
        })
        removal = release.saveCircleTakeover(5, false)
        await release.saveCircleTakeover(5, null)
      }

      session.set.mockRejectedValue(new Error('busy'))
      local.set.mockRejectedValue(new Error('quota'))
      let online = false
      const getKeys = IDBObjectStore.prototype.getAllKeys
      const spy = vi
        .spyOn(IDBObjectStore.prototype, 'getAllKeys')
        .mockImplementation(function (this: IDBObjectStore, ...args) {
          const req = getKeys.apply(this, args)

          if (this.name === 'avatarTabs' && !online) {
            this.transaction.abort()
          }

          return req
        })

      gate.resolve()
      await Promise.all([
        removal ?? release.saveCircleTakeover(5, null),
        release.saveCircleTakeover(6, null),
      ])

      for (const time of [0, 5000, 10000, 20000, 40000, 60000, 60000]) {
        if (time === 10000 && phase === 'removed') {
          await release.saveCircleTakeover(5, false)
        }

        if (time >= 20000 && phase !== 'sustained then full') {
          if (phase !== 'session') {
            online = true
          }

          if (phase !== 'db') {
            session.set.mockImplementation(save)
          }
        }

        if (time === 60000 && phase === 'sustained then full') {
          online = true
          session.set.mockImplementation(save)
          local.set.mockImplementation(saveLocal)
        }

        await vi.advanceTimersByTimeAsync(time)

        for (let j = 0; j < 30; j++) {
          await new Promise<void>(resolve => setImmediate(resolve))
        }

        await db.getAll('releasedTabs')
      }

      spy.mockRestore()
      tabs.get.mockImplementation(async id => ({
        id,
        active: false,
        url: id === 5 ? url : peer,
      }))
      tabs.sendMessage.mockImplementation(async (_, m) => m.marker)
      tabs.document.mockImplementation(replyFromOwnedDocument)
      await restartCircleWorker()
      expect(releaseDocument.mock.calls).toEqual(
        phase === 'removed' ? [[5]] : [],
      )
    },
  )
}

test.each(['single', 'repeated', 'reused ID'])(
  'preserves current takeovers after unreadable split snapshots (%s)',
  async phase => {
    const release =
      await import('~/features/interaction-circle/utils/tabRelease')

    await savePendingCheckpoint(false)
    const peer = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

    await saveAvatarTab('1', { tabId: 6, url: peer })
    session.set.mockRejectedValue(new Error('quota'))
    tabs.get.mockRejectedValue(new Error('hidden'))
    let outage = false
    const put = IDBObjectStore.prototype.put
    const failedWrite = vi
      .spyOn(IDBObjectStore.prototype, 'put')
      .mockImplementation(function (this: IDBObjectStore, ...args) {
        const req = put.apply(this, args)

        if (this.name === 'releasedTabs') {
          if (!outage && phase === 'repeated') {
            release.saveCircleTakeover(5, null)
          }

          if (!outage && phase === 'reused ID') {
            release.saveCircleTakeover(5, false)
            release.saveCircleTakeover(5, url)
          }

          outage = true
          this.transaction.abort()
        }

        return req
      })
    const get = IDBObjectStore.prototype.getAllKeys
    let failedReads = 0
    const failedSnapshot = vi
      .spyOn(IDBObjectStore.prototype, 'getAllKeys')
      .mockImplementation(function (this: IDBObjectStore, ...args) {
        const req = get.apply(this, args)

        if (outage && this.name === 'avatarTabs') {
          failedReads++
          this.transaction.abort()
        }

        return req
      })

    await Promise.all([
      release.saveCircleTakeover(5, null),
      release.saveCircleTakeover(6, null),
    ])

    for (const delay of [0, 5000, 10000, 20000]) {
      const before = failedReads

      await vi.advanceTimersByTimeAsync(delay)
      await advanceUntil(() => failedReads >= before + (delay ? 2 : 4), 0)
      expect(
        (await local.getKeys()).filter((key: string) =>
          key.startsWith('circleReleased:'),
        ),
      ).toHaveLength(phase === 'reused ID' ? 1 : 2)
    }

    failedSnapshot.mockRestore()
    expect(release.hasCircleTabRelease(5, url)).toBe(phase !== 'reused ID')
    expect(release.hasCircleTabRelease(6, peer)).toBe(true)

    if (phase === 'reused ID') {
      failedWrite.mockRestore()

      return
    }

    tabs.get.mockImplementation(async id => ({
      id,
      url: id === 5 ? url : peer,
      active: false,
    }))
    tabs.sendMessage.mockImplementation(async (_, m) => m.marker)
    const remove = IDBObjectStore.prototype.delete
    const failedCleanup = vi
      .spyOn(IDBObjectStore.prototype, 'delete')
      .mockImplementation(function (this: IDBObjectStore, ...args) {
        if (this.name === 'avatarTabs') {
          throw new Error('busy')
        }

        return remove.apply(this, args)
      })
    const db = await getCircleDatabase()

    for (let restart = 0; restart < 3; restart++) {
      await restartCircleWorker()
      expect(await db.getAll('avatarTabs')).toHaveLength(2)
      expect(releaseDocument).not.toHaveBeenCalled()
    }

    failedWrite.mockRestore()
    failedCleanup.mockRestore()
    await restartCircleWorker()
    expect(await db.getAll('avatarTabs')).toEqual([])
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each([
  'slow',
  'quota',
  'database quota',
  'storage quota',
  'size quota',
  'quota recovery',
])(
  'reaches the queue tail across restarts despite %s cursor probes',
  async phase => {
    const db = await getCircleDatabase()
    const key = 'circleCleanupNextTab'
    const addresses = new Map<number, string>()

    for (let id = 10; id <= 20; id++) {
      const address = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`

      addresses.set(id, address)
      await saveAvatarTab('1', { tabId: id, url: address })
    }

    const reset = { key: null, revision: 42 }

    await db.put('maintenance', reset, key)
    await local.set({ [key]: reset })
    const set = local.set.getMockImplementation()!
    let recovered = false

    function exceedsQuota(value: { key: string | null; revision: number }) {
      return phase === 'size quota'
        ? JSON.stringify(value).length > JSON.stringify(reset).length
        : phase.includes('quota') && !!value.key
    }

    local.set.mockImplementation(async data => {
      if (
        !recovered
        && data[key]
        && (phase === 'database quota' || exceedsQuota(data[key]))
      ) {
        throw new Error('quota')
      }

      return set(data)
    })
    session.set.mockRejectedValue(new Error('quota'))
    const get = IDBObjectStore.prototype.get
    let reads = 0

    vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      const req = get.apply(this, args)

      if (this.name === 'maintenance' && phase === 'slow') {
        if (this.transaction.mode === 'readonly') {
          reads = 0
          this.transaction.abort()
        } else if (++reads <= 2) {
          vi.advanceTimersByTime(480)
        }
      }

      if (this.name === 'avatarTabs' && this.transaction.mode === 'readwrite') {
        this.transaction.abort()
      }

      return req
    })
    const put = IDBObjectStore.prototype.put

    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (
        this.name === 'maintenance'
        && (phase === 'storage quota' || exceedsQuota(args[0]))
      ) {
        throw new Error('quota')
      }

      return put.apply(this, args)
    })

    if (phase === 'slow') {
      const readLocal = local.get.getMockImplementation()!

      local.get.mockImplementation(async k => {
        if (k === key) {
          await new Promise(r => setTimeout(r, 70))
        }

        return readLocal(k)
      })
    }

    const random = vi.spyOn(Math, 'random').mockReturnValue(0)

    tabs.get.mockImplementation(async id =>
      id === 10
        ? { id, url: addresses.get(id), active: false }
        : new Promise(() => {}),
    )
    tabs.sendMessage.mockImplementation(async (_, m) => m.marker)

    for (let i = 0; i < 6 && !releaseDocument.mock.calls.length; i++) {
      if (i === 3) {
        recovered = phase === 'quota recovery'
        random.mockReturnValue(0.99)
      }

      await restartCircleWorker()
    }

    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(10)
    expect(random).toHaveBeenCalledTimes(
      phase === 'slow' ? 0 : recovered ? 3 : 4,
    )
  },
)

test('batches due takeovers through sustained snapshot failures and partial recovery', async () => {
  vi.resetModules()
  const { saveCircleTakeover } =
    await import('~/features/interaction-circle/utils/tabRelease')
  const save = session.set.getMockImplementation()!

  session.set.mockRejectedValue(new Error('quota'))
  tabs.get.mockRejectedValue(new Error('hidden'))
  const get = IDBObjectStore.prototype.getAllKeys
  let online = false
  let reads = 0

  vi.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (this.name === 'avatarTabs') {
      reads++

      if (!online) {
        throw new Error('offline')
      }
    }

    return get.apply(this, args)
  })
  const ids = Array.from({ length: 20 }, (_, i) => i + 10)

  for (const tabId of ids) {
    await saveAvatarTab('1', {
      tabId,
      url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
    })
  }

  await Promise.all(ids.map(id => saveCircleTakeover(id, null)))
  const db = await getCircleDatabase()

  for (const delay of [0, 5000, 10000, 20000, 40000, 60000, 60000]) {
    if (delay === 10000) {
      session.set.mockImplementation(save)
    }

    if (delay === 40000) {
      online = true
    }

    reads = 0
    await vi.advanceTimersByTimeAsync(delay)

    for (let i = 0; i < 30; i++) {
      await new Promise<void>(resolve => setImmediate(resolve))
    }

    const saved = await db.getAll('releasedTabs')

    expect(reads).toBe(online ? Number(delay === 40000) : 2)
    expect(saved).toHaveLength(online ? ids.length : 0)
  }

  await restartCircleWorker()
  expect(releaseDocument).not.toHaveBeenCalled()
})

test('merges separate registrations at a shared deadline without delaying a new guard', async () => {
  vi.resetModules()
  const { saveCircleTakeover } =
    await import('~/features/interaction-circle/utils/tabRelease')

  session.set.mockRejectedValue(new Error('quota'))
  tabs.get.mockRejectedValue(new Error('hidden'))
  let reads = 0

  vi.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementation(() => {
    reads++

    throw new Error('busy')
  })

  async function expectSnapshot(delayMs: number) {
    const before = reads

    await vi.advanceTimersByTimeAsync(delayMs)
    await advanceUntil(() => reads >= before + 2, 0)
    await (await getCircleDatabase()).getAll('releasedTabs')
    expect(reads).toBe(before + 2)
  }

  await saveCircleTakeover(5, null)
  await expectSnapshot(0)
  await saveCircleTakeover(6, null)
  await expectSnapshot(0)
  await expectSnapshot(5000)
  await saveCircleTakeover(7, null)
  await expectSnapshot(0)
  await expectSnapshot(5000)
  expect(tabs.get.mock.calls.map(([id]) => id)).toEqual([5, 6, 5, 6, 7, 7])
  await expectSnapshot(5000)
  expect(tabs.get.mock.calls.slice(-2)).toEqual([[5], [6]])
})

test('matches the release model across verification races and repeated recovery', async () => {
  const event = fc.constantFrom(
    'activate',
    'reload',
    'removed',
    'unreadable',
    'offline',
    'replacement',
    'ready',
  )
  const pass = fc.record({ event, duringConfirmation: fc.boolean() })
  const nonce = '11111111-1111-4111-8111-111111111111'
  const read = session.get.getMockImplementation()!

  await fc.assert(
    fc.asyncProperty(
      fc.array(pass, { minLength: 1, maxLength: 8 }),
      async passes => {
        await clearCircleAccount('1')
        url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
        await saveAvatarTab('1', { tabId: 5, url })
        releaseDocument.mockClear()
        let pending = true
        let releases = 0

        for (const { event, duringConfirmation } of [
          ...passes,
          { event: 'ready', duringConfirmation: false },
          { event: 'ready', duringConfirmation: false },
        ]) {
          vi.clearAllTimers()
          vi.resetModules()
          const { createCircleManager } =
            await import('~/entrypoints/background/interactionCircle')
          const listeners = trackActivations()
          const update = trackVisitUpdates()

          session.get.mockImplementation(read)

          if (event === 'unreadable') {
            session.get.mockRejectedValue(new Error('busy'))
          }

          const handle = createCircleManager()
          const reply = (confirm: boolean) => {
            if (confirm === duringConfirmation) {
              switch (event) {
                case 'activate':
                  for (const listener of listeners) {
                    listener({ tabId: 5 })
                  }

                  break
                case 'reload':
                  update({ status: 'loading' })
                  break
                case 'removed':
                  handle.releaseTab(5)
                  break
                case 'offline':
                  return undefined
                case 'replacement':
                  return false
              }
            }

            return nonce
          }

          tabs.sendMessage.mockImplementation(async () => reply(false))
          tabs.document.mockImplementation(async (_, message) => {
            const documentId = reply(true)

            return documentId && { documentId, workerId: message.workerId }
          })
          await handle(progressRequest, sender)

          if (pending && event === 'ready') {
            releases++
          }

          pending &&= event === 'unreadable' || event === 'offline'
          expect(releaseDocument).toHaveBeenCalledTimes(releases)
          expect(await (await getCircleDatabase()).count('avatarTabs')).toBe(
            Number(pending),
          )
        }
      },
    ),
    { numRuns: 35 },
  )
}, 30000)

for (const timeline of [true, false]) {
  const kind = timeline ? 'timeline' : 'portrait'

  test.each(['activated', 'navigated', 'session unavailable', 'untouched'])(
    `keeps a ${kind} takeover if the worker stops before the first snapshot (%s)`,
    async phase => {
      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      const activations = trackActivations()
      const update = trackVisitUpdates()
      const snapshot = vi
        .spyOn(repository, 'recoverCircleRuns')
        .mockReturnValueOnce(new Promise(() => {}))

      if (phase === 'session unavailable') {
        session.set.mockRejectedValue(new Error('quota'))
      }

      createCircleManager()
      await advanceUntil(() => snapshot.mock.calls.length > 0, 0)

      if (phase === 'navigated') {
        update({ status: 'loading' })
      } else if (phase !== 'untouched') {
        for (const listener of activations) {
          listener({ tabId: 5 })
        }
      }

      await vi.advanceTimersByTimeAsync(150)
      await (await getCircleDatabase()).getAll('releasedTabs')
      await restartCircleWorker()
      expect(releaseDocument).not.toHaveBeenCalled()

      expect(verificationAttempts()).toEqual(
        phase === 'session unavailable' ? [] : [5],
      )
    },
  )

  test(`retiring a previous visit cannot cancel a reused ${kind} ID's takeover backup`, async () => {
    await savePendingCheckpoint(timeline)
    mountHiddenCirclePage(url)
    const { saveCircleTakeover, retireCircleTabRelease } =
      await import('~/features/interaction-circle/utils/tabRelease')
    const old = `https://x.com/older#xtk-circle-profile/${crypto.randomUUID()}`

    await saveCircleTakeover(5, false)
    const gate = Promise.withResolvers<void>()

    session.set.mockReturnValueOnce(gate.promise)
    const pending = saveCircleTakeover(5, null)

    retireCircleTabRelease(5, old)
    gate.reject(new Error('quota'))
    await pending
    await vi.advanceTimersByTimeAsync(0)
    await (await getCircleDatabase()).getAll('releasedTabs')
    await restartCircleWorker()
    expect(releaseDocument).not.toHaveBeenCalled()
  })

  test.each(['verify', 'confirm', 'changed identity'])(
    `uses a late ${kind} refusal after a timeout and restart (%s)`,
    async phase => {
      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      const response = Promise.withResolvers<unknown>()
      const receiver = phase === 'verify' ? tabs.sendMessage : tabs.document

      receiver.mockReturnValueOnce(response.promise)
      const ready = createCircleManager()(progressRequest, sender)

      await advanceUntil(() => receiver.mock.calls.length > 0, 0)
      await vi.advanceTimersByTimeAsync(1050)
      await ready
      expect(await repository.readPendingCircleTabs('1')).toHaveLength(1)
      session.set.mockRejectedValue(new Error('quota'))
      local.set.mockRejectedValue(new Error('quota'))
      response.resolve(
        phase === 'changed identity'
          ? crypto.randomUUID()
          : { marker: new URL(url).hash, error: 'detached' },
      )
      await vi.advanceTimersByTimeAsync(0)
      await (await getCircleDatabase()).getAll('releasedTabs')
      await restartCircleWorker()
      expect(releaseDocument).not.toHaveBeenCalled()
    },
  )
}

test('conflicting simultaneous marked addresses veto both after restart', async () => {
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  const { saveCircleTakeover } =
    await import('~/features/interaction-circle/utils/tabRelease')
  const previous = `https://x.com/older#xtk-circle-profile/${crypto.randomUUID()}`

  await Promise.all([
    saveCircleTakeover(5, previous),
    saveCircleTakeover(5, url),
  ])
  await restartCircleWorker()
  expect(releaseDocument).not.toHaveBeenCalled()
})

test.each(['pagehide', 'pageshow', 'initial show'])(
  'checks the isolated page lifetime after a manager restart (%s)',
  async phase => {
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const isInitial = phase === 'initial show'

    window.dispatchEvent(
      Object.assign(new Event(isInitial ? 'pageshow' : phase), {
        persisted: !isInitial,
      }),
    )
    await restartCircleManager()
    expect(releaseDocument.mock.calls).toEqual(isInitial ? [[5]] : [])
  },
)

test.each(['activated', 'reload', 'session unavailable'])(
  'protects a live claim if the worker stops before the scan finalizer (%s)',
  async phase => {
    const { createCircleTabOwnership } =
      await import('~/features/interaction-circle/utils/tabOwnership')
    const { openCircleTab } =
      await import('~/features/interaction-circle/utils/tabLifecycle')
    const activations = trackActivations()
    const update = trackVisitUpdates()
    const owner = createCircleTabOwnership()
    const watch = owner.watch()

    await savePendingCheckpoint(false)
    const signal = new AbortController().signal
    const visit = await openCircleTab(url, signal, watch.activated, owner)

    mountHiddenCirclePage(url)
    expect(await visit!.binding(signal)).toEqual(expect.any(String))
    visit!.binding.claim()

    if (phase === 'session unavailable') {
      session.set.mockRejectedValue(new Error('quota'))
      local.set.mockRejectedValue(new Error('quota'))
    }

    if (phase === 'reload') {
      update({ status: 'loading' })
    } else {
      for (const fn of activations) {
        fn({ tabId: 5 })
      }
    }

    expect(visit!.binding.navigation.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    await (await getCircleDatabase()).getAll('releasedTabs')
    await restartCircleWorker()
    expect(releaseDocument).not.toHaveBeenCalled()
  },
)

test.each([
  'first snapshot',
  'second snapshot',
  'hidden URL',
  'after complete',
])(
  'protects a recovered tab while the outgoing document still responds (%s)',
  async phase => {
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)

    if (phase === 'second snapshot') {
      tabs.get.mockResolvedValueOnce({ active: false, url, status: 'complete' })
    }

    tabs.get.mockResolvedValueOnce({
      active: false,
      status: 'loading',
      url: phase === 'hidden URL' ? undefined : url,
    })
    await restartCircleManager()
    expect(releaseDocument).not.toHaveBeenCalled()

    if (phase === 'after complete' || phase === 'second snapshot') {
      tabs.get.mockResolvedValue({ active: false, url, status: 'complete' })
      await restartCircleManager()
    }

    expect(releaseDocument.mock.calls).toEqual(
      phase === 'after complete' ? [[5]] : [],
    )
  },
)

test('a late refusal cannot transfer to another visit after a committed clear', async () => {
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  const previous = url
  const response = Promise.withResolvers<unknown>()

  tabs.document.mockReturnValueOnce(response.promise)
  const handle = createCircleManager()
  const ready = handle(progressRequest, sender)

  await advanceUntil(() => tabs.document.mock.calls.length > 0, 0)
  await vi.advanceTimersByTimeAsync(1050)
  await ready
  tabs.document.mockResolvedValue(undefined)
  await clearAndWaitForCleanup(handle)
  await savePendingCheckpoint(false)
  mountHiddenCirclePage(url)
  response.resolve({ marker: new URL(previous).hash, error: 'detached' })
  await vi.advanceTimersByTimeAsync(0)
  const key = `circleReleased:${hash('sha256', JSON.stringify([5, previous]))}`

  expect((await session.get(key))[key]).toBeUndefined()
  await restartCircleManager()
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
})

test.each(['detached', 'same document', 'other document'])(
  'reconciles a timed-out verification with the next in-flight confirmation (%s)',
  async phase => {
    const { createCircleTabOwnership } =
      await import('~/features/interaction-circle/utils/tabOwnership')
    const owner = createCircleTabOwnership()

    await savePendingCheckpoint(false)
    const identity = crypto.randomUUID()
    const first = Promise.withResolvers<unknown>()
    const final = Promise.withResolvers<unknown>()

    tabs.sendMessage
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(identity)
    tabs.document.mockReturnValueOnce(final.promise)
    const check = releaseCircleTab(5, url, undefined, owner)

    await advanceUntil(() => tabs.sendMessage.mock.calls.length === 1, 0)
    await vi.advanceTimersByTimeAsync(1050)
    expect(await check).toBe(false)
    const retry = releaseCircleTab(5, url, undefined, owner)

    await advanceUntil(() => tabs.document.mock.calls.length === 1, 0)
    first.resolve(
      phase === 'detached'
        ? { error: 'detached' }
        : phase === 'same document'
          ? identity
          : crypto.randomUUID(),
    )
    await vi.advanceTimersByTimeAsync(0)
    final.resolve({ documentId: identity, workerId: circleWorkerId })
    expect(await retry).toBe(true)
    expect(releaseDocument.mock.calls).toEqual(
      phase === 'same document' ? [[5]] : [],
    )
  },
)

test('a loading snapshot after a completed live visit revokes its claim without an update event', async () => {
  const { createCircleTabOwnership } =
    await import('~/features/interaction-circle/utils/tabOwnership')
  const { openCircleTab, releaseCreatedTab } =
    await import('~/features/interaction-circle/utils/tabLifecycle')
  const owner = createCircleTabOwnership()

  await savePendingCheckpoint(false)
  const signal = new AbortController().signal
  const visit = await openCircleTab(url, signal, new Set(), owner)

  mountHiddenCirclePage(url)
  const binding = visit!.binding

  await binding(signal)
  binding.claim()
  binding.observe({ id: 5, active: false, url, status: 'complete' })
  tabs.get.mockResolvedValue({ active: false, url, status: 'loading' })
  await releaseCreatedTab(5, url, binding, owner, false)
  binding.dispose()
  expect(releaseDocument).not.toHaveBeenCalled()
})

for (const timeline of [false, true]) {
  const kind = timeline ? 'timeline' : 'portrait'

  test.each([
    'activate',
    'navigate',
    'remove and reuse',
    'stalled writes',
    'idle',
    'untouched',
  ])(
    `never releases a ${kind} from the previous worker when no takeover write survives (%s)`,
    async phase => {
      await savePendingCheckpoint(timeline)
      mountHiddenCirclePage(url)
      const listeners = trackActivations()
      const update = trackVisitUpdates()
      const snapshot = vi.spyOn(repository, 'recoverCircleRuns')

      if (phase === 'idle') {
        releaseDocument.mockRejectedValueOnce(new Error('busy'))
      } else {
        snapshot.mockReturnValueOnce(new Promise(() => {}))
      }

      const handle = createCircleManager()

      await advanceUntil(() => snapshot.mock.calls.length === 1, 0)

      if (phase === 'idle') {
        await handle(progressRequest, sender)
      }

      expect(releaseDocument.mock.calls).toEqual(phase === 'idle' ? [[5]] : [])
      releaseDocument.mockClear()

      const db = await getCircleDatabase()
      const fail = vi
        .spyOn(database, 'getCircleDatabase')
        .mockRejectedValue(new Error('offline'))
      const restore = [local, session].map(area => {
        const set = area.set.getMockImplementation()!

        return () => area.set.mockImplementation(set)
      })

      for (const area of [local, session]) {
        if (phase === 'stalled writes') {
          area.set.mockReturnValue(new Promise(() => {}))
        } else {
          area.set.mockRejectedValue(new Error('quota'))
        }
      }

      if (phase === 'navigate') {
        update({ status: 'loading' })
      } else if (phase !== 'untouched') {
        if (phase === 'remove and reuse') {
          handle.releaseTab(5)
        }

        for (const fn of listeners) {
          fn({ tabId: 5 })
        }
      }

      await vi.advanceTimersByTimeAsync(0)
      expect(await db.count('releasedTabs')).toBe(0)
      expect(await session.get(null)).toEqual({})
      expect(await local.get(null)).toEqual({})
      fail.mockRestore()

      for (const reset of restore) {
        reset()
      }

      await restartCircleWorker()
      expect(releaseDocument).not.toHaveBeenCalled()
      expect(await repository.readPendingCircleTabs('1')).toEqual([])
      await restartCircleWorker()
      expect(releaseDocument).not.toHaveBeenCalled()
    },
  )
}

test.each(['legacy', 'missing', 'foreign', 'current'])(
  'requires the claiming worker in the final document response (%s)',
  async phase => {
    await savePendingCheckpoint(false)
    const documentId = crypto.randomUUID()
    const workerId = phase === 'current' ? circleWorkerId : crypto.randomUUID()

    tabs.sendMessage.mockResolvedValue(documentId)
    tabs.document.mockResolvedValue(
      phase === 'legacy'
        ? documentId
        : phase === 'missing'
          ? { documentId }
          : { documentId, workerId },
    )
    await restartCircleManager()
    expect(tabs.document).toHaveBeenCalledOnce()
    expect(releaseDocument.mock.calls).toEqual(phase === 'current' ? [[5]] : [])
  },
)

test.each([
  'active',
  'navigated',
  'loading',
  'pending',
  'pinned',
  'highlighted',
  'accessed',
  'moved',
  'hidden address',
  'other id',
  'unavailable',
  'replaced',
  'removed',
  'reused',
  'unchanged',
])(
  'checks the browser again after the isolated document confirms (%s)',
  async phase => {
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const original = {
      id: 5,
      active: false,
      url,
      status: 'complete',
      windowId: 1,
      lastAccessed: 100,
    }

    tabs.get.mockResolvedValue(original)
    const confirm = tabs.document.getMockImplementation()!

    tabs.document.mockImplementationOnce(async (...args) => {
      const result = await confirm(...args)
      const changes: Record<string, unknown> = {
        active: { active: true },
        navigated: { url: 'https://x.com/home' },
        loading: { status: 'loading' },
        pending: { pendingUrl: url },
        pinned: { pinned: true },
        highlighted: { highlighted: true },
        accessed: { lastAccessed: 101 },
        moved: { windowId: 2 },
        'hidden address': { url: undefined },
        'other id': { id: 6 },
      }

      tabs.get.mockResolvedValue({ ...original, ...(changes[phase] ?? {}) })

      if (phase === 'unavailable') {
        tabs.get.mockRejectedValue(new Error('closed'))
      }

      if (phase === 'replaced') {
        tabs.onReplaced.addListener.mock.calls.at(-1)?.[0](7, 5)
      }

      if (phase === 'removed') {
        tabs.onRemoved.addListener.mock.calls.at(-1)?.[0](5)
      }

      if (phase === 'reused') {
        tabs.onCreated.addListener.mock.calls.at(-1)?.[0]({ id: 5 })
      }

      return result
    })
    await releaseCircleTab(5, url)
    expect(tabs.document).toHaveBeenCalledOnce()
    expect(releaseDocument.mock.calls).toEqual(
      phase === 'unchanged' ? [[5]] : [],
    )
  },
)

test.each([
  'activate',
  'navigate',
  'pending',
  'highlight',
  'detach',
  'replace',
  'reuse',
  'remove',
  'timeout',
  'deadline',
  'cancel',
  'unrelated',
])(
  'rejects stale results while the last tab read is pending (%s)',
  async phase => {
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const activations = trackActivations()
    const update = trackVisitUpdates()
    const controller = new AbortController()
    const stale = Promise.withResolvers<unknown>()
    const snapshot = { id: 5, active: false, url, status: 'complete' }

    tabs.get
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce(snapshot)
      .mockReturnValueOnce(stale.promise)
    const task = releaseCircleTab(5, url, controller.signal)

    await advanceUntil(() => tabs.get.mock.calls.length === 3, 0)
    expect(tabs.document).toHaveBeenCalledOnce()

    if (phase === 'timeout') {
      await vi.advanceTimersByTimeAsync(1050)
    }

    if (phase === 'deadline') {
      vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1050)
    }

    stale.resolve(snapshot)

    switch (phase) {
      case 'activate':
        for (const fn of activations) {
          fn({ tabId: 5 })
        }

        break
      case 'navigate':
        update({ status: 'loading' })
        break
      case 'pending':
        update({ title: 'changed' }, { ...snapshot, pendingUrl: url })
        break
      case 'highlight':
        tabs.onHighlighted.addListener.mock.calls[0]![0]({ tabIds: [5, 8] })
        break
      case 'detach':
        tabs.onDetached.addListener.mock.calls[0]![0](5)
        break
      case 'replace':
        tabs.onReplaced.addListener.mock.calls[0]![0](5, 8)
        break
      case 'reuse':
        tabs.onCreated.addListener.mock.calls[0]![0]({ id: 5 })
        break
      case 'remove':
        tabs.onRemoved.addListener.mock.calls[0]![0](5)
        break
      case 'cancel':
        controller.abort()
        break
      case 'unrelated':
        tabs.onReplaced.addListener.mock.calls[0]![0](8, 9)
        break
    }

    await task
    expect(releaseDocument.mock.calls).toEqual(
      phase === 'unrelated' ? [[5]] : [],
    )

    for (const event of [
      tabs.onRemoved,
      tabs.onCreated,
      tabs.onReplaced,
      tabs.onHighlighted,
      tabs.onDetached,
    ]) {
      expect(event.removeListener.mock.calls).toEqual(
        event.addListener.mock.calls,
      )
    }
  },
)

test.each([
  'detach during release',
  'removed during release',
  'reuse between attempts',
  'replace between attempts',
  'highlight between attempts',
  'pin between attempts',
  'access between attempts',
  'late failure',
  'late success',
  'transient failure',
])(
  'preserves ownership evidence after dispatching a release (%s)',
  async phase => {
    await savePendingCheckpoint(false)
    mountHiddenCirclePage(url)
    const update = trackVisitUpdates()
    const gate = Promise.withResolvers<void>()
    const snapshot = { id: 5, active: false, url, lastAccessed: 10 }

    tabs.get.mockResolvedValue(snapshot)
    releaseDocument.mockReturnValueOnce(gate.promise)
    const handle = createCircleManager()
    const startup = handle(progressRequest, sender)

    await advanceUntil(() => releaseDocument.mock.calls.length === 1, 0)

    function emit(event: typeof tabs.onDetached, ...args: unknown[]) {
      for (const [listener] of event.addListener.mock.calls) {
        if (!event.removeListener.mock.calls.some(([fn]) => fn === listener)) {
          listener(...args)
        }
      }
    }

    if (phase === 'detach during release') {
      emit(tabs.onDetached, 5)
    } else if (phase === 'removed during release') {
      emit(tabs.onRemoved, 5)
    }

    if (phase.startsWith('late')) {
      await vi.advanceTimersByTimeAsync(1100)
      await startup
    }

    if (phase === 'late success') {
      gate.resolve()
    } else {
      gate.reject(new Error('busy'))
    }

    await startup

    expect((await recoverCircleRuns()).length).toBe(
      phase.startsWith('late') || phase.endsWith('during release') ? 0 : 1,
    )

    switch (phase) {
      case 'reuse between attempts':
        emit(tabs.onCreated, snapshot)
        break
      case 'replace between attempts':
        emit(tabs.onReplaced, 9, 5)
        break
      case 'highlight between attempts':
        emit(tabs.onHighlighted, { tabIds: [5, 8] })
        break
      case 'pin between attempts':
        update({ title: 'changed' }, { ...snapshot, pinned: true })
        break
      case 'access between attempts':
        tabs.get.mockResolvedValue({ ...snapshot, lastAccessed: 20 })
        break
    }

    await clearAndWaitForCleanup(handle)
    expect(releaseDocument).toHaveBeenCalledTimes(
      phase === 'transient failure' ? 2 : 1,
    )
  },
)

test.each(['success', 'failure'])(
  'keeps idle recovery off a reused ID until the old release settles with %s',
  async outcome => {
    const tabId = outcome === 'success' ? 51234 : 51235
    const saveVisit = async () => {
      url = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
      await saveAvatarTab('1', { tabId, url })
    }

    await saveRunningTimeline(7)
    await saveVisit()
    const gate = Promise.withResolvers<void>()
    const recover = repository.recoverCircleRuns
    const recovery = vi
      .spyOn(repository, 'recoverCircleRuns')
      .mockImplementationOnce(async (signal, maintenance) => {
        const runs = await recover(signal, maintenance)

        maintenance!.deferred = new Set(runs.filter(run => 'source' in run))

        return runs
      })

    tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
    releaseDocument.mockReturnValueOnce(gate.promise)
    const handle = createCircleManager()
    const startup = handle(progressRequest, sender)

    await advanceUntil(() => releaseDocument.mock.calls.length === 1, 0)
    await vi.advanceTimersByTimeAsync(1100)
    await startup
    const previous = url

    await saveVisit()
    const db = await getCircleDatabase()

    expect((await db.getAll('avatarTabs')).map(tab => tab.url)).toEqual([url])
    await vi.advanceTimersByTimeAsync(60000)
    await advanceUntil(() => recovery.mock.calls.length === 2, 0)
    await handle(progressRequest, sender)
    expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(tabId)

    if (outcome === 'success') {
      gate.resolve()
    } else {
      gate.reject(new Error('busy'))
    }

    await vi.advanceTimersByTimeAsync(0)
    const pending = await recoverCircleRuns()

    expect(pending.map(run => run.url)).not.toContain(previous)
    expect(pending.map(run => run.url)).toContain(url)
    await clearAndWaitForCleanup(handle)
    expect(releaseDocument.mock.calls).toEqual([[tabId], [tabId]])
  },
)

test.each(['hidden URLs', 'visible URLs', 'activation', 'reload', 'refusal'])(
  'reuses one verified scan tab across sources and portraits with %s',
  async phase => {
    const update = trackVisitUpdates()
    const navigations: number[] = []
    const visits: string[] = []
    let id = 4
    const hidden = phase === 'hidden URLs'

    tabs.create.mockImplementation(async options => {
      url = options.url

      return {
        id: ++id,
        active: false,
      }
    })
    tabs.get.mockImplementation(async tabId => {
      if (releaseDocument.mock.calls.length === 1 && id === 5) {
        if (phase === 'activation') {
          tabs.onActivated.addListener.mock.calls[0]![0]({ tabId })
        } else if (phase === 'reload') {
          update({ status: 'loading' })
        }
      }

      return {
        id: tabId,
        active: false,
        status: 'complete',
        url: hidden ? undefined : url,
      }
    })
    releaseDocument.mockResolvedValue(true)
    tabs.sendMessage.mockImplementation(async (tabId, message) => {
      const { marker, verify, nextUrl } = message

      if (verify) {
        return marker
      }

      if (message.type === 'circle-navigate') {
        navigations.push(tabId)

        if (phase === 'refusal' && tabId === 5) {
          return false
        }

        url = nextUrl

        if (tabId === 5) {
          update({ status: 'loading', url: hidden ? undefined : url })
          update({ status: 'complete' })
        }

        return true
      }

      visits.push(new URL(url).pathname)

      if (marker.includes('profile/')) {
        return {
          marker,
          error: 'invalid',
        }
      }

      const batch = page('11')

      batch.terminal = true
      batch.events = []

      if (marker.includes('replies/')) {
        for (let index = 0; index < 5; index++) {
          const peerId = String(index + 2)

          batch.events.push({ ...page('11').events[0]!, peerId })
          batch.profiles.push({ userId: peerId, handle: `peer${index}` })
        }
      }

      return {
        marker,
        viewer,
        page: batch,
      }
    })
    await runScan()
    expect(visits).toEqual([
      '/owner/with_replies',
      '/notifications/mentions',
      '/owner',
      '/owner/reposts',
      '/notifications',
      '/peer0',
      '/peer1',
      '/peer2',
      '/peer3',
      '/peer4',
    ])
    const replaced = !phase.endsWith('URLs')

    expect(tabs.create).toHaveBeenCalledTimes(replaced ? 2 : 1)
    expect(navigations).toEqual([
      ...(phase === 'refusal' ? [5] : []),
      ...Array.from({ length: replaced ? 8 : 9 }, () => (replaced ? 6 : 5)),
    ])
    expect(await recoverCircleRuns()).toEqual([])
  },
)

test('keeps the initial hidden Chrome load through repeated status reports before the receiver is ready', async () => {
  const update = trackVisitUpdates()
  const loading = { active: false, status: 'loading' }

  tabs.create.mockImplementation(async opts => {
    url = opts.url

    return {
      id: 5,
      ...loading,
    }
  })
  tabs.document.mockImplementationOnce(async () => {
    update({ status: 'loading' }, loading)
    update({}, loading)
    update({ status: 'loading' }, loading)
    update({ status: 'complete' }, { active: false, status: 'complete' })

    throw new Error('Receiving end does not exist')
  })
  tabs.get.mockResolvedValue({ id: 5, active: false, status: 'complete' })
  tabs.sendMessage.mockImplementation(async (_, m) =>
    m.verify ? m.marker : { marker: m.marker, error: 'rateLimit' },
  )
  await runScan()
  expect((await readCircle(query)).runs).toMatchObject([
    { status: 'rateLimit' },
  ])
  expect(releaseDocument).toHaveBeenCalledExactlyOnceWith(5)
})

test.each(['completion event', 'complete snapshot', 'activation', 'reload'])(
  'defers identification across repeated hidden loading updates (%s)',
  async phase => {
    const update = trackVisitUpdates()
    const loading = { id: 5, active: false, status: 'loading' }
    const complete = { ...loading, status: 'complete' }
    let ready = false

    tabs.create.mockImplementation(async opts => {
      url = opts.url
      update({ status: 'loading' }, loading)
      setTimeout(() => {
        update({}, loading)
        update(
          { status: 'loading' },
          { ...loading, active: phase === 'activation' },
        )
        ready = true

        if (phase !== 'complete snapshot') {
          update({ status: 'complete' }, complete)
        }
      }, 900)

      return loading
    })
    tabs.get.mockImplementation(async () => (ready ? complete : loading))
    const probes: boolean[] = []
    let sentPage = false

    tabs.document.mockImplementation((id, m) => {
      probes.push(ready)

      return replyFromOwnedDocument(id, m)
    })
    tabs.sendMessage.mockImplementation(async (_, m) => {
      if (m.verify) {
        return m.marker
      }

      if (phase === 'reload') {
        update({ status: 'loading' }, loading)
      }

      if (!sentPage) {
        sentPage = true

        return {
          marker: m.marker,
          viewer,
          page: page('11'),
        }
      }

      return {
        marker: m.marker,
        error: 'rateLimit',
      }
    })
    await runScan()
    const detached = phase === 'activation' || phase === 'reload'

    expect((await readCircle(query)).runs).toMatchObject([
      { status: detached ? 'detached' : 'rateLimit', posts: detached ? 0 : 1 },
    ])
    expect(probes).not.toContain(false)
    expect(releaseDocument).toHaveBeenCalledTimes(detached ? 0 : 1)
  },
)
