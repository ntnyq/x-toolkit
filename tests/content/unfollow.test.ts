import { afterEach, expect, test, vi } from 'vitest'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { RELATIONSHIP_DIRECTIONS } from '~/features/relationships/constants/directory'
import {
  UNFOLLOW_OUTCOMES,
  UNFOLLOW_PHASES,
  UNFOLLOW_RESULTS,
  UNFOLLOW_SIGNALS,
} from '~/features/relationships/constants/following'
import { RELATIONSHIP_MESSAGES } from '~/features/relationships/constants/messages'
import { DEFAULT_SYNC_PREFERENCES } from '~/features/relationships/constants/syncPreferences'
import { DEFAULT_UNFOLLOW_PREFERENCES } from '~/features/relationships/constants/unfollow'
import {
  readBatch,
  readSnapshots,
  removeBatch,
  saveBatch,
  updateSnapshot,
} from '~/features/relationships/services/followingStore'
import {
  canUnfollow,
  getRetryableUnfollows,
  runUnfollow,
} from '~/features/relationships/services/runUnfollow'
import {
  filterUnfollowHistory,
  getUnfollowEvidence,
} from '~/features/relationships/utils/unfollow'
import { observeUnfollow } from '~/features/relationships/utils/unfollowBridge'
import { createContentScriptContext } from '../helpers/contentScript'
import 'fake-indexeddb/auto'
import type { FollowingSnapshot } from '~/features/relationships/types/following'

const tabs = vi.hoisted(() => ({
  onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
  create: vi.fn(),
  get: vi.fn(),
  sendMessage: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { tabs },
}))

const account: FollowingSnapshot = {
  viewerId: '1',
  handle: 'owner',
  at: 1,
  allowed: [],
  members: Array.from(
    { length: DEFAULT_UNFOLLOW_PREFERENCES.limit + 1 },
    (_, i) => ({
      id: String(i + 2),
      handle: `user${i + 2}`,
      status: RELATIONSHIP_DIRECTIONS.outgoing,
    }),
  ),
}
const first = account.members[0]!

afterEach(async () => {
  vi.useRealTimers()
  vi.clearAllMocks()
  await updateSnapshot('1', null)
})

test('requires a fresh explicit non-follower relationship for the root user', () => {
  const profile = (following: boolean, followedBy?: boolean) =>
    getUnfollowEvidence(
      '/UserByScreenName',
      {
        data: {
          user: {
            result: {
              rest_id: '2',
              core: { screen_name: 'user2' },
              relationship_perspectives: { following, followed_by: followedBy },
            },
          },
        },
      },
      Date.now(),
    )

  expect(profile(true, false)).toMatchObject({ eligible: true })
  expect(profile(true, true)).toMatchObject({ eligible: false })
  expect(profile(false, false)).toMatchObject({ eligible: false })
  expect(profile(true)).toMatchObject({ eligible: false })
  expect(
    getUnfollowEvidence(
      '/friendships/destroy.json',
      { id_str: '2', screen_name: 'user2', errors: [{}] },
      Date.now(),
    ),
  ).toEqual({ kind: UNFOLLOW_RESULTS.failed })
})

test('rejects renamed, protected, stale or uncertain targets and oversized batches', async () => {
  expect(canUnfollow(account, account, first)).toBe(true)
  expect(canUnfollow(account, { ...account, at: 2 }, first)).toBe(false)
  expect(canUnfollow(account, { ...account, allowed: [first] }, first)).toBe(
    false,
  )
  expect(canUnfollow(account, account, { ...first, handle: 'renamed' })).toBe(
    false,
  )
  expect(
    canUnfollow(
      account,
      {
        ...account,
        members: [{ ...first, status: RELATIONSHIP_DIRECTIONS.unknown }],
      },
      first,
    ),
  ).toBe(false)

  for (const targets of [[], [first, first], account.members]) {
    await expect(
      runUnfollow(
        account,
        targets,
        new AbortController().signal,
        () => false,
        vi.fn(),
      ),
    ).rejects.toThrow('Invalid batch')
  }

  expect(tabs.create).not.toHaveBeenCalled()
})

