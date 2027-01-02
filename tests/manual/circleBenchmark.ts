import { openDB, unwrap, wrap } from 'idb'
import { aggregateInteractions } from '~/features/interaction-circle/utils/aggregate'
import {
  clearAvatars,
  loadAvatars,
} from '~/features/interaction-circle/utils/avatars'
import {
  getCircleDatabase,
  getRankingKey,
  openCircleDatabase,
  toStoredRun,
} from '~/features/interaction-circle/utils/database'
import { createCircleQueryScheduler } from '~/features/interaction-circle/utils/queryScheduler'
import { createRankingTable } from '~/features/interaction-circle/utils/rankingTable'
import { createRankingWindow } from '~/features/interaction-circle/utils/rankingWindow'
import {
  clearCircleAccount,
  readCircle,
  readCircleAccounts,
  recoverCircleRuns,
  saveCircle,
} from '~/features/interaction-circle/utils/repository'
import {
  createEvents,
  EVENT_COUNT,
  EVENT_INTERVAL_MS,
  LAST_OWNER_HANDLE,
  OWNER_COUNT,
  query,
  seed,
} from './circleFixtures'
import type { CircleCapturePage } from '~/schemas/interaction-circle/model'

const SAMPLE_MS = 5
const CONCURRENCY = 4
const LOW_CARDINALITY = 500
const scheduler = createCircleQueryScheduler()
let events: ReturnType<typeof createEvents> | undefined

export async function initialize(dense = false) {
  const heap = () =>
    (performance as Performance & { memory: { usedJSHeapSize: number } }).memory
      .usedJSHeapSize / 1048576
  const baseline = heap()
  let seedPeakMiB = 0
  const timer = setInterval(() => {
    seedPeakMiB = Math.max(seedPeakMiB, heap() - baseline)
  }, SAMPLE_MS)
  const seedMs = await seed(false, dense).finally(() => clearInterval(timer))
  const start = performance.now()

  await readCircle({ ...query, ownerId: '0' })

  const firstReadMs = performance.now() - start

  return {
    seedMs,
    seedPeakMiB,
    firstReadMs,
    storageMiB: ((await navigator.storage.estimate()).usage ?? 0) / 1048576,
  }
}
export function prepare(name: string) {
  events = name.startsWith('rank')
    ? createEvents(name === 'rank500' ? LOW_CARDINALITY : undefined)
    : undefined
}

const WRITE_OWNER = '900000'
const WRITE_SIZE = 1000
const PAGE_SIZE = 100
let writePages: CircleCapturePage[] = []

export async function stageWrites(name: string) {
  await clearCircleAccount(WRITE_OWNER)
  const rows = createEvents(EVENT_COUNT, WRITE_SIZE)

  writePages = []

  for (let offset = 0; offset < WRITE_SIZE; offset += PAGE_SIZE) {
    const events = rows
      .slice(offset, offset + PAGE_SIZE)
      .map(({ peerId, actionPostId, direction, kind, occurredAtMs }) => ({
        peerId,
        actionPostId,
        direction,
        kind,
        occurredAtMs,
      }))

    writePages.push({
      events,
      profiles: events.map(({ peerId }) => ({
        userId: peerId,
        handle: `peer${peerId}`,
      })),
      posts: events.map(e => ({
        id: e.actionPostId,
        time: e.occurredAtMs,
      })),
      terminal: false,
      advanced: true,
      excluded: 0,
    })
  }

  if (name === 'writeRepeat') {
    await writeBatch()
  }
}

async function writeBatch() {
  for (const [i, page] of writePages.entries()) {
    await saveCircle(
      {
        ownerId: WRITE_OWNER,
        runId: 'bench',
        source: 'mentions',
        status: 'end',
        range: query.range,
        updatedAtMs: query.range.endMs + i,
        pages: i + 1,
        posts: (i + 1) * PAGE_SIZE,
        excluded: 0,
        url: 'https://x.com/',
      },
      page,
    )
  }
}

export async function verifyWrites() {
  const result = await readCircle({ ...query, ownerId: WRITE_OWNER })

  if (
    result.participants !== WRITE_SIZE
    || result.totals.total !== WRITE_SIZE
    || result.runs[0]?.posts !== WRITE_SIZE
    || result.ranking.some(row => !row.profile)
  ) {
    throw new Error('write mismatch')
  }

  await clearCircleAccount(WRITE_OWNER)
  writePages = []
}

