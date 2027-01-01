import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createCircleManager } from '~/entrypoints/background/interactionCircle'
import * as manager from '~/features/interaction-circle/utils/manager'
import {
  collectCircle,
  createCircleProgressTracker,
} from '~/features/interaction-circle/utils/manager'
import { observeCircle } from '~/features/interaction-circle/utils/pageBridge'
import * as repository from '~/features/interaction-circle/utils/repository'
import {
  clearCircleAccount,
  readCircle,
  recoverCircleRuns,
  saveAvatarTab,
} from '~/features/interaction-circle/utils/repository'
import 'fake-indexeddb/auto'
import type { ContentScriptContext } from '#imports'
import type { CircleSourceRun } from '~/features/interaction-circle/utils/repository'
import type { CircleCapturePage } from '~/schemas/interaction-circle/model'

const onMessage = vi.hoisted(() => ({
  addListener: vi.fn(),
  removeListener: vi.fn(),
}))
const session = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}))
const tabs = vi.hoisted(() => ({
  create: vi.fn(),
  get: vi.fn(),
  query: vi.fn(),
  sendMessage: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    tabs,
    storage: { session },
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

beforeEach(async () => {
  vi.resetAllMocks()
  const values = new Map<string, unknown>()

  session.get.mockImplementation(async key => ({
    [key]: values.get(key),
  }))
  session.set.mockImplementation(async patch => {
    for (const [key, value] of Object.entries(patch)) {
      values.set(key, value)
    }
  })
  session.remove.mockImplementation(async key => values.delete(key))
  await clearCircleAccount('1')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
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
  tabs.remove.mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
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

test('polls past the second page, stops on rate limit and closes only temporary tabs', async () => {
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

  await advanceUntil(() => tabs.remove.mock.calls.length === 2)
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
  expect(await manager.closeCircleTab(5, url)).toBe(true)
  expect(tabs.remove).not.toHaveBeenCalled()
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

    await advanceUntil(() => finished)
    expect(await clear).toEqual({ ok: true })
    expect(tabs.sendMessage.mock.calls.length).toBeGreaterThan(1)
    expect(tabs.remove).toHaveBeenCalledTimes(state === 'ready' ? 1 : 0)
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

  await advanceUntil(() => finished)
  expect(await clear).toEqual({ ok: true })
  expect(tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(
    5,
    expect.objectContaining({ verify: true, url }),
    { frameId: 0 },
  )
  expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(5)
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
      tabs.remove.mockReturnValue(delayed.promise)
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
    expect(tabs.remove).toHaveBeenCalledTimes(phase === 'remove' ? 1 : 0)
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
    expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(5)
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
  expect(tabs.remove).not.toHaveBeenCalled()
  const request = { type: 'circle-query', ...query }

  tabs.sendMessage.mockRejectedValueOnce(new Error('Receiver unavailable'))
  await createCircleManager()(request, sender)
  expect(tabs.remove).not.toHaveBeenCalled()
  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  expect(await createCircleManager()(request, sender)).toMatchObject({
    runs: [{ status: 'rateLimit' }],
  })
  expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(5)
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
  expect(tabs.remove).not.toHaveBeenCalled()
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
    expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(5)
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
  expect(tabs.remove).not.toHaveBeenCalled()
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
    expect(tabs.remove).toHaveBeenCalledTimes(status === 'detached' ? 0 : 1)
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
          tabs.remove.mockRejectedValueOnce(new Error('Busy tab'))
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
    expect(tabs.remove).toHaveBeenCalledTimes(6)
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
    expect(tabs.remove).toHaveBeenCalledTimes(state === 'owned' ? 1 : 0)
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
  await advanceUntil(() => tabs.sendMessage.mock.calls.length > 0)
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

  await advanceUntil(() => tabs.remove.mock.calls.length > 0)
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
    expect(tabs.remove).not.toHaveBeenCalled()
    expect(await recoverCircleRuns()).toMatchObject([tab])

    await createCircleManager()(request, sender)
    expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(5)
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

    expect(tabs.remove).not.toHaveBeenCalled()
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

    expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(10)
    expect(await recoverCircleRuns()).toHaveLength(count)
  },
)

test('verifies and closes an owned tab on startup without AbortSignal.any', async () => {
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
    expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(33)
    expect(await recoverCircleRuns()).toEqual([])
  } finally {
    Object.defineProperty(AbortSignal, 'any', descriptor)
  }
})

test('recovers an interrupted timeline on the next startup after a cursor update aborts', async () => {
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
  const update = IDBCursor.prototype.update
  const spy = vi
    .spyOn(IDBCursor.prototype, 'update')
    .mockImplementationOnce(function (this: IDBCursor, ...args) {
      const request = update.apply(this, args)

      queueMicrotask(() => this.request.transaction!.abort())

      return request
    })
  const command = { ...query, type: 'circle-query' }

  try {
    expect(await createCircleManager()(command, sender)).toMatchObject({
      ok: true,
      runs: [{ status: 'running' }],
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
  expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(5)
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

    expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(10)
    expect(await recoverCircleRuns()).toHaveLength(6)
    expect(session.set).toHaveBeenCalledWith({
      circleCleanupNextTab: expect.stringMatching(/^10:[a-f0-9]{64}$/),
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
      expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(17)
      expect(tabs.get).not.toHaveBeenCalledWith(10)
      expect(await recoverCircleRuns()).toHaveLength(7)
      tabs.get.mockClear()
      await restartCircleManager()
      expect(tabs.get).toHaveBeenNthCalledWith(1, 10)
      expect(tabs.remove.mock.calls).toEqual([[17], [10]])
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
      expect(tabs.remove).not.toHaveBeenCalled()
      expect(session.set).toHaveBeenCalledExactlyOnceWith({
        circleCleanupNextTab: expect.stringMatching(
          new RegExp(`^${skipped.tabId}:[a-f0-9]{64}$`),
        ),
      })

      tabs.get.mockClear()
      await restartCircleManager()
      expect(tabs.get).toHaveBeenNthCalledWith(1, skipped.tabId)
      expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(10)

      await restartCircleManager()
      await restartCircleManager()
      expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(10)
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
      expect(tabs.remove).not.toHaveBeenCalled()
      await restartCircleManager()
      expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(10)
      await restartCircleManager()
      await restartCircleManager()
      expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(10)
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

test('keeps the startup deadline when reading the fallback queue position stalls', async () => {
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
  await vi.advanceTimersByTimeAsync(2000)
  await advanceUntil(() => finished, 0)
  expect(await request).toMatchObject({ ok: true })
  expect(tabs.get).toHaveBeenCalled()
  const attempts = tabs.get.mock.calls.length

  delayed.resolve({
    circleCleanupNextTab: `10#xtk-circle-profile/${crypto.randomUUID()}`,
  })
  await vi.advanceTimersByTimeAsync(2000)
  expect(tabs.get).toHaveBeenCalledTimes(attempts)
  expect(tabs.remove).not.toHaveBeenCalled()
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
    expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(10)
    expect(await recoverCircleRuns()).toHaveLength(3)
  } finally {
    spy.mockRestore()
  }

  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  await createCircleManager()(request, sender)
  expect(tabs.remove.mock.calls.flat().sort()).toEqual([10, 11, 12, 13])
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
  expect(tabs.remove).not.toHaveBeenCalled()
})

test('skips the fallback query when the tab lookup rejects after cleanup times out', async () => {
  const delayed = Promise.withResolvers<unknown>()

  tabs.get.mockReturnValue(delayed.promise)
  tabs.query.mockResolvedValue([])
  const close = manager.closeCircleTab(
    555,
    `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
  )

  await vi.advanceTimersByTimeAsync(1100)
  expect(await close).toBe(false)
  delayed.reject(new Error('Late failure'))
  await vi.advanceTimersByTimeAsync(0)
  expect(tabs.query).not.toHaveBeenCalled()
  expect(tabs.remove).not.toHaveBeenCalled()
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

  await advanceUntil(() => finished)
  expect(await clear).toEqual({ ok: true })
  expect(await recoverCircleRuns()).toEqual([])
  expect(tabs.get).toHaveBeenCalledTimes(2)
  delayed.reject(new Error('Late failure'))
  await vi.advanceTimersByTimeAsync(0)
  expect(tabs.query).not.toHaveBeenCalled()
  expect(tabs.remove).not.toHaveBeenCalled()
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
  expect(tabs.remove).not.toHaveBeenCalled()
  expect(await recoverCircleRuns()).toMatchObject([tab])
  tabs.sendMessage.mockImplementation(async (_, message) => message.marker)
  await createCircleManager()(request, sender)
  expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(5)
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
  expect(tabs.remove).not.toHaveBeenCalled()
})

test.each(['legacy', 'renamed'])(
  'continues other avatar lookups while a %s participant has a pending tab',
  async scenario => {
    const pending = {
      tabId: 99,
      url: `https://x.com/old#xtk-circle-profile/${crypto.randomUUID()}`,
    }

    await saveAvatarTab(
      '1',
      scenario === 'legacy' ? pending : { ...pending, peerId: '3' },
    )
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
        { userId: '3', handle: scenario === 'legacy' ? 'Old' : 'renamed' },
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

    expect((await readCircle(query)).ranking[0]?.profile?.handle).toBe(
      'newpeer',
    )
    expect(tabs.remove).not.toHaveBeenCalledWith(pending.tabId)
    const paths = tabs.create.mock.calls
      .filter(([options]) => options.url.includes('#xtk-circle-profile/'))
      .map(([options]) => new URL(options.url).pathname)

    expect(paths).toEqual(['/newpeer', '/newpeer'])
    expect(await recoverCircleRuns()).toMatchObject([pending])
  },
)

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
  tabs.remove.mockImplementation(async id => {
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

test.each(['receiver unavailable', 'removal failed'])(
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
      tabs.remove.mockRejectedValueOnce(new Error('Temporary failure'))
    }

    await createCircleManager()(request, sender)
    expect(tabs.remove).toHaveBeenCalledTimes(
      failure === 'receiver unavailable' ? 0 : 1,
    )
    expect(await recoverCircleRuns()).toMatchObject([tab])
    await createCircleManager()(request, sender)
    expect(tabs.sendMessage).toHaveBeenCalledTimes(2)
    expect(tabs.remove).toHaveBeenCalledTimes(
      failure === 'receiver unavailable' ? 1 : 2,
    )
    expect(tabs.remove).toHaveBeenLastCalledWith(5)
    expect(await recoverCircleRuns()).toEqual([])
  },
)
