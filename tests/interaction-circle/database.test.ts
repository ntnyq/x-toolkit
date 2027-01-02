import { openDB } from 'idb'
import { expect, test, vi } from 'vitest'
import {
  decodeRankingTime,
  encodeRankingTime,
  getRankingKey,
  openCircleDatabase,
} from '~/features/interaction-circle/utils/database'
import 'fake-indexeddb/auto'

test('upgrades multi-page events without retaining stale keys or losing profiles', async () => {
  const legacy = await openDB('x-toolkit-circle', 1, {
    upgrade(db) {
      db.createObjectStore('events', {
        keyPath: ['ownerId', 'actionPostId', 'peerId'],
      })
      db.createObjectStore('ranking')
      db.createObjectStore('profiles', { keyPath: ['ownerId', 'userId'] })
    },
  })
  const row = {
    ownerId: '18',
    peerId: '2',
    actionPostId: '1',
    kind: 'reply' as const,
    direction: 'incoming' as const,
    occurredAtMs: Date.now(),
    sources: ['mentions' as const, 'posts' as const],
  }
  const tx = legacy.transaction(['events', 'ranking', 'profiles'], 'readwrite')

  await Promise.all([
    ...Array.from({ length: 1025 }, (_, i) =>
      tx.objectStore('events').put({ ...row, actionPostId: String(i + 1) }),
    ),
    tx.objectStore('ranking').put(0, 'stale'),
    tx
      .objectStore('profiles')
      .put({ ownerId: '18', userId: '2', handle: 'peer' }),
    tx.done,
  ])
  legacy.close()
  let progress = 0
  const db = await openCircleDatabase(() => {
    progress++
  })

  try {
    expect(progress).toBeGreaterThan(3)
    expect([...db.objectStoreNames]).not.toContain('events')
    expect(await db.count('ranking')).toBe(1025)
    expect(await db.get('ranking', 'stale')).toBeUndefined()
    expect(await db.get('ranking', getRankingKey(row))).toEqual(row)
    expect(
      await db.getFromIndex('ranking', 'identity', ['18', '2', '1025']),
    ).toMatchObject({ actionPostId: '1025' })
    expect(await db.get('profiles', ['18', '2'])).toMatchObject({
      handle: 'peer',
    })
    await expect(db.add('ranking', row, 'other')).rejects.toMatchObject({
      name: 'ConstraintError',
    })
  } finally {
    db.close()
  }
})

test('orders timestamps newest first across byte and word boundaries without precision loss', () => {
  const times = [
    1,
    196,
    197,
    255,
    256,
    2 ** 31,
    2 ** 32 - 1,
    2 ** 32,
    Date.now(),
    8640000000000000,
  ]
  const keys = times.map(time => `1:ia${encodeRankingTime(time)}:2:9`)

  expect(keys.toSorted().map(key => decodeRankingTime(key, 4))).toEqual(
    times.toReversed(),
  )
})

test('adds recovery positions without rebuilding version two stores or losing pending visits', async () => {
  const factory = new IDBFactory()

  vi.stubGlobal('indexedDB', factory)
  const legacy = await openDB('x-toolkit-circle', 2, {
    upgrade(db) {
      db.createObjectStore('avatarTabs')
      db.createObjectStore('ranking')
    },
  })
  const address = `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`
  const key: [string, number, string] = ['1', 5, address]
  const row = { tabId: 5, url: address, createdAtMs: Date.now() }

  await legacy.put('avatarTabs', row, key)
  legacy.close()
  const db = await openCircleDatabase()

  try {
    expect(db.version).toBe(3)
    expect(await db.get('avatarTabs', key)).toEqual(row)
    const position = { key: '6', revision: 1 }

    await db.put('maintenance', position, 'circleStatusOffset')
    expect(await db.get('maintenance', 'circleStatusOffset')).toEqual(position)
  } finally {
    db.close()
  }
})