const distantExclusions = Array.from({ length: 1000 }, (_, i) =>
  String(EVENT_COUNT + 2 + i),
)

async function run(name: string) {
  if (name === 'sparseExclusions' || name === 'cachedExclusions') {
    const queue = createCircleQueryScheduler(undefined, () => 0)

    try {
      if (name === 'cachedExclusions') {
        await queue.request(query, 'first')
      }

      const result = await queue.request(
        { ...query, excludedIds: distantExclusions },
        'second',
      )

      if (
        result?.ranking.length !== query.limit
        || result.ranking[0]?.peerId !== '2'
        || result.participants !== EVENT_COUNT
      ) {
        throw new Error('sparse exclusion mismatch')
      }
    } finally {
      queue.clearSnapshot()
    }

    return
  }

  if (name === 'write' || name === 'writeRepeat') {
    return writeBatch()
  }

  if (name.startsWith('page')) {
    const result = await readCircle(query, undefined, undefined, {
      batchSize: Number(name.slice(4)),
    })

    if (result.participants !== EVENT_COUNT) {
      throw new Error('paging mismatch')
    }

    return
  }

  if (['recovery', 'interrupted', 'expiry'].includes(name)) {
    const pending = await recoverCircleRuns()

    if (name === 'interrupted' && pending.length !== 1) {
      throw new Error('recovery mismatch')
    }

    return
  }

  if (name.startsWith('cancel')) {
    const controller = new AbortController()
    const pending = readCircle(query, controller.signal, undefined, {
      batchSize: Number(name.slice(6)) || undefined,
    })

    setTimeout(() => controller.abort(), 10)

    try {
      await pending
    } catch (error) {
      if (
        controller.signal.aborted
        && error instanceof DOMException
        && error.name === 'AbortError'
      ) {
        return
      }

      throw error
    }

    throw new Error('read finished before cancellation')
  }

  if (name === 'accounts') {
    const accounts = await readCircleAccounts()

    if (
      accounts.size !== OWNER_COUNT
      || accounts.get('1') !== LAST_OWNER_HANDLE
    ) {
      throw new Error('account mismatch')
    }

    return
  }

  if (name.startsWith('denseProfiles')) {
    const result = await readCircle(
      { ...query, limit: 1000 },
      undefined,
      undefined,
      {
        profileBatchSize:
          Number(name.slice('denseProfiles'.length)) || undefined,
      },
    )

    if (
      result.ranking.length !== 1000
      || result.ranking.some(
        row => row.profile?.userId !== row.peerId || row.peerId.length < 15,
      )
    ) {
      throw new Error('dense profile mismatch')
    }

    return
  }

  const limit =
    name === 'profiles' ? 1000 : name === 'default' ? 200 : query.limit
  const count = [
    'parallel',
    'burst',
    'excluded',
    'limits',
    'directions',
  ].includes(name)
    ? CONCURRENCY
    : 1
  const results = await Promise.all(
    Array.from({ length: count }, (_, i) =>
      events
        ? aggregateInteractions(events, query)
        : scheduler.request(
            {
              ...query,
              limit:
                name === 'limits' ? ([50, 100, 200, 500] as const)[i] : limit,
              kinds: name === 'empty' ? [] : undefined,
              direction:
                name === 'directions'
                  ? i % 2
                    ? 'incoming'
                    : 'outgoing'
                  : undefined,
              ...(name === 'burst' || name === 'excluded'
                ? { excludedIds: [String(i + 2)] }
                : {}),
            },
            name === 'burst' ? 'page' : String(i),
          ),
    ),
  )
  const last = results.at(-1)

  if (name === 'empty') {
    if (last?.participants !== 0 || last.ranking.length) {
      throw new Error('empty mismatch')
    }

    return
  }

  if (name === 'limits') {
    if (results.some((r, i) => r?.ranking.length !== [50, 100, 200, 500][i])) {
      throw new Error('limit mismatch')
    }

    return
  }

  if (
    name === 'excluded'
    && results.some((r, i) => r?.ranking.some(p => p.peerId === String(i + 2)))
  ) {
    throw new Error('exclusion mismatch')
  }

  if (
    !last
    || last.participants
      !== (events && name === 'rank500'
        ? LOW_CARDINALITY
        : name === 'directions'
          ? EVENT_COUNT / 2
          : EVENT_COUNT)
    || last.ranking.length !== limit
  ) {
    throw new Error('ranking mismatch')
  }

  if (
    name !== 'burst'
    && results.some(item => item?.ranking.length !== limit)
  ) {
    throw new Error('missing subscriber')
  }
}

