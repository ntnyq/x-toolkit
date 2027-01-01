import { afterEach, expect, test, vi } from 'vitest'
import {
  createFollowingManager,
  RELATIONSHIP_JOB_TYPES,
} from '~/entrypoints/background/following'
import { DEFAULT_SYNC_PREFERENCES } from '~/features/relationships/constants/syncPreferences'
import { DEFAULT_UNFOLLOW_PREFERENCES } from '~/features/relationships/constants/unfollow'
import {
  readSyncPages,
  removeSyncProgress,
  saveSyncProgress,
} from '~/features/relationships/services/followingStore'
import type { UnfollowJob } from '~/features/relationships/schemas/batch'
import type { FollowingJob } from '~/features/relationships/schemas/job'

const {
  session,
  tabs,
  save,
  read,
  loadSync,
  loadBatch,
  persistBatch,
  discardBatch,
} = vi.hoisted(() => ({
  session: { get: vi.fn(), set: vi.fn() },
  tabs: {
    onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    sendMessage: vi.fn(),
    remove: vi.fn(),
  },
  read: vi.fn(),
  loadSync: vi.fn(),
  loadBatch: vi.fn(),
  persistBatch: vi.fn(),
  discardBatch: vi.fn(),
  save: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    runtime: {
      id: 'ext',
      getURL: (path: string) => `chrome-extension://ext${path}`,
    },
    storage: { session },
    tabs,
  },
}))
vi.mock('~/features/relationships/services/followingStore', () => ({
  updateSnapshot: save,
  readSnapshots: read,
  readBatch: loadBatch,
  readSyncProgress: loadSync,
  readSyncPages: vi.fn(async () => []),
  saveSyncProgress: vi.fn(),
  removeSyncProgress: vi.fn(async () => undefined),
  saveBatch: persistBatch,
  removeBatch: discardBatch,
}))

const options = {
  id: 'ext',
  tab: { id: 1 },
  frameId: 0,
  url: 'chrome-extension://ext/options.html#relationships',
}
const popup = { id: 'ext', url: 'chrome-extension://ext/popup.html' }
const start = {
  type: 'start-following-sync',
  preferences: DEFAULT_SYNC_PREFERENCES,
}
const viewer = { viewerId: '1', handle: 'owner' }

function latest(): FollowingJob {
  return session.set.mock.calls.at(-1)?.[0]?.followingSyncJob
}

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

test('routes sync controls to the job manager and leaves page reads to content scripts', () => {
  expect(RELATIONSHIP_JOB_TYPES.has('pause-following-sync')).toBe(true)
  expect(RELATIONSHIP_JOB_TYPES.has('resume-following-sync')).toBe(true)
  expect(RELATIONSHIP_JOB_TYPES.has('stop-following-sync')).toBe(true)
  expect(RELATIONSHIP_JOB_TYPES.has('read-following')).toBe(false)
})

test('only settings starts a single scan and the popup can cancel only the current run', async () => {
  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  tabs.create.mockResolvedValue({ id: 2 })
  tabs.get.mockResolvedValue({})
  tabs.sendMessage.mockResolvedValue(null)
  const handle = createFollowingManager()

  expect(await handle(start, popup)).toBe(false)
  expect(await handle(start, { ...options, tab: { incognito: true } })).toBe(
    false,
  )
  expect(await handle({ ...start, preferences: {} }, options)).toEqual({
    ok: false,
    error: 'invalid',
  })
  const privacy = {
    ...options,
    url: 'chrome-extension://ext/options.html?privacy=1#relationships',
  }

  expect(await handle(start, { ...privacy, frameId: 1 })).toBe(false)
  expect(
    await handle(start, {
      ...privacy,
      url: privacy.url.replace('privacy=1', 'privacy=2'),
    }),
  ).toBe(false)
  const accepted = await handle(start, privacy)

  expect(accepted).toEqual({ ok: true, jobId: latest().id })
  const other = {
    ...start,
    preferences: { ...start.preferences, intervalMs: 800 },
  }

  expect(
    await Promise.all([
      handle(start, options),
      handle(other, { ...options, tab: { id: 9 } }),
    ]),
  ).toEqual([
    { ok: false, error: 'busy' },
    { ok: false, error: 'busy' },
  ])
  expect(latest().preferences).toEqual(start.preferences)
  await vi.waitFor(() => expect(latest()?.stage?.tabId).toBe(2))
  expect(tabs.create).toHaveBeenCalledTimes(1)
  const type = 'stop-following-sync'

  expect(await handle({ type, id: crypto.randomUUID() }, popup)).toBe(false)
  const cleanup = Promise.withResolvers<void>()

  vi.mocked(removeSyncProgress).mockReturnValueOnce(cleanup.promise)
  const cancelled = vi.fn()
  const stopping = handle({ type, id: latest().id }, popup).then(cancelled)

  await vi.waitFor(() =>
    expect(removeSyncProgress).toHaveBeenCalledWith(latest().id),
  )
  expect(cancelled).not.toHaveBeenCalled()
  cleanup.resolve()
  await stopping
  expect(cancelled).toHaveBeenCalledWith(true)
  expect(latest().state).toBe('cancelled')
  expect(save).not.toHaveBeenCalled()
})