test('history combines partial handles and exact results before pagination', () => {
  const failed = {
    id: '2',
    handle: 'UserName',
    token: crypto.randomUUID(),
    at: 1,
    outcome: UNFOLLOW_RESULTS.failed,
  }
  const success = {
    ...failed,
    token: crypto.randomUUID(),
    at: 2,
    outcome: UNFOLLOW_RESULTS.success,
  }
  const operations = [
    success,
    ...Array.from({ length: 20 }, () => ({
      ...failed,
      handle: 'other',
      token: crypto.randomUUID(),
    })),
    failed,
  ]

  expect(filterUnfollowHistory(operations, '', ['success'])).toMatchObject({
    total: 22,
    counts: { failed: 21, success: 1, skipped: 0, limited: 0, unconfirmed: 0 },
  })
  expect(filterUnfollowHistory(operations, '@USER', ['limited'])).toMatchObject(
    {
      total: 2,
      counts: { failed: 1, success: 1, limited: 0 },
      matches: [],
    },
  )
  expect(filterUnfollowHistory(operations, ' @sErN ', []).matches).toEqual([
    success,
    failed,
  ])
  expect(
    filterUnfollowHistory(operations, 'user', ['failed', 'success']).matches,
  ).toEqual([success, failed])
  expect(filterUnfollowHistory(operations, 'user', ['failed']).matches).toEqual(
    [failed],
  )
  expect(filterUnfollowHistory(operations, '', ['success']).matches).toEqual([
    success,
  ])
  expect(
    filterUnfollowHistory(operations, 'other', ['success']).matches,
  ).toEqual([])
  expect(getRetryableUnfollows({ ...account, operations })).toEqual([])
})

test('history retries include only the latest visible retryable result for each identity', () => {
  const failure = (id: string) => ({
    id,
    handle: `user${id}`,
    token: crypto.randomUUID(),
    at: 2,
    outcome: UNFOLLOW_RESULTS.failed,
  })
  const latest = failure('2')
  const skipped = { ...failure('3'), outcome: UNFOLLOW_OUTCOMES.skipped }
  const other = { ...failure('6'), outcome: UNFOLLOW_OUTCOMES.unconfirmed }
  const limited = { ...failure('8'), outcome: UNFOLLOW_RESULTS.limited }
  const snapshot = {
    ...account,
    allowed: [account.members[2]!],
    operations: [
      latest,
      skipped,
      failure('2'),
      failure('3'),
      { ...failure('4'), outcome: UNFOLLOW_OUTCOMES.skipped },
      {
        ...failure('5'),
        outcome: UNFOLLOW_OUTCOMES.skipped,
        handle: 'renamed',
      },
      other,
      failure('6'),
      { ...failure('7'), outcome: UNFOLLOW_RESULTS.success },
      { ...failure('7'), outcome: UNFOLLOW_OUTCOMES.skipped },
      { ...failure('7'), outcome: UNFOLLOW_OUTCOMES.unconfirmed },
      { ...failure('7'), outcome: UNFOLLOW_RESULTS.limited },
      limited,
      { ...failure('8'), outcome: UNFOLLOW_RESULTS.limited },
    ],
  }

  expect(getRetryableUnfollows(snapshot, 6)).toEqual([latest, skipped])
  const retryable = getRetryableUnfollows(snapshot)

  expect(retryable).toEqual([latest, skipped, other, limited])
  expect(filterUnfollowHistory(retryable, '', ['failed'])).toEqual({
    total: 4,
    counts: { failed: 1, skipped: 1, limited: 1, unconfirmed: 1, success: 0 },
    matches: [latest],
  })
  expect(filterUnfollowHistory(retryable, '@USER8', [])).toMatchObject({
    total: 1,
    counts: { limited: 1, failed: 0 },
    matches: [limited],
  })
  expect(filterUnfollowHistory(retryable, 'user7', ['limited']).total).toBe(0)
})

async function setup() {
  await updateSnapshot('1', account)
  vi.stubGlobal('navigator', {
    locks: {
      async request(...args: unknown[]) {
        return (args.at(-1) as (lock: object) => Promise<unknown>)({})
      },
    },
  })
  tabs.create.mockResolvedValue({ id: 9 })
  tabs.get.mockResolvedValue({})
  tabs.remove.mockResolvedValue(undefined)
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'Date'],
  }).setTimerTickMode('nextTimerAsync')
}