export async function measure(name: string, repeats: number) {
  const heap = () =>
    (performance as Performance & { memory: { usedJSHeapSize: number } }).memory
      .usedJSHeapSize / 1048576
  const baseline = heap()
  let peak = baseline
  const sample = () => {
    peak = Math.max(peak, heap())
  }
  const index = IDBObjectStore.prototype.index
  let selected = baseline

  if (name.startsWith('denseProfiles')) {
    IDBObjectStore.prototype.index = new Proxy(index, {
      apply(target, store, args) {
        if (store.name === 'runs' && args[0] === 'latest') {
          selected = Math.max(selected, heap())
        }

        return Reflect.apply(target, store, args)
      },
    })
  }

  const timer = setInterval(sample, SAMPLE_MS)
  const start = performance.now()

  try {
    for (let i = 0; i < repeats; i++) {
      await run(name)
      sample()
    }

    return {
      elapsed: performance.now() - start,
      peak: peak - baseline,
      combinedPeak: Math.max(peak, selected) - baseline,
    }
  } finally {
    if (name.startsWith('denseProfiles')) {
      IDBObjectStore.prototype.index = index
    }

    clearInterval(timer)
  }
}

export async function stageExpiry() {
  const db = await getCircleDatabase()
  const tx = db.transaction(['ranking', 'profiles'], 'readwrite')

  await Promise.all(
    createEvents(256, 256).map(async event => {
      const row = { ...event, ownerId: WRITE_OWNER, occurredAtMs: 1 }

      await Promise.all([
        tx.objectStore('ranking').add(row, getRankingKey(row)),
        tx
          .objectStore('profiles')
          .add({ ownerId: WRITE_OWNER, userId: row.peerId, updatedAtMs: 1 }),
      ])
    }),
  )
  await tx.done
}

export async function stageRecovery() {
  const db = await getCircleDatabase()
  const tx = db.transaction('runs', 'readwrite')

  for (const expired of [true, false]) {
    await tx.store.put(
      toStoredRun({
        ownerId: '999',
        source: 'mentions',
        status: 'running',
        updatedAtMs: expired ? 1 : Date.now(),
        runId: String(expired),
        range: query.range,
        url: 'https://x.com/',
        pages: 0,
        posts: 0,
        excluded: 0,
      }),
    )
  }

  await tx.done
}

export async function measureAvatars() {
  const images = new Map<string, ImageBitmap>()
  const signal = new AbortController().signal
  const canvas = new OffscreenCanvas(64, 64)

  canvas.getContext('2d')!.fillRect(0, 0, 64, 64)
  const blob = await canvas.convertToBlob()
  const original = fetch
  let loads = 0

  globalThis.fetch = async () => {
    loads++

    return new Response(blob)
  }

  try {
    let pixels = 0

    for (let round = 0; round < 4; round++) {
      const profiles = Array.from({ length: 201 }, (_, i) => ({
        userId: String(i + round),
        avatarUrl: `https://pbs.twimg.com/profile_images/${i + round}/a.png`,
      }))

      await loadAvatars(profiles, signal, images, () => {})

      if (images.size !== 201) {
        throw new Error('avatar count mismatch')
      }

      pixels = 0

      for (const image of images.values()) {
        pixels += image.width * image.height
      }
    }

    const live = [...images.values()]

    clearAvatars(images)

    if (live.some(image => image.width || image.height)) {
      throw new Error('unreleased bitmap')
    }

    return {
      loads,
      bitmapMiB: (pixels * 4) / 1048576,
      remaining: images.size,
    }
  } finally {
    clearAvatars(images)
    globalThis.fetch = original
  }
}

export function compareDailyGroups() {
  return [LOW_CARDINALITY, EVENT_COUNT].map(peers => {
    const days = new Set<string>()

    for (const event of createEvents(peers)) {
      const { peerId, occurredAtMs, kind, direction } = event

      days.add(
        `${Math.floor(occurredAtMs / 86400000)}:${peerId}:${direction}:${kind}`,
      )
    }

    return {
      peers,
      events: EVENT_COUNT,
      groups: days.size,
    }
  })
}