test.each(['timeout', 'network'])(
  'a %s retains verified pages across repeated interruptions and manual resume',
  async reason => {
    vi.useFakeTimers()
    session.get.mockResolvedValue({})
    session.set.mockResolvedValue(undefined)
    const page = {
      kind: 'page' as const,
      id: '1',
      members: [{ id: '2', handle: 'other', status: 'outgoing' as const }],
      end: false,
      next: 'saved',
    }
    const stalled = Promise.withResolvers<unknown>()

    tabs.create.mockResolvedValue({ id: 2 })
    tabs.get.mockResolvedValue({})
    tabs.update.mockResolvedValue({ id: 2 })
    tabs.sendMessage
      .mockResolvedValueOnce({ viewer })
      .mockResolvedValueOnce({ viewer, total: 2 })
      .mockResolvedValueOnce({
        viewer,
        pages: reason === 'timeout' ? [page] : [page, { kind: 'network' }],
      })
      .mockReturnValue(stalled.promise)
    const handle = createFollowingManager()

    await handle(
      { ...start, preferences: { ...start.preferences, autoClose: false } },
      options,
    )
    const id = latest().id

    await vi.advanceTimersByTimeAsync(31_000)
    expect(latest()).toMatchObject({
      id,
      count: 1,
      total: 2,
      state: 'paused',
      pauseReason: reason,
    })
    expect(saveSyncProgress).toHaveBeenCalledWith(
      expect.objectContaining({ count: 1 }),
      [page],
    )
    expect(saveSyncProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ pauseReason: reason, state: 'paused' }),
    )
    expect(save).not.toHaveBeenCalled()
    expect(removeSyncProgress).not.toHaveBeenCalled()
    stalled.resolve(null)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tabs.create).toHaveBeenCalledTimes(1)
    vi.mocked(readSyncPages).mockResolvedValue([page])
    vi.stubGlobal('navigator', { onLine: false })
    expect(await handle({ type: 'resume-following-sync', id }, popup)).toBe(
      true,
    )
    await vi.advanceTimersByTimeAsync(1)
    expect(latest()).toMatchObject({
      id,
      state: 'paused',
      count: 1,
      pauseReason: 'network',
    })
    expect(removeSyncProgress).not.toHaveBeenCalled()
    vi.stubGlobal('navigator', {
      onLine: true,
      locks: {
        request(_key: string, _options: unknown, commit: () => Promise<void>) {
          return commit()
        },
      },
    })
    tabs.sendMessage
      .mockResolvedValueOnce({ viewer })
      .mockResolvedValueOnce({ viewer, total: 2 })
      .mockResolvedValueOnce({ viewer, pages: [page] })
      .mockResolvedValueOnce({
        viewer,
        pages: [
          {
            kind: 'page',
            id: '1',
            cursor: 'saved',
            end: true,
            members: [{ id: '3', handle: 'last', status: 'mutual' }],
          },
        ],
      })
    expect(await handle({ type: 'resume-following-sync', id }, options)).toBe(
      true,
    )
    await vi.advanceTimersByTimeAsync(1000)
    expect(latest()).toMatchObject({ id, state: 'completed', count: 2 })
    expect(latest().pauseReason).toBeUndefined()
    expect(save).toHaveBeenCalledTimes(1)
    expect(removeSyncProgress).toHaveBeenCalledWith(id)
  },
)