test('rechecks a concurrent allowlist change before committing', async () => {
  await setup()
  vi.useRealTimers()
  tabs.sendMessage.mockImplementation(async (_, message) => {
    if (message.phase === UNFOLLOW_PHASES.prepare) {
      await updateSnapshot('1', { id: first.id, allow: true })

      return UNFOLLOW_SIGNALS.ready
    }

    return true
  })
  const report = vi.fn()

  await runUnfollow(
    account,
    [first],
    new AbortController().signal,
    () => false,
    report,
  )
  expect(report).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: UNFOLLOW_OUTCOMES.skipped }),
  )
  expect(tabs.sendMessage.mock.calls.map(call => call[1].phase)).toEqual([
    UNFOLLOW_PHASES.prepare,
    UNFOLLOW_PHASES.check,
  ])
})

test('persists each attempt before submitting, stops at a rate limit and keeps history across syncs', async () => {
  await setup()
  vi.useRealTimers()
  const writes: string[] = []
  const pending: string[] = []

  tabs.sendMessage.mockImplementation(async (_, message) => {
    if (message.phase === UNFOLLOW_PHASES.prepare) {
      return UNFOLLOW_SIGNALS.ready
    }

    if (message.phase === UNFOLLOW_PHASES.commit) {
      pending.push((await readSnapshots())[0]!.operations![0]!.outcome)
      writes.push(message.id)

      return UNFOLLOW_SIGNALS.wait
    }

    if (message.phase === UNFOLLOW_PHASES.result) {
      return message.id === '2'
        ? UNFOLLOW_RESULTS.success
        : UNFOLLOW_RESULTS.limited
    }

    return true
  })
  await runUnfollow(
    account,
    account.members.slice(0, 3),
    new AbortController().signal,
    () => false,
    vi.fn(),
    { preferences: { ...DEFAULT_UNFOLLOW_PREFERENCES, intervalSeconds: 1 } },
  )
  expect(writes).toEqual(['2', '3'])
  expect(pending).toEqual([
    UNFOLLOW_OUTCOMES.unconfirmed,
    UNFOLLOW_OUTCOMES.unconfirmed,
  ])
  await updateSnapshot('1', { ...account, at: 2 })
  const latest = (await readSnapshots())[0]!

  expect(latest.operations?.map(item => item.outcome)).toEqual([
    UNFOLLOW_RESULTS.limited,
    UNFOLLOW_RESULTS.success,
  ])
  expect(canUnfollow(latest, latest, first)).toBe(false)
})

test('stopping during preparation prevents the native write and later tabs', async () => {
  await setup()
  const controller = new AbortController()

  tabs.sendMessage.mockImplementation(async (_, message) => {
    if (message.phase === UNFOLLOW_PHASES.prepare) {
      controller.abort()
    }

    return message.phase === UNFOLLOW_PHASES.check
      ? true
      : UNFOLLOW_SIGNALS.ready
  })
  await runUnfollow(
    account,
    account.members.slice(0, 2),
    controller.signal,
    () => false,
    vi.fn(),
  )
  expect(tabs.create).toHaveBeenCalledOnce()
  expect(tabs.sendMessage.mock.calls.map(call => call[1].phase)).toEqual([
    UNFOLLOW_PHASES.prepare,
    UNFOLLOW_PHASES.check,
  ])
  expect((await readSnapshots())[0]?.operations).toBeUndefined()
})