const versioned = createCircleQueryScheduler(undefined, () => 0)

export async function measureColdStages(dense: boolean) {
  const index = IDBObjectStore.prototype.index
  let selected = 0

  IDBObjectStore.prototype.index = new Proxy(index, {
    apply(target, store, args) {
      if (!selected && store.name === 'runs' && args[0] === 'latest') {
        selected = performance.now()
      }

      return Reflect.apply(target, store, args)
    },
  })

  try {
    resetRange()
    const start = performance.now()
    const total = await measureRange('moving1000', 0, dense)

    if (!selected) {
      throw new Error('Missing checkpoint lookup')
    }

    return {
      total,
      scanAndSelect: selected - start,
      metadataAndProfiles: total - (selected - start),
    }
  } finally {
    IDBObjectStore.prototype.index = index
  }
}

export async function measureRange(
  mode:
    | 'changing'
    | 'sliding'
    | 'incoming'
    | 'versioned'
    | 'moving'
    | 'moving1000'
    | 'overlap1000'
    | 'metadata',
  i: number,
  requireProfiles = false,
  completions?: number[],
  concurrency = CONCURRENCY,
) {
  if (mode === 'overlap1000' || mode === 'metadata') {
    const start = performance.now()
    const requests = Array.from({ length: concurrency }, (_, j) =>
      versioned
        .request(
          {
            ...query,
            limit: 1000,
            range: {
              ...query.range,
              endMs: query.range.endMs - j * EVENT_INTERVAL_MS,
            },
          },
          String(j),
        )
        .then(result => {
          if (completions) {
            completions[j] = performance.now() - start
          }

          return result
        }),
    )
    const metadata =
      mode === 'metadata'
        ? await versioned.request({ ...query, kinds: [] }, 'empty')
        : undefined
    const wait = performance.now() - start
    const results = await Promise.all(requests)
    const elapsed = performance.now() - start

    if (
      results.some(
        (result, j) =>
          result?.participants !== EVENT_COUNT - j
          || result.ranking.length !== 1000
          || (requireProfiles
            && result.ranking.some(row => row.profile?.userId !== row.peerId))
          || result.ranking[0]?.lastMs
            !== query.range.endMs - 1 - j * EVENT_INTERVAL_MS,
      )
    ) {
      throw new Error('overlap mismatch')
    }

    if (mode === 'metadata') {
      versioned.clearSnapshot()

      if (metadata?.participants !== 0) {
        throw new Error('metadata mismatch')
      }

      return wait
    }

    return elapsed
  }

  const limit = mode === 'moving1000' ? 1000 : 200
  const sliding = ['sliding', 'moving', 'moving1000'].includes(mode)
  const width = sliding ? 40000 : EVENT_COUNT
  const offset = sliding ? (i * 37) % (EVENT_COUNT - width + 1) : 0
  const newest = query.range.endMs - 1 - offset * EVENT_INTERVAL_MS
  const range = sliding
    ? { startMs: newest - (width - 1) * EVENT_INTERVAL_MS, endMs: newest + 1 }
    : { ...query.range, endMs: query.range.endMs + i }
  const direction = mode === 'incoming' ? 'incoming' : undefined
  const request = {
    ownerId: query.ownerId,
    range,
    limit,
    direction,
  } as const
  const start = performance.now()
  const result = ['versioned', 'moving', 'moving1000'].includes(mode)
    ? await versioned.request(request, 'benchmark')
    : await readCircle(request)
  const elapsed = performance.now() - start
  const count = direction ? width / 2 : width

  if (
    result?.participants !== count
    || result.totals.total !== count
    || result.ranking.length !== limit
    || (requireProfiles
      && result.ranking.some(row => row.profile?.userId !== row.peerId))
    || result.ranking.some(
      (row, index) =>
        row.lastMs
        !== newest - (direction ? index * 2 + 1 : index) * EVENT_INTERVAL_MS,
    )
  ) {
    throw new Error('range or ranking mismatch')
  }

  return elapsed
}

export function resetRange() {
  versioned.clearSnapshot()
}