test('pausing waits for the current page write and resumes from the other view', async () => {
  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  const page = {
    kind: 'page',
    id: '1',
    members: [{ id: '2', handle: 'other', status: 'outgoing' }],
    end: false,
    next: 'saved',
  } as const
  const writing = Promise.withResolvers<void>()

  vi.mocked(saveSyncProgress).mockImplementation(async (_, pages) => {
    if (pages?.length) {
      await writing.promise
    }
  })
  tabs.create.mockResolvedValue({ id: 2 })
  tabs.get.mockResolvedValue({})
  tabs.update.mockResolvedValue({ id: 2 })
  tabs.sendMessage
    .mockResolvedValueOnce({ viewer })
    .mockResolvedValueOnce({ viewer, total: 2 })
    .mockResolvedValueOnce({ viewer, pages: [page] })
    .mockResolvedValue(false)
  const handle = createFollowingManager()

  await handle(start, options)
  const id = latest().id
  const pause = { type: 'pause-following-sync', id }

  await vi.waitFor(() =>
    expect(saveSyncProgress).toHaveBeenCalledWith(
      expect.objectContaining({ count: 1 }),
      [page],
    ),
  )
  expect(await handle({ ...pause, id: crypto.randomUUID() }, popup)).toBe(false)
  expect(await handle({ ...pause, extra: true }, options)).toBe(false)
  expect(await handle(pause, { ...popup, id: 'other' })).toBe(false)
  const pending = handle(pause, popup)

  expect(await handle(pause, options)).toBe(false)
  expect(latest().state).toBe('running')
  writing.resolve()
  expect(await pending).toBe(true)
  expect(latest()).toMatchObject({
    id,
    state: 'paused',
    count: 1,
    total: 2,
    viewer,
  })
  expect(latest().elapsedMs).toBeGreaterThanOrEqual(0)
  expect(saveSyncProgress).toHaveBeenLastCalledWith(
    expect.objectContaining({ state: 'paused', count: 1 }),
  )
  expect(removeSyncProgress).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(await handle(start, options)).toEqual({ ok: false, error: 'busy' })
  expect(await handle(pause, popup)).toBe(false)
  vi.mocked(readSyncPages).mockResolvedValue([
    { ...page, members: [...page.members] },
  ])
  expect(await handle({ type: 'resume-following-sync', id }, options)).toBe(
    true,
  )
  await vi.waitFor(() => expect(latest().state).toBe('running'))
  expect(latest()).toMatchObject({ id, count: 1, total: 2 })
  expect(readSyncPages).toHaveBeenCalledWith(id)
  expect(await handle({ type: 'stop-following-sync', id }, popup)).toBe(true)
  expect(removeSyncProgress).toHaveBeenCalledWith(id)
})

test('settings can pause before the profile count is known and continue from the popup', async () => {
  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  tabs.create.mockResolvedValue({ id: 2 })
  tabs.get.mockResolvedValue({})
  tabs.update.mockResolvedValue({ id: 2 })
  tabs.sendMessage.mockResolvedValueOnce({ viewer }).mockResolvedValue(null)
  const handle = createFollowingManager()

  await handle(start, options)
  const id = latest().id

  await vi.waitFor(() => expect(latest().viewer).toEqual(viewer))
  expect(await handle({ type: 'pause-following-sync', id }, options)).toBe(true)
  expect(latest()).toMatchObject({ state: 'paused', count: 0, total: 0 })
  tabs.sendMessage
    .mockResolvedValueOnce({ viewer })
    .mockResolvedValueOnce({ viewer, total: 5 })
  expect(await handle({ type: 'resume-following-sync', id }, popup)).toBe(true)
  await vi.waitFor(() => expect(latest().total).toBe(5))
  expect(latest()).toMatchObject({ id, state: 'running', count: 0 })
  expect(await handle({ type: 'pause-following-sync', id }, popup)).toBe(true)
  expect(await handle({ type: 'stop-following-sync', id }, options)).toBe(true)
  expect(latest().state).toBe('cancelled')
  expect(removeSyncProgress).toHaveBeenCalledWith(id)
})

