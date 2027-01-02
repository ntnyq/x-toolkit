import { openDB } from 'idb'
import { expect, test, vi } from 'vitest'
import {
  getCircleDatabase,
  getRankingKey,
  openCircleDatabase,
} from '~/features/interaction-circle/utils/database'
import {
  clearCircleAccount,
  readCircle,
} from '~/features/interaction-circle/utils/repository'
import 'fake-indexeddb/auto'

test('resumes a cross-database migration after commit and preserves newer data and recovery keys', async () => {
  const legacy = await openDB('x-toolkit-interaction-circle', 2, {
    upgrade(db) {
      db.createObjectStore('events', {
        keyPath: ['ownerId', 'actionPostId', 'peerId'],
      })
      db.createObjectStore('profiles', { keyPath: ['ownerId', 'userId'] })
      db.createObjectStore('runs', { keyPath: ['ownerId', 'runId', 'source'] })
      db.createObjectStore('avatarTabs')
    },
  })
  const ownerId = '73'
  const now = Date.now()
  const range = { startMs: now - 1, endMs: now + 1 }
  const row = {
    ownerId,
    peerId: '123',
    actionPostId: '0',
    occurredAtMs: now,
    kind: 'reply' as const,
    direction: 'incoming' as const,
    sources: ['posts' as const],
  }
  const db = await openCircleDatabase()

  await db.put('ranking', row, getRankingKey(row))
  await db.put('profiles', {
    ownerId,
    userId: '123',
    handle: 'new',
    updatedAtMs: now,
  })

  for (const userId of ['120', '456', '789']) {
    await db.put('profiles', {
      ownerId,
      userId,
      handle: 'current',
      updatedAtMs: now,
    })
    await legacy.put('profiles', {
      ownerId,
      userId,
      handle: 'imported',
      updatedAtMs: now + Number(userId !== '789'),
    })
  }

  for (const userId of ['124', '125', '126', '127']) {
    await db.put('profiles', {
      ownerId,
      userId,
      handle: 'unrelated',
      updatedAtMs: now,
    })
  }

  await legacy.put('profiles', {
    ownerId: '74',
    userId: '123',
    handle: 'another',
    updatedAtMs: now,
  })
  const weak = {
    ...row,
    actionPostId: 'conflict',
    kind: 'mention' as const,
    occurredAtMs: now - 50,
  }

  await db.put('ranking', weak, getRankingKey(weak))
  db.close()
  const tx = legacy.transaction('events', 'readwrite')

  await Promise.all(
    Array.from({ length: 513 }, (_, i) =>
      tx.store.put({
        ...row,
        actionPostId: String(i),
        kind: 'mention',
        sources: ['mentions'],
      }),
    ),
  )
  await tx.done
  await legacy.put('profiles', {
    ownerId,
    userId: '123',
    handle: 'old',
    updatedAtMs: now - 1,
  })
  await legacy.put('runs', {
    ownerId,
    runId: 'r',
    source: 'mentions',
    status: 'running',
    updatedAtMs: now,
    range,
  })
  await legacy.put(
    'avatarTabs',
    { tabId: 19, url: 'https://x.com/user' },
    ownerId,
  )
  await legacy.put('events', {
    ...row,
    actionPostId: 'conflict',
    direction: 'outgoing',
    sources: ['mentions'],
  })
  await legacy.put(
    'avatarTabs',
    {
      tabId: 19,
      url: 'https://x.com/user',
      createdAtMs: now - 500,
      cleanupAttempts: 2,
      peerId: '123',
    },
    [ownerId, 19, 'https://x.com/user'],
  )
  const deletion = vi
    .spyOn(IDBObjectStore.prototype, 'delete')
    .mockImplementationOnce(() => {
      throw new Error('interrupted')
    })

  try {
    await expect(getCircleDatabase()).rejects.toThrow('interrupted')
    expect(await legacy.count('events')).toBe(514)
  } finally {
    deletion.mockRestore()
  }

  const current = await getCircleDatabase()

  expect((await current.get('profiles', [ownerId, '120']))?.handle).toBe(
    'imported',
  )
  expect((await current.get('profiles', [ownerId, '456']))?.handle).toBe(
    'imported',
  )
  expect((await current.get('profiles', [ownerId, '789']))?.handle).toBe(
    'current',
  )
  expect((await current.get('profiles', ['74', '123']))?.handle).toBe('another')
  expect((await current.get('profiles', [ownerId, '124']))?.handle).toBe(
    'unrelated',
  )
  expect(await legacy.count('profiles')).toBe(0)
  const result = await readCircle({ ownerId, range })

  expect(result.ranking[0]).toMatchObject({
    profile: { handle: 'new' },
    total: 514,
    reply: 2,
    outgoing: 1,
    mention: 512,
  })
  expect((await current.get('ranking', getRankingKey(row)))?.sources).toEqual([
    'posts',
    'mentions',
  ])
  expect(await current.get('ranking', getRankingKey(weak))).toBeUndefined()
  expect(
    await current.getFromIndex('ranking', 'identity', [
      ownerId,
      '123',
      'conflict',
    ]),
  ).toMatchObject({
    kind: 'reply',
    direction: 'outgoing',
    occurredAtMs: now,
    sources: ['posts', 'mentions'],
  })
  expect(await current.count('avatarTabs')).toBe(1)
  expect(await current.countFromIndex('runs', 'recovery', ownerId)).toBe(1)
  expect(
    await current.get('avatarTabs', [ownerId, 19, 'https://x.com/user']),
  ).toMatchObject({
    tabId: 19,
    peerId: '123',
    createdAtMs: now - 500,
    cleanupAttempts: 2,
  })
  await clearCircleAccount(ownerId)
  await clearCircleAccount('74')
  expect((await readCircle({ ownerId, range })).participants).toBe(0)

  for (const name of legacy.objectStoreNames) {
    expect(await legacy.count(name)).toBe(0)
  }

  legacy.close()
})