export function measureTies(percent: number, mixed = false) {
  const table = createRankingTable('0')
  const count = 40000
  const rows = Array.from({ length: count }, (_, i) => {
    const id = String(((i * 127) % count) + 1).padStart(
      mixed ? 5 + (i % 21) : 19,
      '0',
    )
    const time = i < (count * percent) / 100 ? count : count - i

    table.update(table.intern(`${id}:`, 0), time, 'incoming', 'reply', 1)

    return {
      id,
      time,
    }
  })
  const expected = rows
    .sort((a, b) => b.time - a.time || (a.id < b.id ? -1 : 1))
    .slice(0, 1000)
  const samples: number[] = []

  for (let i = 0; i < 65; i++) {
    const start = performance.now()
    const { ranking } = table.finish({ ...query, limit: 1000 })
    const elapsed = performance.now() - start

    if (
      ranking.length !== expected.length
      || ranking.some((row, index) => row.peerId !== expected[index]!.id)
    ) {
      throw new Error('tie order mismatch')
    }

    if (i >= 5) {
      samples.push(elapsed)
    }
  }

  return samples
}

export async function measureOverlap(dense = false, concurrency = CONCURRENCY) {
  const completions: number[] = []
  const elapsed = await measureRange(
    'overlap1000',
    0,
    dense,
    completions,
    concurrency,
  )

  return {
    elapsed,
    completions,
  }
}