test.each([{}, { url: 'https://x.com/owner/following#xtk-following' }])(
  'worker restart verifies the original tab with metadata %j before committing',
  async tab => {
    const job = {
      id: crypto.randomUUID(),
      preferences: DEFAULT_SYNC_PREFERENCES,
      state: 'running',
      count: 0,
      total: 0,
      viewer,
      startedAt: 1,
      stage: { tabId: 2, path: '/owner/following', warnAt: 1 },
    }

    loadSync.mockResolvedValue({ ...job, stage: undefined })
    session.get.mockResolvedValue({ followingSyncJob: job })
    session.set.mockResolvedValue(undefined)
    tabs.get.mockResolvedValueOnce(tab).mockResolvedValue({})
    tabs.update.mockResolvedValue({ id: 2 })
    tabs.sendMessage
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({ viewer })
      .mockResolvedValueOnce({ viewer, total: 0 })
      .mockResolvedValue(false)
    vi.stubGlobal('navigator', {
      locks: {
        request(_key: string, _options: unknown, commit: () => Promise<void>) {
          return commit()
        },
      },
    })
    const handle = createFollowingManager()

    await vi.waitFor(() => expect(latest()?.state).toBe('paused'))
    expect(tabs.update).not.toHaveBeenCalled()
    expect(
      await handle({ type: 'resume-following-sync', id: job.id }, popup),
    ).toBe(true)
    await vi.waitFor(() => expect(latest()?.state).toBe('completed'))
    expect(tabs.create).not.toHaveBeenCalled()
    expect(tabs.sendMessage).toHaveBeenNthCalledWith(
      1,
      2,
      expect.objectContaining({ path: '/owner/following' }),
      { frameId: 0 },
    )
    expect(tabs.update).toHaveBeenCalledWith(2, {
      url: 'https://x.com/home#xtk-following',
    })
    expect(save).toHaveBeenCalledWith(
      '1',
      expect.objectContaining({ members: [] }),
    )
    expect(latest().count).toBe(0)
  },
)

test('a session without a durable checkpoint cannot recover or save a partial list', async () => {
  session.get.mockResolvedValue({
    followingSyncJob: {
      id: crypto.randomUUID(),
      preferences: DEFAULT_SYNC_PREFERENCES,
      state: 'running',
      count: 5,
      total: 10,
      viewer,
      startedAt: 1,
      stage: { tabId: 2, path: '/owner/following', warnAt: 1 },
    },
  })
  session.set.mockResolvedValue(undefined)
  tabs.get.mockRejectedValue(new Error('closed'))
  createFollowingManager()
  await vi.waitFor(() => expect(latest()?.state).toBe('failed'))
  expect(tabs.create).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

const batchRequest = {
  type: 'start-unfollow-batch',
  viewer,
  at: 100,
  targets: [{ id: '2', handle: 'other' }],
  preferences: DEFAULT_UNFOLLOW_PREFERENCES,
  syncPreferences: DEFAULT_SYNC_PREFERENCES,
}

function latestBatch(): UnfollowJob {
  return session.set.mock.calls.at(-1)?.[0]?.unfollowJob
}

test.each(['failed', 'unconfirmed', 'limited', 'skipped', 'all', 'selected'])(
  'history retries for %s reject stale attempts and check live relationships before submitting',
  async outcome => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const all = outcome === 'all' || outcome === 'selected'
    const targets = (all ? ['2', '3', '4', '5'] : ['2', '3']).map(id => ({
      id,
      handle: `user${id}`,
    }))
    const operations = targets.map((target, index) => ({
      ...target,
      at: 101,
      token: crypto.randomUUID(),
      outcome: all
        ? ['failed', 'unconfirmed', 'limited', 'skipped'][index]
        : outcome,
    }))
    const retryTokens = operations.map(item => item.token)
    const command = {
      ...batchRequest,
      targets,
      retryTokens,
      ...(outcome === 'all' ? { retryAll: true } : {}),
      ...(outcome === 'selected' ? { retrySelected: true } : {}),
      preferences: {
        ...DEFAULT_UNFOLLOW_PREFERENCES,
        autoSync: false,
        limit: 2,
      },
    }

    session.get.mockResolvedValue({})
    session.set.mockResolvedValue(undefined)
    read.mockResolvedValue([
      {
        ...viewer,
        at: 100,
        allowed: [],
        members: [
          ...targets,
          ...(outcome === 'selected' ? [{ id: '6', handle: 'user6' }] : []),
        ].map(target => ({
          ...target,
          status: 'outgoing',
        })),
        operations: [
          ...operations,
          ...(outcome === 'selected'
            ? [
                {
                  id: '6',
                  handle: 'user6',
                  token: crypto.randomUUID(),
                  outcome: 'failed',
                  at: 101,
                },
              ]
            : []),
          { ...operations[0], token: crypto.randomUUID(), outcome: 'limited' },
        ],
      },
    ])
    vi.stubGlobal('navigator', {
      locks: {
        request(...args: unknown[]) {
          return (args.at(-1) as (lock: object) => Promise<unknown>)({})
        },
      },
    })
    tabs.create.mockResolvedValue({ id: 2 })
    tabs.get.mockResolvedValue({})
    tabs.remove.mockResolvedValue(undefined)
    const commits: string[] = []

    tabs.sendMessage.mockImplementation(async (_tab, { id, phase }) => {
      if (phase === 'prepare') {
        return id === '2' || id === '5' ? 'skipped' : 'ready'
      }

      if (phase === 'commit') {
        commits.push(id)

        return 'wait'
      }

      return phase === 'result' ? 'success' : true
    })
    const handle = createFollowingManager()

    expect(await handle(command, popup)).toBe(false)
    expect(
      await handle(
        { ...command, retryAll: true, retrySelected: true },
        options,
      ),
    ).toBe(false)
    expect(
      await handle(
        {
          ...command,
          retryAll: undefined,
          retrySelected: true,
          retryTokens: undefined,
        },
        options,
      ),
    ).toBe(false)

    expect(
      await handle(
        {
          ...command,
          retryAll: undefined,
          retrySelected: undefined,
          preferences: { ...command.preferences, limit: 1 },
        },
        options,
      ),
    ).toBe(false)
    expect(
      await handle(
        {
          ...command,
          retryAll: true,
          targets: targets.slice(0, 1),
          retryTokens: retryTokens.slice(0, 1),
        },
        options,
      ),
    ).toBe(false)
    expect(
      await handle(
        {
          ...command,
          retryAll: true,
          targets: [...targets, targets[0]],
          retryTokens: [...retryTokens, retryTokens[0]],
        },
        options,
      ),
    ).toBe(false)

    expect(
      await handle(
        { ...command, retryTokens: retryTokens.toReversed() },
        options,
      ),
    ).toBe(false)
    expect(
      await handle({ ...command, retryTokens: [crypto.randomUUID()] }, options),
    ).toBe(false)
    expect(tabs.create).not.toHaveBeenCalled()
    expect(await handle(command, options)).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)

    expect(tabs.create).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5000)

    expect(tabs.create).toHaveBeenCalledTimes(targets.length)
    expect(commits).toEqual(all ? ['3', '4'] : ['3'])
    expect(latestBatch()).toMatchObject({
      isFinished: true,
      outcomes: all
        ? ['skipped', 'success', 'success', 'skipped']
        : ['skipped', 'success'],
    })
  },
)

