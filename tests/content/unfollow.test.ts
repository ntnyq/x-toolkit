import { afterEach, expect, test, vi } from 'vitest'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { RELATIONSHIP_DIRECTIONS } from '~/features/relationships/constants/directory'
import {
  UNFOLLOW_OUTCOMES,
  UNFOLLOW_PHASES,
  UNFOLLOW_RESULTS,
  UNFOLLOW_SIGNALS,
} from '~/features/relationships/constants/following'
import { UNFOLLOW_LIMIT } from '~/features/relationships/constants/sync'
import {
  readSnapshots,
  updateSnapshot,
} from '~/features/relationships/utils/followingStore'
import {
  canUnfollow,
  runUnfollow,
} from '~/features/relationships/utils/runUnfollow'
import { getUnfollowEvidence } from '~/features/relationships/utils/unfollow'
import { observeUnfollow } from '~/features/relationships/utils/unfollowBridge'
import { createContentScriptContext } from '../helpers/contentScript'
import 'fake-indexeddb/auto'
import type { FollowingSnapshot } from '~/features/relationships/types/following'

const tabs = vi.hoisted(() => ({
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
  members: Array.from({ length: UNFOLLOW_LIMIT + 1 }, (_, i) => ({
    id: String(i + 2),
    handle: `user${i + 2}`,
    status: RELATIONSHIP_DIRECTIONS.outgoing,
  })),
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
    toFake: ['setTimeout'],
    shouldAdvanceTime: true,
    advanceTimeDelta: 400,
  })
}

test('rechecks a concurrent allowlist change before committing', async () => {
  await setup()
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

test('binds the native confirmation to the viewer, profile, document and reviewed button', () => {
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
  publish({ kind: 'profile', id: '2', handle: 'user2', eligible: true })
  expect(handle(request, { ...viewer, viewerId: '4' })).toBe(
    UNFOLLOW_RESULTS.failed,
  )
  expect(handle({ ...request, token: crypto.randomUUID() }, viewer)).toBe(
    UNFOLLOW_RESULTS.failed,
  )
  expect(open).not.toHaveBeenCalled()
  expect(handle(request, viewer)).toBe(UNFOLLOW_SIGNALS.wait)
  expect(handle(request, viewer)).toBe(UNFOLLOW_SIGNALS.ready)
  const commit = { ...request, phase: UNFOLLOW_PHASES.commit } as const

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
  expect(handle(result, viewer)).toBe(UNFOLLOW_RESULTS.success)
})