export async function measureMigration(conflictPercent = 0, mode = 'full') {
  if (![0, 10, 50, 100].includes(conflictPercent)) {
    throw new RangeError('Invalid conflict percentage')
  }

  const legacy = await openDB('x-toolkit-interaction-circle', 2, {
    upgrade(db) {
      const events = db.createObjectStore('events', {
        keyPath: ['ownerId', 'actionPostId', 'peerId'],
      })

      events.createIndex('period', ['ownerId', 'occurredAtMs'])
      events.createIndex('time', 'occurredAtMs')
      events.createIndex('peer', ['ownerId', 'peerId'])
      db.createObjectStore('profiles', { keyPath: ['ownerId', 'userId'] })
      db.createObjectStore('runs', { keyPath: ['ownerId', 'runId', 'source'] })
    },
  })
  const tx = legacy.transaction(['events', 'profiles'], 'readwrite')
  const store = unwrap(tx.objectStore('events'))
  const profiles = unwrap(tx.objectStore('profiles'))

  for (
    let offset = 0;
    offset < (mode === 'profiles' ? 50000 : 100000);
    offset += 1000
  ) {
    let last: IDBRequest<IDBValidKey> | undefined

    for (const row of createEvents(50000, 1000, offset)) {
      row.peerId = `12345678901234${row.peerId}`

      if (mode !== 'events' && offset < 50000) {
        last = profiles.add({
          ownerId: row.ownerId,
          userId: row.peerId,
          updatedAtMs: Date.now(),
          handle: 'guest',
          avatarUrl: 'https://pbs.twimg.com/profile_images/1/avatar.jpg',
        })
      }

      if (mode !== 'profiles') {
        last = store.add(row)
      }
    }

    await wrap(last!)
  }

  await tx.done
  const target = await openCircleDatabase()

  if (conflictPercent && mode === 'events') {
    const conflicts = target.transaction('ranking', 'readwrite')
    const ranking = unwrap(conflicts.store)

    for (let offset = 0; offset < 100000; offset += 1000) {
      let last: IDBRequest<IDBValidKey> | undefined

      for (const [i, row] of createEvents(50000, 1000, offset).entries()) {
        if (i % 100 < conflictPercent) {
          row.peerId = `12345678901234${row.peerId}`
          last = ranking.add(row, getRankingKey(row))
        }
      }

      await wrap(last!)
    }

    await conflicts.done
  } else if (conflictPercent) {
    const conflicts = target.transaction('profiles', 'readwrite')
    const destination = unwrap(conflicts.store)

    for (let offset = 0; offset < 50000; offset += 1000) {
      let last: IDBRequest<IDBValidKey> | undefined

      for (const [index, row] of createEvents(50000, 1000, offset).entries()) {
        if (index % 100 < conflictPercent) {
          last = destination.add({
            ownerId: row.ownerId,
            userId: `12345678901234${row.peerId}`,
            updatedAtMs: Date.now() + 1000,
            handle: 'existing',
          })
        }
      }

      await wrap(last!)
    }

    await conflicts.done
  }

  target.close()
  await legacy.put('runs', {
    ...query,
    source: 'mentions',
    runId: 'test',
    status: 'running',
    updatedAtMs: Date.now(),
  })
  const starts: number[] = []
  const phases = {
    eventRead: [] as number[],
    eventWrite: [] as number[],
    eventCleanup: [] as number[],
    read: [] as number[],
    lookup: [] as number[],
    write: [] as number[],
    cleanup: [] as number[],
  }
  const transaction = IDBDatabase.prototype.transaction

  IDBDatabase.prototype.transaction = new Proxy(transaction, {
    apply(target, database, args) {
      const start = performance.now()
      const tx: IDBTransaction = Reflect.apply(target, database, args)

      if (
        mode !== 'profiles'
        && (tx.objectStoreNames.contains('events')
          || tx.objectStoreNames.contains('ranking'))
      ) {
        const times =
          database.name === legacy.name
            ? tx.mode === 'readonly'
              ? phases.eventRead
              : phases.eventCleanup
            : phases.eventWrite

        tx.addEventListener('complete', () =>
          times.push(performance.now() - start),
        )
      }

      if (mode !== 'events' && tx.objectStoreNames.contains('profiles')) {
        const times =
          database.name === legacy.name
            ? tx.mode === 'readonly'
              ? phases.read
              : phases.cleanup
            : phases.write

        tx.addEventListener('complete', () =>
          times.push(performance.now() - start),
        )
      }

      return tx
    },
  })
  const getAll = IDBObjectStore.prototype.getAll

  IDBObjectStore.prototype.getAll = new Proxy(getAll, {
    apply(target, store, args) {
      if (
        store.transaction.db.name === legacy.name
        && (store.name === 'profiles' || store.name === 'runs')
      ) {
        starts.push(performance.now())
      }

      const start = performance.now()
      const request: IDBRequest = Reflect.apply(target, store, args)

      if (
        store.name === 'profiles'
        && store.transaction.db.name !== legacy.name
      ) {
        request.addEventListener('success', () =>
          phases.lookup.push(performance.now() - start),
        )
      }

      return request
    },
  })
  const heap = () =>
    (performance as Performance & { memory: { usedJSHeapSize: number } }).memory
      .usedJSHeapSize
  const initial = heap()
  let peak = initial
  const timer =
    mode === 'full'
      ? undefined
      : setInterval(() => {
          peak = Math.max(peak, heap())
        }, SAMPLE_MS)
  const start = performance.now()
  const db = await getCircleDatabase().finally(() => {
    clearInterval(timer)
    IDBDatabase.prototype.transaction = transaction
    IDBObjectStore.prototype.getAll = getAll
  })
  const elapsedMs = performance.now() - start
  const batches =
    mode === 'events' ? [] : starts.slice(1).map((time, i) => time - starts[i]!)

  await recoverCircleRuns()

  if (
    (await legacy.count('events'))
    || (await legacy.count('profiles'))
    || (await db.count('profiles')) !== (mode === 'events' ? 0 : 50000)
    || (mode !== 'events'
      && (await db.get('profiles', ['1', '123456789012342']))?.handle
        !== (conflictPercent ? 'existing' : 'guest'))
    || (await db.count('ranking')) !== (mode === 'profiles' ? 0 : 100000)
    || (await db.countFromIndex('runs', 'recovery'))
  ) {
    throw new Error('Incomplete migration')
  }

  legacy.close()

  return {
    elapsedMs,
    peakMiB: (peak - initial) / 1048576,
    phases,
    batches,
  }
}