test('both controls resume a disconnected batch and skip users no longer followed', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  const targets = ['2', '3', '4'].map(id => ({
    id,
    handle: `demo_${id}`,
  }))
  const commits: string[] = []
  let interrupted = false

  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  read.mockResolvedValue([
    {
      ...viewer,
      at: 100,
      allowed: [],
      members: targets.map(target => ({
        ...target,
        status: 'outgoing',
      })),
    },
  ])
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request(...args: unknown[]) {
        return (args.at(-1) as (lock: object) => Promise<unknown>)({})
      },
    },
  })
  tabs.create.mockResolvedValue({ id: 2 })
  tabs.get.mockResolvedValue({})
  tabs.remove.mockResolvedValue(undefined)
  tabs.sendMessage.mockImplementation(async (_tab, { phase, id }) => {
    if (phase === 'prepare') {
      if (id === '3' && commits.includes(id)) {
        return 'skipped'
      }

      if (id === '3' && !interrupted) {
        interrupted = true

        return 'network'
      }

      return 'ready'
    }

    if (phase === 'commit') {
      commits.push(id)

      return 'wait'
    }

    if (phase === 'result') {
      return id === '3' ? 'network' : 'success'
    }

    return true
  })
  const handle = createFollowingManager()
  const preferences = {
    ...DEFAULT_UNFOLLOW_PREFERENCES,
    autoSync: false,
    intervalSeconds: 1,
  }

  expect(await handle({ ...batchRequest, targets, preferences }, options)).toBe(
    true,
  )
  await vi.advanceTimersByTimeAsync(5000)
  expect(latestBatch()).toMatchObject({
    isPaused: true,
    pauseReason: 'network',
    outcomes: ['success'],
  })
  const resume = {
    type: 'control-unfollow-batch',
    id: latestBatch().id,
    action: 'resume',
  }

  await Promise.all([handle(resume, popup), handle(resume, options)])
  await vi.advanceTimersByTimeAsync(5000)
  expect(latestBatch()).toMatchObject({
    isPaused: true,
    pauseReason: 'network',
    outcomes: ['success', 'unconfirmed'],
  })
  expect(discardBatch).not.toHaveBeenCalled()
  expect(commits).toEqual(['2', '3'])
  expect(await handle(resume, options)).toBe(true)
  await vi.advanceTimersByTimeAsync(5000)
  expect(latestBatch()).toMatchObject({
    isFinished: true,
    stopped: false,
    outcomes: ['success', 'skipped', 'success'],
  })
  expect(commits).toEqual(['2', '3', '4'])
  expect(discardBatch).toHaveBeenCalledExactlyOnceWith(resume.id)
})