test('binds native confirmation to the viewer, profile, document and reviewed button', () => {
  const token = crypto.randomUUID()
  const viewer = { viewerId: '1', handle: 'owner' }
  const request = {
    type: 'unfollow',
    phase: UNFOLLOW_PHASES.prepare,
    viewer,
    token,
    id: '2',
    handle: 'user2',
  } as const
  const url = new URL(`https://x.com/user2#xtk-unfollow-${token}`)
  const { ctx, events } = createContentScriptContext()
  const page = new EventTarget()

  vi.stubGlobal('window', page)
  vi.stubGlobal('location', url)
  const open = vi.fn()
  const submit = vi.fn()
  let sheet = {
    click: submit,
    closest() {
      return {
        textContent: 'Unfollow @user2?',
      }
    },
  }

  vi.stubGlobal('document', {
    hidden: true,
    querySelectorAll(selector: string) {
      return selector.includes('confirmationSheetConfirm')
        ? open.mock.calls.length
          ? [sheet]
          : []
        : [{ click: open, closest: () => null }]
    },
  })
  const handle = observeUnfollow(ctx)!
  const publish = (evidence: unknown) =>
    events.dispatchEvent(
      Object.assign(new Event('message'), {
        source: page,
        origin: url.origin,
        data: {
          channel: MEDIA_CAPTURE_CHANNEL,
          type: 'unfollow-evidence',
          evidence,
        },
      }),
    )

  expect(handle(request, viewer)).toBe(UNFOLLOW_SIGNALS.wait)
  const profile = { kind: 'profile', id: '2', handle: 'user2' }

  publish({ ...profile, eligible: false, following: false })
  expect(handle(request, viewer)).toBe(UNFOLLOW_OUTCOMES.skipped)
  publish({ ...profile, eligible: false, following: true, followedBy: true })
  expect(handle(request, viewer)).toBe(UNFOLLOW_OUTCOMES.skipped)
  publish({ ...profile, eligible: false })
  expect(handle(request, viewer)).toBe(UNFOLLOW_SIGNALS.wait)
  publish({ ...profile, eligible: true, following: true, followedBy: false })
  expect(handle(request, { ...viewer, viewerId: '4' })).toBe(
    UNFOLLOW_SIGNALS.viewerChanged,
  )
  expect(handle({ ...request, token: crypto.randomUUID() }, viewer)).toBe(
    UNFOLLOW_RESULTS.failed,
  )
  expect(open).not.toHaveBeenCalled()
  expect(handle(request, viewer)).toBe(UNFOLLOW_SIGNALS.wait)
  expect(handle(request, viewer)).toBe(UNFOLLOW_SIGNALS.ready)
  const commit = { ...request, phase: UNFOLLOW_PHASES.commit } as const

  vi.stubGlobal('navigator', { onLine: false })
  expect(handle(commit, viewer)).toBe(UNFOLLOW_SIGNALS.offlineBeforeSubmit)
  expect(submit).not.toHaveBeenCalled()
  vi.stubGlobal('navigator', { onLine: true })
  sheet = { ...sheet }
  expect(handle(commit, viewer)).toBe(UNFOLLOW_RESULTS.failed)
  expect(submit).not.toHaveBeenCalled()
  expect(handle(request, viewer)).toBe(UNFOLLOW_SIGNALS.ready)
  expect(handle(commit, viewer)).toBe(UNFOLLOW_SIGNALS.wait)
  expect(handle(commit, viewer)).toBe(UNFOLLOW_RESULTS.failed)
  expect(submit).toHaveBeenCalledOnce()
  const result = { ...request, phase: UNFOLLOW_PHASES.result } as const

  publish({
    kind: UNFOLLOW_RESULTS.success,
    id: '3',
    handle: 'user3',
    at: Date.now(),
  })
  expect(handle(result, viewer)).toBe(UNFOLLOW_SIGNALS.wait)
  publish({
    kind: UNFOLLOW_RESULTS.success,
    id: '2',
    handle: 'user2',
    at: Date.now(),
  })
  publish({ kind: UNFOLLOW_SIGNALS.network })
  expect(handle(result, viewer)).toBe(UNFOLLOW_RESULTS.success)
})

test('a profile remains detached after the user switches away again', () => {
  const token = crypto.randomUUID()
  const viewer = { viewerId: '1', handle: 'owner' }
  const request = {
    type: 'unfollow',
    viewer,
    token,
    id: '2',
    handle: 'user2',
  } as const
  const { ctx, events } = createContentScriptContext()

  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal(
    'location',
    new URL(`https://x.com/user2#xtk-unfollow-${token}`),
  )
  vi.stubGlobal('document', { hidden: true })
  const handle = observeUnfollow(ctx)!

  Object.assign(document, { hidden: false })
  events.dispatchEvent(new Event('visibilitychange'))
  Object.assign(document, { hidden: true })

  for (const phase of [
    UNFOLLOW_PHASES.prepare,
    UNFOLLOW_PHASES.commit,
    UNFOLLOW_PHASES.check,
  ]) {
    expect(handle({ ...request, phase }, viewer)).toBe(
      UNFOLLOW_SIGNALS.detached,
    )
  }
})