export async function measureOverflow() {
  const db = await getCircleDatabase()
  const tx = db.transaction('ranking', 'readwrite')
  const store = unwrap(tx.store)

  for (let offset = 0; offset < 70000; offset += 1000) {
    let last: IDBRequest<IDBValidKey> | undefined

    for (const row of createEvents(70000, 1000, offset)) {
      row.ownerId = '999999'
      last = store.add(row, getRankingKey(row))
    }

    await wrap(last!)
  }

  await tx.done
  const samples = []
  const request = {
    ...query,
    ownerId: '999999',
    range: {
      ...query.range,
      startMs: query.range.endMs - 70000 * EVENT_INTERVAL_MS,
    },
    limit: 1000 as const,
  }
  const narrow = Uint16Array
  const original = Uint32Array
  const wide = Float64Array
  let bytes = 0

  globalThis.Uint16Array = new Proxy(narrow, {
    construct(target, args) {
      if (typeof args[0] === 'number') {
        bytes += 2 * args[0]
      }

      return Reflect.construct(target, args)
    },
  })
  globalThis.Uint32Array = new Proxy(original, {
    construct(target, args) {
      if (typeof args[0] === 'number') {
        bytes += 4 * args[0]
      }

      return Reflect.construct(target, args)
    },
  })
  globalThis.Float64Array = new Proxy(wide, {
    construct(target, args) {
      if (typeof args[0] === 'number') {
        bytes += 8 * args[0]
      }

      return Reflect.construct(target, args)
    },
  })

  try {
    await readCircle(request)
    const scanBytes = bytes

    for (let i = 0; i < 5; i++) {
      bytes = 0
      const start = performance.now()
      const result = await versioned.request(request, 'overflow')

      if (result?.participants !== 70000) {
        throw new Error('Partial projection')
      }

      samples.push({
        ms: performance.now() - start,
        scanBytes,
        projectionBytes: bytes - scanBytes,
      })
    }
  } finally {
    globalThis.Uint16Array = narrow
    globalThis.Uint32Array = original
    globalThis.Float64Array = wide
    versioned.clearSnapshot()
  }

  return samples
}

export async function measureProfileReads(stride: number, batchSize: number) {
  const ownerId = String(800000 + stride * 1000 + batchSize)
  const db = await getCircleDatabase()
  const tx = db.transaction(['ranking', 'profiles'], 'readwrite')
  const events = unwrap(tx.objectStore('ranking'))
  const profiles = unwrap(tx.objectStore('profiles'))

  for (const [i, row] of createEvents(1000, 1000).entries()) {
    row.ownerId = ownerId
    row.peerId = `1234567890123${String(100000 + i * stride)}`
    events.add(row, getRankingKey(row))
    profiles.add({
      ownerId,
      userId: row.peerId,
      handle: 'guest',
      updatedAtMs: Date.now(),
    })
  }

  await tx.done

  const samples: number[] = []

  for (let i = 0; i < 65; i++) {
    const start = performance.now()
    const { ranking } = await readCircle(
      { ...query, ownerId, limit: 1000 },
      undefined,
      undefined,
      { profileBatchSize: batchSize },
    )
    const elapsed = performance.now() - start

    if (
      ranking.length !== 1000
      || ranking.some(row => row.profile?.userId !== row.peerId)
    ) {
      throw new Error('profile batch mismatch')
    }

    if (i >= 5) {
      samples.push(elapsed)
    }
  }

  return samples
}

export async function seedWindow(
  ownerId: string,
  count: number,
  distinct: number,
  long: boolean,
) {
  const db = await getCircleDatabase()
  const tx = db.transaction('ranking', 'readwrite')
  const store = unwrap(tx.store)

  for (let offset = 0; offset < count; offset += 1024) {
    let last: IDBRequest<IDBValidKey> | undefined

    for (const row of createEvents(
      distinct,
      Math.min(1024, count - offset),
      offset,
    )) {
      row.ownerId = ownerId
      row.peerId = (long ? '12345678901234' : '') + row.peerId
      row.direction = 'incoming'
      row.occurredAtMs = query.range.endMs - Number(row.actionPostId)
      last = store.add(row, getRankingKey(row))
    }

    await wrap(last!)
  }

  await tx.done
}

export async function measureWindow(
  ownerId: string,
  count: number,
  distinct: number,
  shift: number,
) {
  const start = performance.now()
  const result = await versioned.request(
    {
      ownerId,
      limit: 1000,
      range: { ...query.range, endMs: query.range.endMs - shift },
    },
    'matrix',
  )
  const elapsed = performance.now() - start

  if (
    result?.totals.total !== count - shift
    || result.participants !== Math.min(count - shift, distinct)
    || result.ranking.length !== Math.min(1000, result.participants)
  ) {
    throw new Error('Invalid projected window')
  }

  return elapsed
}

/**
 * @param size - Number of distinct peers before the range shrinks.
 * @returns Dictionary size and isolated first lookup after containment.
 */
export function measureReentry(size: number) {
  const table = createRankingTable('0')

  for (let i = 1; i <= size; i++) {
    table.update(table.intern(`${String(i)}:`, 0), i, 'incoming', 'reply', 1)
  }

  const initial = table.bytes

  if (size >= 26216) {
    table.trim(initial - 1)
  } else {
    table.releaseIndex()
  }

  const released = table.bytes
  const key = `${String(size)}:`
  const start = performance.now()
  const slot = table.intern(key, 0)
  const elapsed = performance.now() - start

  if (slot !== size) {
    throw new Error('Lost dictionary entry')
  }

  return {
    initial,
    released,
    restored: table.bytes,
    elapsed,
  }
}