test('settings alone can confirm a batch and the popup controls only that batch', async () => {
  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  read.mockResolvedValue([
    {
      ...viewer,
      at: 100,
      allowed: [],
      members: [{ id: '2', handle: 'other', status: 'outgoing' }],
    },
  ])
  vi.stubGlobal('navigator', {
    locks: {
      request(
        _key: string,
        _opts: unknown,
        execute: (lock: object) => Promise<boolean>,
      ) {
        return execute({})
      },
    },
  })
  tabs.create.mockResolvedValue({ id: 2 })
  tabs.get.mockResolvedValue({})
  tabs.sendMessage.mockResolvedValue(true)
  tabs.remove.mockResolvedValue(undefined)
  const handle = createFollowingManager()

  expect(await handle(batchRequest, popup)).toBe(false)
  expect(await handle(batchRequest, { ...options, frameId: 1 })).toBe(false)
  expect(
    await handle(
      {
        ...batchRequest,
        targets: [...batchRequest.targets, ...batchRequest.targets],
      },
      options,
    ),
  ).toBe(false)
  expect(await handle(batchRequest, options)).toBe(true)
  expect(await handle(batchRequest, options)).toBe(false)
  expect(await handle(start, options)).toEqual({ ok: false, error: 'busy' })
  await vi.waitFor(() => expect(tabs.create).toHaveBeenCalledOnce())
  const control = {
    type: 'control-unfollow-batch',
    id: latestBatch().id,
    action: 'pause',
  }

  expect(await handle({ ...control, id: crypto.randomUUID() }, popup)).toBe(
    false,
  )
  expect(await handle(control, popup)).toBe(true)
  await vi.waitFor(() => expect(latestBatch().isPaused).toBe(true))
  expect(await handle({ ...control, action: 'resume' }, options)).toBe(true)
  await vi.waitFor(() => expect(latestBatch().isPaused).toBe(false))
  expect(await handle({ ...control, action: 'cancel' }, popup)).toBe(true)
  await vi.waitFor(() =>
    expect(latestBatch()).toMatchObject({ isFinished: true, stopped: true }),
  )
  expect(save).not.toHaveBeenCalled()
  expect(tabs.create).toHaveBeenCalledTimes(1)
})