test('interruption before clicking retains the target while confirmation timeouts advance exactly once', async () => {
  await setup()
  let ready = false
  let offline = true
  const commits: string[] = []
  const id = crypto.randomUUID()
  const targets = account.members.slice(0, 3).map(({ id, handle }) => ({
    id,
    handle,
  }))
  const preferences = {
    ...DEFAULT_UNFOLLOW_PREFERENCES,
    loadSeconds: 5,
    resultSeconds: 3,
    intervalSeconds: 1,
  }

  await saveBatch({
    id,
    outcomes: [],
    command: {
      type: RELATIONSHIP_MESSAGES.startBatch,
      viewer: { viewerId: '1', handle: 'owner' },
      at: account.at,
      targets,
      preferences,
      syncPreferences: DEFAULT_SYNC_PREFERENCES,
    },
  })
  tabs.sendMessage.mockImplementation(async (_, message) => {
    if (message.phase === UNFOLLOW_PHASES.prepare) {
      return ready ? UNFOLLOW_SIGNALS.ready : new Promise(() => {})
    }

    if (message.phase === UNFOLLOW_PHASES.commit) {
      if (offline) {
        return UNFOLLOW_SIGNALS.offlineBeforeSubmit
      }

      commits.push(message.id)
    }

    if (message.phase === UNFOLLOW_PHASES.result && message.id !== '2') {
      return UNFOLLOW_RESULTS.success
    }

    return UNFOLLOW_SIGNALS.wait
  })
  const report = vi.fn()
  const resume = async () =>
    runUnfollow(
      (await readSnapshots())[0]!,
      targets.slice((await readBatch())!.outcomes.length),
      new AbortController().signal,
      () => false,
      report,
      { preferences, batchId: id },
    )

  expect(await resume()).toBe('timeout')
  expect((await readBatch())?.outcomes).toEqual([])
  expect(commits).toEqual([])
  ready = true
  expect(await resume()).toBe('network')
  expect((await readBatch())?.outcomes).toEqual([])
  expect(commits).toEqual([])
  offline = false
  expect(await resume()).toBe('timeout')
  expect((await readBatch())?.outcomes).toEqual(['unconfirmed'])
  expect(commits).toEqual(['2'])
  const pending = (await readSnapshots())[0]!

  expect(canUnfollow(pending, pending, first)).toBe(false)
  tabs.sendMessage.mockImplementation(async (_, message) => {
    if (message.phase === 'prepare') {
      return 'ready'
    }

    if (message.phase === 'commit') {
      commits.push(message.id)
    }

    return message.phase === 'result' ? 'success' : 'wait'
  })
  expect(
    await runUnfollow(
      pending,
      targets,
      new AbortController().signal,
      () => false,
      report,
      { preferences, batchId: id, recheckIds: new Set(['2']) },
    ),
  ).toBe(true)
  expect((await readBatch())?.outcomes).toEqual([
    'success',
    'success',
    'success',
  ])
  expect(commits).toEqual(['2', '2', '3', '4'])
  expect(report.mock.calls.map(([entry]) => entry.outcome)).toEqual([
    'unconfirmed',
    'success',
    'success',
    'success',
  ])
})

test.each([
  [UNFOLLOW_RESULTS.failed, true, 2],
  [UNFOLLOW_RESULTS.failed, false, 1],
  [UNFOLLOW_SIGNALS.viewerChanged, true, 1],
] as const)(
  'handles %s with continueOnFailure=%s',
  async (reply, continueOnFailure, count) => {
    await setup()
    tabs.sendMessage.mockResolvedValue(reply)
    await runUnfollow(
      account,
      account.members.slice(0, 2),
      new AbortController().signal,
      () => false,
      vi.fn(),
      {
        preferences: {
          ...DEFAULT_UNFOLLOW_PREFERENCES,
          continueOnFailure,
          intervalSeconds: 1,
        },
      },
    )
    expect(tabs.create).toHaveBeenCalledTimes(count)
  },
)