/**
 * Exercise a cancelled waiter, a smaller ranking and an independent direction.
 * @returns Time until the last subscriber settles.
 */
export async function measureStaggered() {
  resetRange()
  const start = performance.now()
  const first = versioned.request({ ...query, limit: 1000 }, 'first')

  await new Promise(resolve => setTimeout(resolve, 5))
  const shifted = {
    ...query,
    range: { ...query.range, endMs: query.range.endMs - EVENT_INTERVAL_MS },
  }
  const cancelled = versioned.request({ ...shifted, limit: 1000 }, 'cancel')
  const smaller = versioned.request({ ...shifted, limit: 500 }, 'small')
  const filtered = versioned.request(
    { ...query, direction: 'incoming' },
    'incoming',
  )

  versioned.cancel('cancel')
  const [a, b, c, d] = await Promise.all([first, cancelled, smaller, filtered])

  if (
    a?.ranking.length !== 1000
    || b !== undefined
    || c?.ranking.length !== 500
    || d?.participants !== EVENT_COUNT / 2
  ) {
    throw new Error('Staggered query mismatch')
  }

  return performance.now() - start
}

export async function seedDirectory(hitPercent: number, length: number) {
  const ownerId = String(9000000 + hitPercent * 10000 + length)
  const db = await getCircleDatabase()
  const tx = db.transaction(['ranking', 'profiles'], 'readwrite')
  const profiles = unwrap(tx.objectStore('profiles'))
  const events = unwrap(tx.objectStore('ranking'))
  const avatarUrl = 'https://pbs.twimg.com/'.padEnd(length, 'x')

  for (const [index, row] of createEvents(2000, 4000).entries()) {
    row.ownerId = ownerId
    events.add(row, getRankingKey(row))

    if (index < 2000 && index % 100 < hitPercent) {
      profiles.add({
        ownerId,
        userId: row.peerId,
        updatedAtMs: Date.now(),
        avatarUrl,
      })
    }
  }

  await tx.done
}

export async function measureDirectory(hitPercent: number, length: number) {
  const ownerId = String(9000000 + hitPercent * 10000 + length)
  const samples: number[] = []

  for (let i = 0; i < 40; i++) {
    const endMs = query.range.endMs - (i % 2) * 2000 * EVENT_INTERVAL_MS
    const start = performance.now()
    const result = await versioned.request(
      {
        ownerId,
        limit: 1000,
        range: { startMs: endMs - 2000 * EVENT_INTERVAL_MS, endMs },
      },
      String(i),
    )

    samples.push(performance.now() - start)

    if (
      result?.ranking.filter(row => row.profile?.avatarUrl?.length === length)
        .length
      !== 10 * hitPercent
    ) {
      throw new Error('Profile directory mismatch')
    }
  }

  return samples
}

export async function measureThreshold(scanMs: number) {
  const now = performance.now.bind(performance)
  const newest = query.range.endMs - 1
  const request = (index: number) => {
    const endMs = newest + 1 - index * 37 * EVENT_INTERVAL_MS

    return {
      ...query,
      limit: 1000 as const,
      range: { startMs: endMs - 1 - 39999 * EVENT_INTERVAL_MS, endMs },
    }
  }
  const window = createRankingWindow(request(0).range)
  let calls = 0
  const times: number[] = []

  for (let i = 0; i < 3; i++) {
    const start = now()

    if (!i) {
      performance.now = () => (calls++ ? scanMs : 0)
    }

    const result = await readCircle(request(i), undefined, undefined, {
      window,
    }).finally(() => {
      Reflect.deleteProperty(performance, 'now')
    })

    times.push(now() - start)

    if (
      result.participants !== 40000
      || result.ranking[0]?.lastMs !== request(i).range.endMs - 1
    ) {
      throw new Error('Invalid prefetch result')
    }

    if (
      !i
      && (calls !== 2 || window.replacements.size !== (scanMs < 64 ? 80 : 40))
    ) {
      throw new Error('Unexpected scan clock or prefetch reserve')
    }
  }

  return [...times, times.reduce((sum, time) => sum + time, 0)]
}