test('worker restart records an interrupted batch without replaying a native request', async () => {
  const job = {
    id: crypto.randomUUID(),
    viewer,
    targets: batchRequest.targets,
    outcomes: [],
    isPaused: true,
    isFinished: false,
    stopped: false,
    isLimited: false,
    isCancelling: false,
    countdown: 0,
  }

  session.get.mockResolvedValue({ unfollowJob: job })
  session.set.mockResolvedValue(undefined)
  const handle = createFollowingManager()

  expect(
    await handle(
      { type: 'control-unfollow-batch', action: 'resume', id: job.id },
      popup,
    ),
  ).toBe(false)
  expect(latestBatch()).toMatchObject({ isFinished: true, stopped: true })
  expect(tabs.create).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

test('a stale confirmation stops before opening a profile', async () => {
  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  read.mockResolvedValue([{ ...viewer, at: 101 }])
  const handle = createFollowingManager()

  await handle(batchRequest, options)
  await vi.waitFor(() =>
    expect(latestBatch()).toMatchObject({ isFinished: true, stopped: true }),
  )
  expect(tabs.create).not.toHaveBeenCalled()
})

test('recovered batches wait for manual resume and the remaining interval before opening the next profile', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
  const targets = [
    { id: '2', handle: 'first' },
    { id: '3', handle: 'uncertain' },
    { id: '4', handle: 'remaining' },
  ]
  const id = crypto.randomUUID()

  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  loadBatch.mockResolvedValue({
    id,
    command: { ...batchRequest, targets },
    nextAllowedAt: Date.now() + 1500,
    outcomes: ['success', 'unconfirmed'],
  })
  read.mockResolvedValue([
    {
      ...viewer,
      at: 100,
      allowed: [],
      members: targets.map(target => ({
        ...target,
        status: 'outgoing',
      })),
    },
  ])
  vi.stubGlobal('navigator', {
    locks: {
      request(
        _key: string,
        _opts: unknown,
        run: (lock: object) => Promise<boolean>,
      ) {
        return run({})
      },
    },
  })
  tabs.create.mockResolvedValue({ id: 2 })
  tabs.get.mockResolvedValue({})
  tabs.sendMessage.mockResolvedValue(true)
  tabs.remove.mockResolvedValue(undefined)
  const handle = createFollowingManager()

  expect(await handle({ type: 'restore-unfollow-batch' }, popup)).toBe(true)
  expect(latestBatch()).toMatchObject({
    isPaused: true,
    isRestored: true,
    outcomes: ['success', 'unconfirmed'],
  })
  expect(tabs.create).not.toHaveBeenCalled()
  expect(await handle(start, options)).toEqual({ ok: false, error: 'busy' })
  const control = { type: 'control-unfollow-batch', id, action: 'resume' }

  await Promise.all([handle(control, popup), handle(control, options)])
  await vi.advanceTimersByTimeAsync(1499)
  expect(tabs.create).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await vi.waitFor(() => expect(tabs.create).toHaveBeenCalledTimes(1))
  expect(tabs.create).toHaveBeenCalledWith({
    url: expect.stringContaining('/uncertain#xtk-unfollow-'),
    active: false,
  })
  await handle({ ...control, action: 'cancel' }, popup)
  expect(discardBatch).toHaveBeenCalledWith(id)
  await vi.advanceTimersByTimeAsync(400)
  await vi.waitFor(() => expect(latestBatch().isFinished).toBe(true))
  expect(tabs.create).toHaveBeenCalledTimes(1)
})

test('cancelling a restored queue removes it before any profile opens', async () => {
  const id = crypto.randomUUID()

  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  loadBatch.mockResolvedValue({ id, command: batchRequest, outcomes: [] })
  read.mockResolvedValue([{ ...viewer, at: 100 }])
  const handle = createFollowingManager()

  expect(
    await handle(
      { type: 'control-unfollow-batch', id, action: 'cancel' },
      popup,
    ),
  ).toBe(true)
  expect(discardBatch).toHaveBeenCalledWith(id)
  expect(latestBatch()).toMatchObject({ isFinished: true, stopped: true })
  expect(tabs.create).not.toHaveBeenCalled()
})

test('a browser restart exposes paused progress without opening X and cancellation discards the checkpoint', async () => {
  const job = {
    id: crypto.randomUUID(),
    preferences: DEFAULT_SYNC_PREFERENCES,
    state: 'running',
    count: 5,
    total: 10,
    viewer,
    startedAt: 1,
  }

  loadSync.mockResolvedValue(job)
  session.get.mockResolvedValue({})
  session.set.mockResolvedValue(undefined)
  const handle = createFollowingManager()

  expect(await handle({ type: 'restore-unfollow-batch' }, popup)).toBe(true)
  expect(latest()).toMatchObject({ state: 'paused', count: 5, total: 10 })
  expect(await handle(start, options)).toEqual({ ok: false, error: 'busy' })
  expect(
    await handle(
      { type: 'resume-following-sync', id: crypto.randomUUID() },
      popup,
    ),
  ).toBe(false)
  expect(await handle({ type: 'stop-following-sync', id: job.id }, popup)).toBe(
    true,
  )
  expect(latest().state).toBe('cancelled')
  expect(removeSyncProgress).toHaveBeenCalledWith(job.id)
  expect(tabs.create).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

test('rejects a failed initial progress write before opening a sync tab', async () => {
  session.get.mockResolvedValue({})
  session.set
    .mockRejectedValueOnce(new Error('storage'))
    .mockResolvedValue(undefined)
  const handle = createFollowingManager()

  expect(await handle(start, options)).toEqual({ ok: false, error: 'storage' })
  expect(tabs.create).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(latest().state).toBe('failed'))
})