test('waits for manual resume after a rate limit and advances without retrying', async () => {
  await setup()
  let paused = false
  const visited: string[] = []

  tabs.sendMessage.mockImplementation(async (_, message) => {
    if (message.phase === UNFOLLOW_PHASES.prepare) {
      visited.push(message.id)
    }

    return message.id === '2'
      ? UNFOLLOW_RESULTS.limited
      : UNFOLLOW_RESULTS.failed
  })
  const completed = await runUnfollow(
    account,
    account.members.slice(0, 2),
    new AbortController().signal,
    () => paused,
    vi.fn(),
    {
      preferences: { ...DEFAULT_UNFOLLOW_PREFERENCES, intervalSeconds: 1 },
      onLimited() {
        paused = true
        setTimeout(() => {
          expect(visited).toEqual(['2'])
          paused = false
        }, 1600)
      },
    },
  )

  expect(completed).toBe(true)
  expect(visited).toEqual(['2', '3'])
})

test('enforces the configured batch size and rejects invalid timing preferences before opening tabs', async () => {
  for (const patch of [
    { limit: 1 },
    { limit: 501 },
    { intervalSeconds: 0 },
    { loadSeconds: 4 },
    { resultSeconds: 2 },
    { limit: 1.5 },
  ]) {
    await expect(
      runUnfollow(
        account,
        account.members.slice(0, 2),
        new AbortController().signal,
        () => false,
        vi.fn(),
        { preferences: { ...DEFAULT_UNFOLLOW_PREFERENCES, ...patch } },
      ),
    ).rejects.toThrow()
  }

  expect(tabs.create).not.toHaveBeenCalled()
})

test('the checkpoint advances with pending writes, replaces outcomes and clears with the account', async () => {
  await updateSnapshot('1', account)
  const id = crypto.randomUUID()
  const targets = account.members.slice(0, 3).map(({ id, handle }) => ({
    id,
    handle,
  }))
  const command = {
    type: RELATIONSHIP_MESSAGES.startBatch,
    viewer: { viewerId: '1', handle: 'owner' },
    at: account.at,
    targets,
    preferences: DEFAULT_UNFOLLOW_PREFERENCES,
    syncPreferences: DEFAULT_SYNC_PREFERENCES,
  } as const

  await saveBatch({ id, command, outcomes: [] })
  const attempt = {
    ...targets[0]!,
    token: crypto.randomUUID(),
    at: 2,
    outcome: UNFOLLOW_OUTCOMES.unconfirmed,
  }

  vi.useFakeTimers({ toFake: ['Date'] })
  await updateSnapshot('1', attempt, id)
  expect((await readBatch())?.nextAllowedAt).toBe(Date.now() + 2000)
  vi.setSystemTime(Date.now() + 800)
  expect((await readBatch())?.outcomes).toEqual(['unconfirmed'])
  await updateSnapshot(
    '1',
    { ...attempt, outcome: UNFOLLOW_RESULTS.success },
    id,
  )
  expect((await readBatch())?.nextAllowedAt).toBe(Date.now() + 2000)
  await updateSnapshot(
    '1',
    { ...attempt, ...targets[1]!, token: crypto.randomUUID() },
    id,
  )
  expect((await readBatch())?.outcomes).toEqual(['success', 'unconfirmed'])
  await removeBatch(crypto.randomUUID())
  expect((await readBatch())?.id).toBe(id)
  await updateSnapshot('1', null)
  expect(await readBatch()).toBeUndefined()
})