test.each(['read', 'copy', 'delete', 'progress'])(
  'isolates a delayed legacy %s from retries and account deletion',
  async phase => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', new IDBFactory())
    const legacy = await openDB('x-toolkit-interaction-circle', 2, {
      upgrade(db) {
        db.createObjectStore('profiles', { keyPath: ['ownerId', 'userId'] })
      },
    })

    await legacy.put('profiles', {
      ownerId: '42',
      userId: '17',
      updatedAtMs: Date.now(),
    })
    const database =
      await import('~/features/interaction-circle/utils/database')
    const repository =
      await import('~/features/interaction-circle/utils/repository')
    const dispatch = IDBTransaction.prototype.dispatchEvent
    const delayed = Promise.withResolvers<() => void>()
    let held = false
    let steps = 0

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    try {
      vi.spyOn(IDBTransaction.prototype, 'dispatchEvent').mockImplementation(
        function (this: IDBTransaction, event: Event) {
          if (
            !held
            && event.type === 'complete'
            && this.mode !== 'versionchange'
            && this.objectStoreNames.contains('profiles')
          ) {
            const step =
              this.mode === 'readonly'
                ? 'read'
                : this.db.name === 'x-toolkit-circle'
                  ? 'copy'
                  : 'delete'

            if (phase === 'progress') {
              steps++
              vi.advanceTimersByTime(3500)
            } else if (phase === step) {
              held = true
              delayed.resolve(() => dispatch.call(this, event))

              return true
            }
          }

          return dispatch.call(this, event)
        },
      )
      const first = database
        .getCircleDatabase()
        .catch((error: unknown) => error)

      let notify: (() => void) | undefined

      if (phase !== 'progress') {
        notify = await delayed.promise
        await vi.advanceTimersByTimeAsync(5100)
      }

      const result = await first

      held = true
      const db = await database.getCircleDatabase()

      const timeout = expect.objectContaining({ name: 'AbortError' })

      expect(result).toEqual(phase === 'progress' ? db : timeout)
      expect(steps).toBe(phase === 'progress' ? 3 : 0)
      expect(await db.count('profiles')).toBe(1)
      await repository.clearCircleAccount('42')
      notify?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(await database.getCircleDatabase()).toBe(db)
      expect(await db.count('profiles')).toBe(0)
      expect(await legacy.count('profiles')).toBe(0)
      db.close()
    } finally {
      held = true
      legacy.close()
      vi.useRealTimers()
    }
  },
)

