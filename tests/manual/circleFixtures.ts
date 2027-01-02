import { unwrap, wrap } from 'idb'
import {
  getRankingKey,
  openCircleDatabase,
} from '~/features/interaction-circle/utils/database'

export const EVENT_COUNT = 50000
export const EVENT_INTERVAL_MS = 12001
const PEER_STRIDE = 7919
const RUN_COUNT = 10000

export const OWNER_COUNT = 100
export const LAST_OWNER_HANDLE = `user${RUN_COUNT - OWNER_COUNT}`
const PROFILE_BOUND = 12000
const now = Date.now()

export const query = {
  ownerId: '1',
  range: { startMs: now - 604800000, endMs: now + 1 },
  limit: 50 as const,
}
export function createEvents(
  peers = EVENT_COUNT,
  count = EVENT_COUNT,
  offset = 0,
) {
  return Array.from({ length: count }, (_, index) => {
    const i = offset + index

    return {
      ownerId: '1',
      peerId: String(((i * PEER_STRIDE) % peers) + 2),
      actionPostId: String(i + 1),
      sources:
        i % 3 ? ['mentions' as const] : ['mentions' as const, 'posts' as const],
      occurredAtMs: now - i * EVENT_INTERVAL_MS,
      kind: 'mention' as const,
      direction: i % 2 ? ('incoming' as const) : ('outgoing' as const),
    }
  })
}
export async function seed(singleOwner = false, dense = false) {
  const db = await openCircleDatabase()

  const prefix = dense ? '12345678901234' : ''
  const start = performance.now()
  const tx = db.transaction(['runs', 'profiles', 'ranking'], 'readwrite')

  const ranking = unwrap(tx.objectStore('ranking'))
  const runs = unwrap(tx.objectStore('runs'))
  const profiles = unwrap(tx.objectStore('profiles'))
  const batch = 1024

  for (let offset = 0; offset < EVENT_COUNT; offset += batch) {
    let last: IDBRequest<IDBValidKey> | undefined

    for (const event of createEvents(
      EVENT_COUNT,
      Math.min(batch, EVENT_COUNT - offset),
      offset,
    )) {
      if (dense) {
        event.peerId = prefix + event.peerId
      }

      last = ranking.put(event, getRankingKey(event))
    }

    await wrap(last!)
  }

  for (let i = 0; i < RUN_COUNT; i++) {
    const request = runs.put({
      ownerId: singleOwner ? '1' : String((i % OWNER_COUNT) + 1),
      source: 'replies',
      status: 'end',
      updatedAtMs: now + i,
      runId: String(i),
      range: query.range,
      url: 'https://x.com/',
      pages: 0,
      posts: 0,
      excluded: 0,
      ownerHandle: `user${i}`,
    })

    if (i % batch === 0) {
      await wrap(request)
    }
  }

  for (let i = 2; i < (dense ? EVENT_COUNT + 2 : PROFILE_BOUND); i++) {
    const request = profiles.put({
      ownerId: '1',
      userId: prefix + i,
      ...(dense
        ? {
            avatarUrl: `https://pbs.twimg.com/profile_images/${i}/example_normal.jpg`,
          }
        : {}),
      handle: `participant${i}`,
      updatedAtMs: now,
    })

    if (i % batch === 0) {
      await wrap(request)
    }
  }

  await tx.done
  db.close()

  return performance.now() - start
}