test.each(['prepare', 'commit', 'cleanup'])(
  'stops the queue on takeover at %s and preserves submitted outcomes',
  async phase => {
    await setup()
    let active = phase === 'prepare'

    tabs.get.mockImplementation(async () => ({
      active,
    }))
    tabs.sendMessage.mockImplementation(async (_, message) => {
      if (message.phase === UNFOLLOW_PHASES.prepare) {
        active = phase === 'commit'

        return UNFOLLOW_SIGNALS.ready
      }

      if (message.phase === UNFOLLOW_PHASES.commit) {
        active = true

        return UNFOLLOW_SIGNALS.wait
      }

      return message.phase === UNFOLLOW_PHASES.result
        ? UNFOLLOW_RESULTS.success
        : true
    })

    const report = vi.fn()

    expect(
      await runUnfollow(
        account,
        account.members.slice(0, 2),
        new AbortController().signal,
        () => false,
        report,
      ),
    ).toBe(false)
    expect(tabs.create).toHaveBeenCalledOnce()
    expect(tabs.remove).not.toHaveBeenCalled()
    expect(
      tabs.sendMessage.mock.calls.filter(
        ([, message]) => message.phase === UNFOLLOW_PHASES.commit,
      ),
    ).toHaveLength(phase === 'cleanup' ? 1 : 0)

    expect(report.mock.calls.map(([entry]) => entry.outcome)).toEqual(
      phase === 'cleanup' ? [UNFOLLOW_RESULTS.success] : [],
    )
  },
)

test('stops after the user closes a confirmed profile between the final check and removal', async () => {
  await setup()
  const report = vi.fn()

  tabs.sendMessage.mockImplementation(async (_, { phase }) => {
    if (phase === UNFOLLOW_PHASES.prepare) {
      return UNFOLLOW_SIGNALS.ready
    }

    if (phase === UNFOLLOW_PHASES.commit) {
      return UNFOLLOW_SIGNALS.wait
    }

    return phase === UNFOLLOW_PHASES.result ? UNFOLLOW_RESULTS.success : true
  })
  tabs.remove.mockRejectedValueOnce(new Error('No tab with id: 9'))

  const completed = await runUnfollow(
    account,
    account.members.slice(0, 2),
    new AbortController().signal,
    () => false,
    report,
  )

  expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(9)
  expect(tabs.create).toHaveBeenCalledOnce()
  expect(completed).toBe(false)
  expect(report).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: '2', outcome: UNFOLLOW_RESULTS.success }),
  )
  expect((await readSnapshots())[0]?.operations).toMatchObject([
    { id: '2', outcome: UNFOLLOW_RESULTS.success },
  ])
})

test.each(['activated then closed', 'closed', 'activated then hidden'])(
  'stops after a submitted profile is %s and keeps the available outcome',
  async scenario => {
    await setup()
    let closed = false
    const report = vi.fn()
    const commits: string[] = []

    tabs.get.mockImplementation(async () => {
      if (closed) {
        throw new Error('Tab closed')
      }

      return {
        active: false,
      }
    })
    tabs.sendMessage.mockImplementation(async (_, message) => {
      if (closed) {
        throw new Error('Document gone')
      }

      if (message.phase === UNFOLLOW_PHASES.prepare) {
        return UNFOLLOW_SIGNALS.ready
      }

      if (message.phase === UNFOLLOW_PHASES.commit) {
        commits.push(message.id)

        if (scenario !== 'closed') {
          tabs.onActivated.addListener.mock.calls.at(-1)?.[0]({ tabId: 9 })
        }

        closed = scenario !== 'activated then hidden'

        return UNFOLLOW_SIGNALS.wait
      }

      return message.phase === UNFOLLOW_PHASES.result
        ? UNFOLLOW_RESULTS.success
        : true
    })

    const completed = await runUnfollow(
      account,
      account.members.slice(0, 2),
      new AbortController().signal,
      () => false,
      report,
    )

    expect(tabs.create).toHaveBeenCalledOnce()
    expect(completed).toBe(false)
    expect(commits).toEqual(['2'])
    expect(tabs.remove).not.toHaveBeenCalled()
    const outcome = closed
      ? UNFOLLOW_OUTCOMES.unconfirmed
      : UNFOLLOW_RESULTS.success

    expect(report).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ outcome }),
    )
    expect((await readSnapshots())[0]?.operations).toMatchObject([
      { id: '2', outcome },
    ])
    expect(tabs.onActivated.removeListener).toHaveBeenCalledExactlyOnceWith(
      tabs.onActivated.addListener.mock.calls[0]![0],
    )
  },
)