test('keeps the newest profile across legacy aliases, owners and batch boundaries', async () => {
  vi.resetModules()
  vi.stubGlobal('indexedDB', new IDBFactory())
  const source = await openDB('x-toolkit-interaction-circle', 1, {
    upgrade(db) {
      db.createObjectStore('profiles')
    },
  })
  const database = await import('~/features/interaction-circle/utils/database')
  const target = await database.openCircleDatabase()
  const profile = {
    ownerId: '17',
    userId: '12',
    updatedAtMs: Date.now(),
    handle: 'new',
  }

  try {
    await target.put('profiles', {
      ...profile,
      ownerId: '18',
      handle: 'committed',
    })
    const tx = source.transaction('profiles', 'readwrite')

    await tx.store.put(profile, 1)
    await tx.store.put(
      { ...profile, updatedAtMs: profile.updatedAtMs - 1, handle: 'old' },
      2,
    )
    await tx.store.put({ ...profile, ownerId: '18' }, 3)

    for (let i = 4; i <= 512; i++) {
      await tx.store.put({ ...profile, userId: String(1000 + i) }, i)
    }

    await tx.store.put(
      { ...profile, updatedAtMs: profile.updatedAtMs - 2, handle: 'older' },
      513,
    )
    await tx.done
    const current = await database.getCircleDatabase()

    expect((await current.get('profiles', ['17', '12']))?.handle).toBe('new')
    expect((await current.get('profiles', ['18', '12']))?.handle).toBe(
      'committed',
    )
    expect(await source.count('profiles')).toBe(0)
    current.close()
  } finally {
    source.close()
    target.close()
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})

test('expands profile batches for replay and reduces them after an empty destination range', async () => {
  vi.resetModules()
  vi.stubGlobal('indexedDB', new IDBFactory())
  const legacy = await openDB('x-toolkit-interaction-circle', 2, {
    upgrade(db) {
      db.createObjectStore('profiles', { keyPath: ['ownerId', 'userId'] })
    },
  })
  const database = await import('~/features/interaction-circle/utils/database')
  const target = await database.openCircleDatabase()

  try {
    const now = Date.now()
    const records = Array.from({ length: 1025 }, (_, i) => ({
      ownerId: '42',
      userId: String(10000 + i),
      updatedAtMs: now,
    }))
    const source = legacy.transaction('profiles', 'readwrite')

    await Promise.all(records.map(row => source.store.add(row)))
    await source.done
    const existing = target.transaction('profiles', 'readwrite')

    await Promise.all(
      records
        .slice(0, 192)
        .map(row => existing.store.add({ ...row, updatedAtMs: now + 1 })),
    )
    await existing.done
    using reads = vi.spyOn(IDBObjectStore.prototype, 'getAll')
    const current = await database.getCircleDatabase()
    const limits = reads.mock.calls.flatMap(([range, limit]) =>
      (range === undefined
        || (range instanceof IDBKeyRange
          && range.lowerOpen
          && range.upper === undefined))
      && limit
        ? [limit]
        : [],
    )

    expect(limits).toEqual([256, 512, 256, 256])
    expect(await legacy.count('profiles')).toBe(0)
    expect(await current.count('profiles')).toBe(records.length)
    expect((await current.get('profiles', ['42', '10000']))?.updatedAtMs).toBe(
      now + 1,
    )
    current.close()
  } finally {
    legacy.close()
    target.close()
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})

test('merges event aliases and keeps the newest run through cleanup failure, ties and subsequent batches', async () => {
  vi.resetModules()
  vi.stubGlobal('indexedDB', new IDBFactory())
  const legacy = await openDB('x-toolkit-interaction-circle', 1, {
    upgrade(db) {
      db.createObjectStore('runs')
      db.createObjectStore('events')
    },
  })
  const database = await import('~/features/interaction-circle/utils/database')
  const target = await database.openCircleDatabase()
  const ownerId = '76'
  const now = Date.now()
  const event = {
    ownerId,
    peerId: '81',
    actionPostId: '88',
    occurredAtMs: now,
    kind: 'mention' as const,
    direction: 'incoming' as const,
    sources: ['mentions' as const],
  }
  const run = {
    ownerId,
    runId: 'r',
    source: 'mentions',
    status: 'running',
    updatedAtMs: now,
    range: { startMs: now - 1, endMs: now + 1 },
  }

  try {
    await target.put('ranking', event, getRankingKey(event))
    const tx = legacy.transaction(['events', 'runs'], 'readwrite')

    for (let i = 0; i < 514; i++) {
      await tx
        .objectStore('runs')
        .put(
          i === 0
            ? { ...run, status: 'interrupted', updatedAtMs: now + 90 }
            : { ...run, updatedAtMs: now + (i === 1 || i === 512 ? 90 : 15) },
          i,
        )
      await tx.objectStore('events').put(
        {
          ...event,
          kind: i === 0 ? 'reply' : 'quote',
          sources: [i === 513 ? 'replies' : 'posts'],
        },
        i,
      )
    }

    await tx.done
    const remove = IDBObjectStore.prototype.delete

    using deletion = vi
      .spyOn(IDBObjectStore.prototype, 'delete')
      .mockImplementation(function (this: IDBObjectStore, key) {
        if (this.name === 'runs') {
          throw new Error('cleanup failed')
        }

        return remove.call(this, key)
      })
    await expect(database.getCircleDatabase()).rejects.toThrow('cleanup failed')
    expect(await legacy.count('runs')).toBe(514)
    expect(await target.countFromIndex('runs', 'recovery')).toBe(0)
    deletion.mockRestore()
    const db = await database.getCircleDatabase()

    expect(await db.get('runs', [ownerId, 'r', 'mentions'])).toMatchObject({
      updatedAtMs: now + 90,
      status: 'interrupted',
    })
    expect(await db.countFromIndex('runs', 'recovery')).toBe(0)
    expect(await db.getAll('ranking')).toEqual([
      { ...event, kind: 'reply', sources: ['mentions', 'posts', 'replies'] },
    ])
    expect(await legacy.count('events')).toBe(0)
    expect(await legacy.count('runs')).toBe(0)
    db.close()
  } finally {
    target.close()
    legacy.close()
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})
