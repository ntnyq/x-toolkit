import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import { partitionHistory } from '~/entrypoints/background/downloads/history'
import { createDownloadMatcher } from '~/entrypoints/background/downloads/matching'
import { createTask } from '~/features/archive/utils/task'
import {
  DOWNLOAD_ACTIONS,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { normalizeVideoTitlePreferences } from '~/schemas/preference/videoTitle'
import { createDownloadManager } from '../../entrypoints/background/downloadManager'
import { fileTasks } from '../../entrypoints/background/fileTasks'
import { normalizePreferences } from '../../features/preferences/utils/preferences'
import type { ArchiveMediaRecord } from '~/schemas/archive/model'
import type {
  DownloadRecord,
  DownloadRequest,
} from '../../features/downloads/types'
import type { DownloadPreferences } from '../../features/preferences/types'

/**
 * Valid source request reused across native download and queue scenarios.
 */
const request: DownloadRequest = {
  type: 'download-video',
  postId: '123',
  mediaIndex: 1,
  url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/test.mp4',
  author: 'ntnyq',
  createdAt: '2026-10-02T12:00:00.000Z',
}

/**
 * Creates an in-memory download manager with controllable native state and storage.
 *
 * @param overrides - Stored settings to apply over the defaults.
 * @returns The manager, adapters, recorded calls, native records, and a failure selector.
 */
function setup(overrides: Partial<DownloadPreferences> = {}) {
  const preferences = normalizePreferences(overrides)
  let saved: DownloadRecord[] = []
  let nextId = 1
  let failureUrl = ''
  const calls: Array<{
    /**
     * MP4 URL passed to the mocked native download operation.
     */
    url: string
    /**
     * Requested or simulated native filename used in filename assertions.
     */
    filename: string
    /**
     * Whether the mocked browser should be asked to open a save dialog.
     */
    saveAs: boolean
  }> = []
  const items = new Map<
    number,
    {
      /**
       * Synthetic browser download identifier assigned by the fixture.
       */
      id: number
      /**
       * Mutable native transfer state used to exercise manager state normalization.
       */
      state:
        | typeof DOWNLOAD_STATES.inProgress
        | typeof DOWNLOAD_STATES.complete
        | typeof DOWNLOAD_STATES.interrupted
      /**
       * Simulated number of bytes received by the download.
       */
      bytesReceived: number
      /**
       * Simulated expected byte count, with negative values representing unknown size.
       */
      totalBytes: number
      /**
       * Requested or simulated native filename used in filename assertions.
       */
      filename?: string
      /**
       * Optional native error code used to simulate interruption or cancellation.
       */
      error?: string
      /**
       * Whether the simulated native download is paused.
       */
      paused?: boolean
    }
  >()
  const ports = {
    /**
     * Reads an isolated copy of the fixture's persisted download records.
     *
     * @returns The cloned persisted records.
     */
    readRecords: async () => structuredClone(saved),
    /**
     * Persists an isolated snapshot in the fixture's in-memory storage.
     *
     * @param records - Owned records written by the manager.
     * @returns A promise resolving after the fixture snapshot is replaced.
     */
    async writeRecords(records: DownloadRecord[]) {
      saved = structuredClone(records)
    },
    readPreferences: async () => preferences,
    /**
     * Records a native download attempt and creates an active fixture record.
     *
     * @param options - Requested media URL, filename, and save-dialog setting.
     * @param options.url - MP4 URL used to match the configured failure case.
     * @param options.filename - Requested basename recorded for filename assertions.
     * @param options.saveAs - Save-dialog preference recorded for assertions.
     * @returns The newly assigned synthetic download identifier.
     * @throws With USER_CANCELED when the URL matches the fixture's failure selector.
     */
    async download(options: {
      /**
       * MP4 URL passed to the mocked native download operation.
       */
      url: string
      /**
       * Requested or simulated native filename used in filename assertions.
       */
      filename: string
      /**
       * Whether the mocked browser should be asked to open a save dialog.
       */
      saveAs: boolean
    }) {
      calls.push(options)

      if (options.url === failureUrl) {
        throw new Error('USER_CANCELED')
      }

      const id = nextId++

      items.set(id, {
        id,
        state: DOWNLOAD_STATES.inProgress,
        bytesReceived: 25,
        totalBytes: 100,
      })

      return id
    },
    /**
     * Looks up a synthetic native download by ID.
     *
     * @param id - Browser identifier requested by the manager.
     * @returns The matching fixture record, or an empty array after it has been erased.
     */
    search: async (id: number) => (items.has(id) ? [items.get(id)!] : []),
    /**
     * Marks an existing native fixture record as interrupted by user cancellation.
     *
     * @param id - Identifier of the fixture download to cancel.
     * @returns A promise resolving after the simulated state update.
     */
    async pause(id: number) {
      const item = items.get(id)

      if (item) {
        item.paused = true
      }
    },
    async resume(id: number) {
      const item = items.get(id)

      if (item) {
        item.paused = false
      }
    },
    async cancel(id: number) {
      const item = items.get(id)

      if (item) {
        item.state = DOWNLOAD_STATES.interrupted
        item.error = 'USER_CANCELED'
      }
    },
  }

  return {
    manager: createDownloadManager(ports),
    ports,
    items,
    calls,
    /**
     * Selects a media URL whose subsequent download attempts should be rejected.
     *
     * @param url - MP4 URL to simulate user cancellation for.
     */
    fail(url: string) {
      failureUrl = url
    },
  }
}

test('uses metadata, filename template and saved saveAs preference', async () => {
  const { manager, calls } = setup()

  expect(await manager.enqueueDownload(request)).toStrictEqual({
    ok: true,
    downloadId: 1,
  })
  expect(calls[0]?.filename).toBe('ntnyq_2026-10-02_123_1_1280x720.mp4')
  expect(calls[0]?.saveAs).toBe(false)
})

test('uses direct downloads by default and honors save-location choices for singles and batches', async () => {
  for (const saveAs of [undefined, false, true]) {
    const { manager, calls } = setup({ saveAs })

    expect((await manager.enqueueDownload(request)).ok).toBe(true)
    const results = await manager.enqueueBatch(
      [2, 3].map(mediaIndex => ({
        ...request,
        mediaIndex,
        url: request.url.replace('test.mp4', () => `${mediaIndex}.mp4`),
      })),
    )

    expect(results.map(item => item.result.ok)).toStrictEqual([true, true])
    expect(calls.length).toBe(3)

    for (const call of calls) {
      expect(call.saveAs).toBe(saveAs === true)
    }
  }
})

test('deduplicates overlapping clicks and already-running transfers', async () => {
  const { manager, calls } = setup()
  const results = await Promise.all([
    manager.enqueueDownload(request),
    manager.enqueueDownload(request),
  ])

  expect(results[0]).toStrictEqual(results[1])
  await manager.enqueueDownload(request)
  expect(calls.length).toBe(1)
})

test('restores progress from owned records after a background restart', async () => {
  const { manager, ports, items } = setup()

  await manager.enqueueDownload(request)
  const reopened = createDownloadManager(ports)

  expect((await reopened.list('123'))[0]?.bytesReceived).toBe(25)
  const item = items.get(1)!

  item.bytesReceived = 100
  item.state = DOWNLOAD_STATES.complete
  expect((await reopened.list('123'))[0]?.state).toBe(DOWNLOAD_STATES.complete)
  expect(await reopened.list('999')).toStrictEqual([])
})

test('keeps queue action IDs unique across a restart at the same clock time', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000)
  const { manager, ports, items } = setup()
  const singleSlot = {
    ...ports,
    readPreferences: async () => normalizePreferences({ concurrency: 1 }),
  }

  expect((await manager.enqueueDownload(request)).ok).toBe(true)
  const [first] = await ports.readRecords()
  const reopened = createDownloadManager(singleSlot)
  const second = await reopened.enqueueDownload({ ...request, postId: '456' })

  expect.assert(second.ok && second.downloadId < 0)
  expect(second.downloadId).not.toBe(first?.queueId)
  expect(
    await reopened.performAction(second.downloadId, DOWNLOAD_ACTIONS.cancel),
  ).toStrictEqual({
    ok: true,
  })
  expect(items.get(1)?.state).toBe(DOWNLOAD_STATES.inProgress)
  expect((await reopened.list('456'))[0]?.state).toBe(DOWNLOAD_STATES.cancelled)
})

test('keeps old history distinct when the browser reuses its native download ID', async () => {
  const { manager, ports, items } = setup()

  await ports.writeRecords([
    {
      id: 1,
      queueId: -42,
      filename: 'previous.mp4',
      request,
      state: DOWNLOAD_STATES.complete,
    },
  ])
  const next = { ...request, postId: '456' }

  expect(await manager.enqueueDownload(next)).toStrictEqual({
    ok: true,
    downloadId: 1,
  })
  expect((await manager.list('123'))[0]?.id).toBe(-42)
  expect(await manager.performAction(1, DOWNLOAD_ACTIONS.cancel)).toStrictEqual(
    { ok: true },
  )
  expect(items.get(1)?.state).toBe(DOWNLOAD_STATES.interrupted)
  expect((await manager.list('123'))[0]?.state).toBe(DOWNLOAD_STATES.complete)
})

test('reports renamed and uniquified native filenames without directory paths', async () => {
  const { manager, ports, items } = setup()

  await manager.enqueueDownload(request)
  const item = items.get(1)!

  item.filename = '/Users/review/Downloads/renamed-by-user.mp4'
  expect((await manager.list('123'))[0]?.filename).toBe('renamed-by-user.mp4')

  const reopened = createDownloadManager(ports)

  item.filename = String.raw`C:\Users\review\Downloads\video (1).mp4`
  expect((await reopened.list('123'))[0]?.filename).toBe('video (1).mp4')

  item.filename = ''
  expect((await reopened.list('123'))[0]?.filename).toBe(
    'ntnyq_2026-10-02_123_1_1280x720.mp4',
  )
  items.delete(1)
  expect((await reopened.list('123'))[0]?.filename).toBe(
    'ntnyq_2026-10-02_123_1_1280x720.mp4',
  )
})

test('cancels and retries only owned failed downloads', async () => {
  const { manager, calls } = setup()

  await manager.enqueueDownload(request)
  expect(await manager.performAction(1, DOWNLOAD_ACTIONS.cancel)).toStrictEqual(
    { ok: true },
  )
  expect((await manager.list('123'))[0]?.state).toBe(DOWNLOAD_STATES.cancelled)
  expect(await manager.performAction(1, DOWNLOAD_ACTIONS.retry)).toStrictEqual({
    ok: true,
    downloadId: 2,
  })
  expect((await manager.performAction(999, DOWNLOAD_ACTIONS.cancel)).ok).toBe(
    false,
  )
  expect((await manager.performAction(2, DOWNLOAD_ACTIONS.retry)).ok).toBe(
    false,
  )
  expect(calls.length).toBe(2)
})

test('reports native byte totals as unknown and preserves network failures', async () => {
  const { manager, items } = setup()

  await manager.enqueueDownload(request)
  const item = items.get(1)!

  item.totalBytes = -1
  expect((await manager.list('123'))[0]?.totalBytes).toBe(-1)
  item.state = DOWNLOAD_STATES.interrupted
  item.error = 'NETWORK_FAILED'
  expect((await manager.list('123'))[0]?.error).toBe('NETWORK_FAILED')
})

test('continues a batch after one failed save and reports per-video results', async () => {
  const { manager, fail, calls } = setup()
  const second = {
    ...request,
    mediaIndex: 2,
    url: request.url.replace('test.mp4', 'second.mp4'),
  }
  const third = {
    ...request,
    mediaIndex: 3,
    url: request.url.replace('test.mp4', 'third.mp4'),
  }

  fail(second.url)
  const results = await manager.enqueueBatch([request, second, third])

  expect(results.map(item => item.result.ok)).toStrictEqual([true, false, true])
  expect(calls.map(item => item.url)).toStrictEqual([
    request.url,
    second.url,
    third.url,
  ])
  expect((await manager.list('123')).length).toBe(3)
})

test('waits for each save dialog before starting the next batch item', async () => {
  const harness = setup()
  const firstStarted = createDeferred<void>()
  const releaseFirst = createDeferred<void>()
  const started: string[] = []
  const manager = createDownloadManager({
    ...harness.ports,
    /**
     * Holds the first save operation until released to verify sequential batch starts.
     *
     * @param options - Download options forwarded to the underlying fixture adapter.
     * @returns The identifier produced by the underlying download adapter.
     * @throws When the underlying fixture download fails.
     */
    async download(options) {
      started.push(options.url)

      if (started.length === 1) {
        firstStarted.resolve()
        await releaseFirst.promise
      }

      return harness.ports.download(options)
    },
  })
  const second = {
    ...request,
    mediaIndex: 2,
    url: request.url.replace('test.mp4', 'second.mp4'),
  }
  const batch = manager.enqueueBatch([request, second])

  await firstStarted.promise

  try {
    expect(started).toStrictEqual([request.url])
  } finally {
    releaseFirst.resolve()
  }

  const results = await batch

  expect(started).toStrictEqual([request.url, second.url])
  expect(results.map(result => result.mediaIndex)).toStrictEqual([1, 2])
})

test('keeps actual downloads manageable when a persistence write fails', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const harness = setup()
  let writes = 0
  const manager = createDownloadManager({
    ...harness.ports,
    /**
     * Simulates a storage failure after a native download has already started.
     *
     * @returns A rejected storage-write promise.
     * @throws Always, with the storage-full fixture error.
     */
    async writeRecords(records) {
      if (++writes === 3) {
        throw new Error('storage full')
      }

      await harness.ports.writeRecords(records)
    },
  })

  expect((await manager.enqueueDownload(request)).ok).toBe(true)
  expect(warning).toHaveBeenCalledTimes(1)
  expect((await manager.list('123'))[0]?.id).toBe(1)
  await manager.enqueueDownload(request)
  expect(harness.calls.length).toBe(1)
})

test('forgets erased browser records without controlling other downloads', async () => {
  const { manager, items } = setup()

  await manager.enqueueDownload(request)
  items.delete(1)
  expect((await manager.list('123'))[0]?.state).toBe(DOWNLOAD_STATES.missing)
  expect((await manager.performAction(1, DOWNLOAD_ACTIONS.cancel)).ok).toBe(
    false,
  )
})

test('persists cross-post queue admission before starting and respects concurrency', async () => {
  const { ports, calls } = setup({ concurrency: 2 })
  const manager = createDownloadManager({
    ...ports,
    async download(options) {
      const saved = await ports.readRecords()

      expect(saved.length).toBe(5)
      expect(saved.some(record => record.id < 0 && record.starting)).toBe(true)

      return ports.download(options)
    },
  })
  const results = await manager.enqueueBatch(
    Array.from({ length: 5 }, (_, index) => ({
      ...request,
      postId: String(index + 1),
    })),
  )

  expect(calls.length).toBe(2)
  expect(results.every(result => result.result.ok)).toBe(true)
  expect(results.map(result => result.postId)).toStrictEqual([
    '1',
    '2',
    '3',
    '4',
    '5',
  ])
  const statuses = await manager.list()

  expect(
    statuses.filter(status => status.state === DOWNLOAD_STATES.queued).length,
  ).toBe(3)
  expect(
    statuses.filter(status => status.state === DOWNLOAD_STATES.inProgress)
      .length,
  ).toBe(2)
  expect(
    statuses.every(status => status.author === 'ntnyq' && status.startedAt > 0),
  ).toBe(true)
})

test('advances a durable queue after completion and worker restart without UI polling', async () => {
  const { manager, ports, items, calls } = setup({ concurrency: 1 })

  await manager.enqueueBatch([
    request,
    { ...request, postId: '456' },
    { ...request, postId: '789' },
  ])
  expect(calls.length).toBe(1)
  items.get(1)!.state = DOWNLOAD_STATES.complete
  const reopened = createDownloadManager(ports)

  await reopened.refresh()
  expect(calls.length).toBe(2)
  expect(
    (await reopened.list()).filter(
      status => status.state === DOWNLOAD_STATES.queued,
    ).length,
  ).toBe(1)
  items.get(2)!.state = DOWNLOAD_STATES.interrupted
  await reopened.refresh(2)
  expect(calls.length).toBe(3)
  await reopened.refresh(900)
  expect(calls.length).toBe(3)
})

test('serializes simultaneous admission so distinct requests cannot exceed the transfer limit', async () => {
  const { manager, calls } = setup({ concurrency: 1 })
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, index) =>
      manager.enqueueDownload({ ...request, postId: String(index + 1) }),
    ),
  )

  expect(results.every(result => result.ok)).toBe(true)
  expect(calls.length).toBe(1)
  expect(
    (await manager.list()).filter(
      status => status.state === DOWNLOAD_STATES.queued,
    ).length,
  ).toBe(5)
})

test('pauses queued and native tasks and queues native resumes behind the concurrency limit', async () => {
  const { manager, items, calls } = setup({ concurrency: 1 })

  await manager.enqueueBatch([request, { ...request, postId: '456' }])
  const queued = (await manager.list()).find(
    status => status.state === DOWNLOAD_STATES.queued,
  )!

  await manager.performAction(queued.id, DOWNLOAD_ACTIONS.pause)
  expect((await manager.list())[0]?.state).toBe(DOWNLOAD_STATES.paused)
  await manager.performAction(1, DOWNLOAD_ACTIONS.pause)
  expect(calls.length).toBe(1)
  expect(items.get(1)?.paused).toBe(true)
  await manager.performAction(queued.id, DOWNLOAD_ACTIONS.resume)
  expect(calls.length).toBe(2)
  await manager.performAction(1, DOWNLOAD_ACTIONS.resume)
  expect((await manager.list()).find(status => status.id === 1)?.state).toBe(
    DOWNLOAD_STATES.queued,
  )
  expect(items.get(1)?.paused).toBe(true)
  await manager.performAction(2, DOWNLOAD_ACTIONS.cancel)
  expect(items.get(1)?.paused).toBe(false)
  expect((await manager.list()).find(status => status.id === 1)?.state).toBe(
    DOWNLOAD_STATES.inProgress,
  )
})

test('cancels queued work without native calls and preserves active tasks when clearing history', async () => {
  const { manager, calls } = setup({ concurrency: 1 })

  await manager.enqueueBatch([
    request,
    { ...request, postId: '456' },
    { ...request, postId: '789' },
  ])
  const queued = (await manager.list()).filter(
    status => status.state === DOWNLOAD_STATES.queued,
  )

  await manager.performAction(queued[0]!.id, DOWNLOAD_ACTIONS.cancel)
  await manager.performAction(queued[1]!.id, DOWNLOAD_ACTIONS.pause)
  expect(await manager.clearHistory([1, queued[1]!.id, 999])).toBe(0)
  expect(await manager.clearHistory()).toBe(1)
  expect((await manager.list()).length).toBe(2)
  expect(calls.length).toBe(1)

  for (const action of [
    DOWNLOAD_ACTIONS.pause,
    DOWNLOAD_ACTIONS.resume,
    DOWNLOAD_ACTIONS.cancel,
    DOWNLOAD_ACTIONS.retry,
  ] as const) {
    expect(await manager.performAction(999, action)).toStrictEqual({
      ok: false,
      error: 'foreignDownload',
    })
  }
})

test('warns about completed media across quality URLs and requires explicit repeat confirmation', async () => {
  const { manager, items, calls } = setup()

  await manager.enqueueDownload(request)
  items.get(1)!.state = DOWNLOAD_STATES.complete
  expect(
    await manager.enqueueDownload({
      ...request,
      url: request.url.replace('1280x720', '1920x1080'),
    }),
  ).toStrictEqual({ ok: false, error: 'duplicateDownload' })
  items.delete(1)
  expect(await manager.enqueueDownload(request)).toStrictEqual({
    ok: false,
    error: 'duplicateDownload',
  })
  expect(await manager.enqueueDownload(request, { force: true })).toStrictEqual(
    {
      ok: true,
      downloadId: 2,
    },
  )
  expect(calls.length).toBe(2)
})

test('allows an explicit retry of a failed repeat while still prompting on new duplicate requests', async () => {
  const { manager, items } = setup()

  await manager.enqueueDownload(request)
  items.get(1)!.state = DOWNLOAD_STATES.complete
  await manager.enqueueDownload(request, { force: true })
  items.get(2)!.state = DOWNLOAD_STATES.interrupted

  expect(await manager.enqueueDownload(request)).toStrictEqual({
    ok: false,
    error: 'duplicateDownload',
  })
  expect(await manager.performAction(2, DOWNLOAD_ACTIONS.retry)).toStrictEqual({
    ok: true,
    downloadId: 3,
  })
})

test('recovers damaged queue metadata while discarding invalid sources and repeated IDs', async () => {
  const { ports, calls } = setup()
  const record = {
    id: -7,
    request: { ...request, force: true, url: `${request.url}#preview` },
    filename: 'video.mp4',
    displayFilename: 'videos\\renamed.mp4',
    state: 'invalid',
    queueId: 42,
    starting: 'true',
    saveAs: 1,
    startedAt: Number.NaN,
    bytesReceived: '25',
    totalBytes: Infinity,
    error: {},
  }
  const manager = createDownloadManager({
    ...ports,
    async readRecords() {
      return [
        {
          ...record,
          request: { ...request, url: 'https://example.org/a.mp4' },
        },
        record,
        { ...record, state: DOWNLOAD_STATES.queued },
        { ...record, id: -8, filename: null },
      ]
    },
  })

  await manager.refresh()
  expect(calls).toHaveLength(0)
  const saved = await ports.readRecords()

  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({
    id: -7,
    queueId: -7,
    state: DOWNLOAD_STATES.interrupted,
    startedAt: 0,
    bytesReceived: 0,
    totalBytes: -1,
    saveAs: false,
    displayFilename: 'renamed.mp4',
  })
  expect(saved[0]?.request).toStrictEqual(request)
  expect(saved[0]?.starting).toBeUndefined()
  expect(saved[0]?.error).toBeUndefined()
})

test('recovers an ambiguous native-start handoff as an explicit retry instead of duplicating it', async () => {
  const { ports, calls } = setup()

  await ports.writeRecords([
    {
      id: -1,
      filename: 'queued.mp4',
      request,
      state: DOWNLOAD_STATES.queued,
      starting: true,
    },
  ])
  const manager = createDownloadManager(ports)

  await manager.refresh()
  expect(calls.length).toBe(0)
  const [status] = await manager.list()

  expect(status?.state).toBe(DOWNLOAD_STATES.interrupted)
  expect(status?.error).toBe('START_INTERRUPTED')
  expect((await manager.performAction(-1, DOWNLOAD_ACTIONS.retry)).ok).toBe(
    true,
  )
  expect(calls.length).toBe(1)
})

test('rejects queue admission before native effects when the initial storage write fails', async () => {
  const { ports, calls } = setup()
  const manager = createDownloadManager({
    ...ports,
    async writeRecords() {
      throw new Error('storage full')
    },
  })

  expect(await manager.enqueueDownload(request)).toStrictEqual({
    ok: false,
    error: 'storage full',
  })
  expect(calls.length).toBe(0)
})

test('bounds terminal history without pruning active tasks or scanning completed native records', async () => {
  const { ports } = setup()

  await ports.writeRecords([
    ...Array.from({ length: 220 }, (_, index) => ({
      id: index + 1001,
      filename: 'complete.mp4',
      request: { ...request, postId: String(index + 1) },
      state: DOWNLOAD_STATES.complete,
    })),
    { id: -1, filename: 'paused.mp4', request, state: DOWNLOAD_STATES.paused },
  ])
  const manager = createDownloadManager({
    ...ports,
    async search() {
      throw new Error('completed history must use its persisted snapshot')
    },
  })
  const statuses = await manager.list()

  expect(statuses.length).toBe(201)
  expect(
    statuses.filter(status => status.state === DOWNLOAD_STATES.paused).length,
  ).toBe(1)
  expect(statuses.some(status => status.id === 1001)).toBe(false)
  expect(statuses.some(status => status.id === 1021)).toBe(true)
  expect((await ports.readRecords()).length).toBe(201)
})

test('limits outstanding work to one thousand while allowing existing task reuse', async () => {
  const { ports, calls } = setup()

  await ports.writeRecords(
    Array.from({ length: 1000 }, (_, index) => ({
      id: -(index + 1),
      filename: 'paused.mp4',
      request: { ...request, postId: String(index + 1) },
      state: DOWNLOAD_STATES.paused,
    })),
  )
  const manager = createDownloadManager(ports)

  expect(
    await manager.enqueueDownload({ ...request, postId: '1001' }),
  ).toStrictEqual({
    ok: false,
    error: 'queueFull',
  })
  expect((await manager.enqueueDownload({ ...request, postId: '1' })).ok).toBe(
    true,
  )
  expect(calls.length).toBe(0)
  await manager.performAction(-1, DOWNLOAD_ACTIONS.cancel)
  expect(
    (await manager.enqueueDownload({ ...request, postId: '1001' })).ok,
  ).toBe(true)
  expect(calls.length).toBe(1)
})

test('recovers a failed handoff write on listing and retains queued action aliases after restart', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { ports, calls, items } = setup()
  let writes = 0
  const manager = createDownloadManager({
    ...ports,
    async writeRecords(records) {
      if (++writes === 2) {
        throw new Error('temporary storage failure')
      }

      await ports.writeRecords(records)
    },
  })
  const result = await manager.enqueueDownload(request)

  expect.assert(result.ok)
  expect(result.downloadId).toBeLessThan(0)
  expect(calls.length).toBe(0)
  expect((await manager.list())[0]?.state).toBe(DOWNLOAD_STATES.inProgress)
  expect(calls.length).toBe(1)
  expect(
    await manager.performAction(result.downloadId, DOWNLOAD_ACTIONS.pause),
  ).toStrictEqual({
    ok: true,
  })
  expect(items.get(1)?.paused).toBe(true)
  const reopened = createDownloadManager(ports)

  expect(
    await reopened.performAction(result.downloadId, DOWNLOAD_ACTIONS.resume),
  ).toStrictEqual({
    ok: true,
  })
  expect(items.get(1)?.paused).toBe(false)
})

test('keeps a native transfer manageable when the browser refuses to resume it', async () => {
  const { ports, items } = setup()
  const manager = createDownloadManager({
    ...ports,
    async resume() {
      throw new Error('NETWORK_FAILED')
    },
  })

  await manager.enqueueDownload(request)
  await manager.performAction(1, DOWNLOAD_ACTIONS.pause)
  expect(await manager.performAction(1, DOWNLOAD_ACTIONS.resume)).toStrictEqual(
    {
      ok: false,
      error: 'NETWORK_FAILED',
    },
  )
  expect(items.get(1)?.paused).toBe(true)
  expect(await manager.clearHistory()).toBe(0)
  expect((await manager.list())[0]?.state).toBe(DOWNLOAD_STATES.paused)
})

test('keeps admitted tasks and successful actions available during a preference read failure', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { ports, calls } = setup({ concurrency: 1 })
  let reads = 0
  let canRead = true
  const manager = createDownloadManager({
    ...ports,
    async readPreferences() {
      reads++

      if (!canRead) {
        throw new Error('temporary preference read failure')
      }

      return ports.readPreferences()
    },
  })

  const results = await manager.enqueueBatch([
    request,
    { ...request, postId: '456' },
  ])

  expect(results.every(({ result }) => result.ok)).toBe(true)
  expect(reads).toBe(1)
  expect(calls.length).toBe(1)

  canRead = false
  expect(await manager.performAction(1, DOWNLOAD_ACTIONS.cancel)).toStrictEqual(
    { ok: true },
  )
  expect((await manager.list()).map(item => item.state)).toStrictEqual([
    DOWNLOAD_STATES.queued,
    DOWNLOAD_STATES.cancelled,
  ])

  canRead = true
  await manager.refresh()
  expect(calls.length).toBe(2)
  expect((await manager.list())[0]?.state).toBe(DOWNLOAD_STATES.inProgress)
})

test('identifies completed videos by stable media ID across positions and shared posts', async () => {
  const { manager, items, calls } = setup()
  const video = { ...request, mediaId: '555' }

  await manager.enqueueDownload(video)
  expect(await manager.enqueueDownload({ ...video, mediaIndex: 2 })).toEqual({
    ok: true,
    downloadId: 1,
  })
  items.get(1)!.state = DOWNLOAD_STATES.complete
  expect(
    await manager.enqueueDownload({ ...video, postId: '789', mediaIndex: 2 }),
  ).toEqual({ ok: false, error: 'duplicateDownload' })
  expect(await manager.enqueueDownload({ ...video, mediaId: '666' })).toEqual({
    ok: true,
    downloadId: 2,
  })
  expect(calls).toHaveLength(2)
})

test('HLS uses one workspace, survives worker restart and handles cancellation, retry and tab closure', async () => {
  const { ports, calls } = setup({ concurrency: 2 })
  let tabId = 40
  const cancelHls = vi.fn()
  const options = {
    ...ports,
    openHls: async () => ++tabId,
    cancelHls,
    ownsHlsTab: async () => true,
  }
  const hls = {
    type: 'download-hls',
    postId: '123',
    mediaIndex: 1,
    mediaId: 'auto-1',
    kind: MEDIA_KINDS.video,
    quality: 'highest',
  } as const
  const manager = createDownloadManager(options)

  await manager.enqueueBatch(
    [hls, { ...hls, postId: '456' }, { ...request, postId: '789' }],
    { sourceTabId: 7 },
  )
  expect(calls).toHaveLength(1)
  const [mp4, second, first] = await manager.list()

  expect(mp4?.state).toBe(DOWNLOAD_STATES.inProgress)
  expect(second?.state).toBe(DOWNLOAD_STATES.queued)
  expect(first?.state).toBe(DOWNLOAD_STATES.inProgress)
  expect.assert(first && second)
  expect(await manager.claimHls({ id: first.id, tabId: 41 })).toMatchObject({
    sourceTabId: 7,
  })
  const restored = createDownloadManager(options)

  expect(await restored.claimHls({ id: first.id, tabId: 41 })).toBeUndefined()
  expect(
    await restored.performAction(first.id, DOWNLOAD_ACTIONS.pause),
  ).toEqual({
    ok: false,
    error: 'pauseUnavailable',
  })
  expect(
    await restored.performAction(first.id, DOWNLOAD_ACTIONS.cancel),
  ).toEqual({ ok: true })
  expect(cancelHls).toHaveBeenCalledWith(first.id)
  expect(await restored.claimHls({ id: second.id, tabId: 42 })).toBeDefined()
  expect(
    await restored.performAction(first.id, DOWNLOAD_ACTIONS.retry),
  ).toMatchObject({
    ok: true,
  })
  await restored.releaseTab(42)
  expect((await restored.list()).map(row => row.state)).toEqual([
    DOWNLOAD_STATES.inProgress,
    DOWNLOAD_STATES.inProgress,
    DOWNLOAD_STATES.interrupted,
    DOWNLOAD_STATES.cancelled,
  ])
  expect(await restored.clearHistory()).toBe(2)
  expect(calls).toHaveLength(1)
})

const poster = {
  type: 'download-image',
  kind: MEDIA_KINDS.poster,
  postId: '123',
  mediaIndex: 1,
  url: 'https://pbs.twimg.com/media/image?format=png&name=orig',
} as const

function setupFiles() {
  const sources = new Map<number, typeof poster>()
  const save = vi.fn<typeof fileTasks.downloadImage>()
  const files = {
    ...fileTasks,
    hasImagePermission: async () => true,
    clearLegacyDownloads: async () => {},
    hasLegacyDownload: async () => false,
    storeImageRequests: vi.fn(async (images: Map<number, DownloadRequest>) => {
      for (const id of images.keys()) {
        sources.set(id, poster)
      }
    }),
    readImageRequest: async (record: DownloadRecord) => sources.get(record.id),
    async removeImageRequests(ids: number[]) {
      for (const id of ids) {
        sources.delete(id)
      }
    },
    downloadImage: save,
    openGifJobPage: async () => 8,
    sendGifTaskAction: vi.fn(async () => true),
  }

  return {
    files,
    save,
  }
}

test('leaving an image permission page releases its batch and allows another prompt', async () => {
  const { ports } = setup()
  const { files, save } = setupFiles()
  const ownsTab = vi.fn(async () => true)
  const openImageAccessPage = vi.fn(async () => 17)
  const manager = createDownloadManager({
    ...ports,
    files: {
      ...files,
      hasImagePermission: async () => false,
      openImageAccessPage,
      ownsTab,
    },
  })

  await manager.enqueueBatch([
    poster,
    { ...poster, mediaIndex: 2, url: 'https://pbs.twimg.com/media/second.png' },
  ])
  await manager.releaseTab(17, true)
  expect((await manager.list()).map(item => item.state)).toEqual([
    DOWNLOAD_STATES.queued,
    DOWNLOAD_STATES.queued,
  ])
  ownsTab.mockResolvedValue(false)
  await manager.releaseTab(17, true)
  expect(ownsTab).toHaveBeenCalledWith(17, true)
  expect((await manager.list()).map(item => item.state)).toEqual([
    DOWNLOAD_STATES.interrupted,
    DOWNLOAD_STATES.interrupted,
  ])
  await manager.enqueueDownload(poster)
  expect(openImageAccessPage).toHaveBeenCalledTimes(2)
  expect(save).not.toHaveBeenCalled()
})

test('leaving an HLS task before it claims the job frees the next slot', async () => {
  const { ports } = setup()
  const ownsHlsTab = vi.fn(async () => true)
  let tabId = 20
  const manager = createDownloadManager({
    ...ports,
    openHls: async () => ++tabId,
    ownsHlsTab,
  })
  const video = {
    type: 'download-hls',
    postId: '123',
    mediaIndex: 1,
    mediaId: 'auto-1',
    kind: MEDIA_KINDS.video,
    quality: 'highest',
  } as const

  await manager.enqueueBatch([video, { ...video, postId: '456' }], {
    sourceTabId: 7,
  })
  await manager.releaseTab(21, true)
  const [next, first] = await manager.list()

  expect.assert(first && next)
  expect(first.state).toBe(DOWNLOAD_STATES.inProgress)
  ownsHlsTab.mockResolvedValue(false)
  await manager.releaseTab(21, true)
  expect(ownsHlsTab).toHaveBeenCalledWith({ id: first.id, tabId: 21 })
  expect(await manager.claimHls({ id: first.id, tabId: 21 })).toBeUndefined()
  expect(await manager.claimHls({ id: next.id, tabId: 22 })).toBeDefined()
})

test('reserves the stable image identity without retaining its URL in a file task', async () => {
  const { ports } = setup()
  const { files } = setupFiles()
  const manager = createDownloadManager({ ...ports, files })
  const reserve = vi.fn(async () => {})

  await manager.enqueueDownload(
    { ...poster, kind: MEDIA_KINDS.photo, mediaId: '1234' },
    { onReserved: reserve },
  )
  expect(reserve).toHaveBeenCalledWith([
    expect.objectContaining({
      request: expect.objectContaining({
        type: 'file-task',
        kind: MEDIA_KINDS.photo,
        mediaId: '1234',
      }),
    }),
  ])
  expect(await ports.readRecords()).toMatchObject([
    { request: { mediaId: '1234' } },
  ])
})

test('a poster reuses one queue ID, cancels independently of its video and ignores late saves', async () => {
  const { ports, items } = setup({ concurrency: 1 })
  const { files, save } = setupFiles()
  const first =
    createDeferred<Awaited<ReturnType<typeof files.downloadImage>>>()
  const image = { filename: 'image.png', bytes: 30, size: 'orig' } as const

  save.mockReturnValueOnce(first.promise).mockResolvedValue(image)
  const manager = createDownloadManager({ ...ports, files })
  const result = await manager.enqueueDownload(poster)

  expect.assert(result.ok)
  expect(await manager.enqueueDownload(poster, { force: true })).toEqual(result)
  await manager.enqueueDownload(request)
  expect(
    await manager.performAction(result.downloadId, DOWNLOAD_ACTIONS.pause),
  ).toMatchObject({ ok: false })
  expect(
    await manager.performAction(result.downloadId, DOWNLOAD_ACTIONS.cancel),
  ).toEqual({
    ok: true,
  })
  expect(save.mock.calls[0]?.[1].signal.aborted).toBe(true)
  first.resolve(image)
  expect(await manager.list()).toMatchObject([
    { state: DOWNLOAD_STATES.inProgress },
    { state: DOWNLOAD_STATES.cancelled, imageKind: 'poster' },
  ])
  items.get(1)!.state = DOWNLOAD_STATES.complete
  await manager.refresh(1)
  const retry = await manager.performAction(
    result.downloadId,
    DOWNLOAD_ACTIONS.retry,
  )

  expect.assert(retry.ok && 'downloadId' in retry)
  expect(await manager.list()).toMatchObject([
    {
      state: DOWNLOAD_STATES.complete,
      imageSize: 'orig',
      filename: 'image.png',
    },
    { state: DOWNLOAD_STATES.complete },
    { state: DOWNLOAD_STATES.cancelled },
  ])
  expect(JSON.stringify(await ports.readRecords())).not.toContain(
    'pbs.twimg.com',
  )
  expect(await manager.enqueueDownload(poster)).toEqual({
    ok: false,
    error: 'duplicateDownload',
  })
  expect(await manager.clearHistory([retry.downloadId])).toBe(1)
  expect(await manager.enqueueDownload(poster)).toMatchObject({ ok: true })
})

test('restart restores queued images from session and interrupts an ambiguous save without replaying it', async () => {
  const { ports, items } = setup({ concurrency: 1 })
  const { files, save } = setupFiles()

  save.mockReturnValue(new Promise(() => {}))
  await createDownloadManager({ ...ports, files }).enqueueBatch([
    request,
    poster,
  ])
  items.get(1)!.state = DOWNLOAD_STATES.complete
  const restored = createDownloadManager({ ...ports, files })

  await restored.refresh()
  expect(save).toHaveBeenCalledOnce()
  expect(await createDownloadManager({ ...ports, files }).list()).toMatchObject(
    [
      { state: DOWNLOAD_STATES.interrupted },
      { state: DOWNLOAD_STATES.complete },
    ],
  )
  expect(save).toHaveBeenCalledOnce()
})

test('only one ready GIF occupies a slot and later videos cannot skip a ready GIF', async () => {
  const { ports, items } = setup({ concurrency: 2, gifDownloadFormat: 'gif' })
  const { files } = setupFiles()
  const manager = createDownloadManager({ ...ports, files })
  const gif = { ...request, kind: MEDIA_KINDS.animatedGif } as const

  await manager.enqueueBatch([
    request,
    { ...request, postId: '234' },
    gif,
    { ...gif, mediaIndex: 2 },
    { ...request, postId: '456' },
  ])
  const [, second, first] = await manager.list()

  expect.assert(first && second)
  const pageId = crypto.randomUUID()

  await manager.bindGifPage(8, pageId)
  expect(
    await manager.markGifReady({
      id: first.id,
      tabId: 9,
      pageId,
      retry: false,
    }),
  ).toBe(false)
  await manager.markGifReady({ id: first.id, tabId: 8, pageId, retry: false })
  await manager.markGifReady({ id: second.id, tabId: 8, pageId, retry: false })
  expect(files.sendGifTaskAction).not.toHaveBeenCalled()
  items.get(1)!.state = DOWNLOAD_STATES.complete
  await manager.refresh(1)
  expect(files.sendGifTaskAction).toHaveBeenCalledWith(
    first.id,
    FILE_JOB_ACTIONS.start,
    pageId,
  )
  items.get(2)!.state = DOWNLOAD_STATES.complete
  await manager.refresh(2)
  expect(files.sendGifTaskAction).toHaveBeenCalledOnce()
  expect(items.has(3)).toBe(true)
  await manager.updateTask({
    id: first.id,
    tabId: 8,
    update: { state: DOWNLOAD_STATES.complete, filename: 'done.gif', bytes: 4 },
    format: 'gif',
    pageId,
  })
  expect(files.sendGifTaskAction).toHaveBeenCalledWith(
    second.id,
    FILE_JOB_ACTIONS.start,
    pageId,
  )
})

test('restart preserves terminal task states even when an old task tab still exists', async () => {
  const { ports } = setup()

  await ports.writeRecords([
    {
      id: -1,
      taskTabId: 12,
      state: DOWNLOAD_STATES.cancelled,
      filename: 'sample.mp4',
      request: {
        type: 'download-hls',
        postId: '123',
        mediaIndex: 1,
        mediaId: '555',
        kind: MEDIA_KINDS.video,
        quality: 'highest',
      },
    },
    {
      id: -2,
      taskTabId: 13,
      state: DOWNLOAD_STATES.interrupted,
      filename: 'sample.jpg',
      request: {
        type: 'file-task',
        postId: '123',
        mediaIndex: 2,
        kind: MEDIA_KINDS.photo,
      },
    },
  ])
  const manager = createDownloadManager({
    ...ports,
    ownsHlsTab: async () => true,
    files: { ...fileTasks, ownsTab: async () => true },
  })

  expect(await manager.list()).toMatchObject([
    { id: -2, state: DOWNLOAD_STATES.interrupted },
    { id: -1, state: DOWNLOAD_STATES.cancelled },
  ])
})

function archiveFixture() {
  const task = createTask(
    {
      type: 'archive-create',
      source: 'page',
      profile: { author: 'ntnyq', userId: '12' },
      options: {
        scope: { mode: 'all' },
        kinds: ['original'],
        formats: ['video'],
        layout: 'month',
        skip: true,
        stream: false,
        text: false,
      },
      budget: 1,
    },
    normalizePreferences({ saveAs: true, filenameTemplate: '{postId}' }),
  )
  const submission = crypto.randomUUID()
  const item: ArchiveMediaRecord = {
    schemaVersion: 1,
    taskId: task.id,
    postId: '123',
    index: 1,
    format: 'video',
    status: 'queued',
    key: `12:${'a'.repeat(64)}`,
    attempts: 1,
    sort: 'test',
    directory: 'X-Toolkit/ntnyq/2026/10/',
    submission,
  }

  return {
    task,
    item,
    submission,
  }
}

test('archive holds its receipt across a restart and manual queue history clearing', async () => {
  const { manager, ports, items, calls } = setup()
  const { task, item, submission } = archiveFixture()

  await manager.enqueueArchive(task, [item], [request])
  expect(calls[0]).toMatchObject({
    filename: 'X-Toolkit/ntnyq/2026/10/123.mp4',
    saveAs: true,
  })
  await manager.enqueueDownload(request)
  await manager.controlArchive(new Set([submission]), DOWNLOAD_ACTIONS.cancel)
  expect(items.get(1)?.state).toBe(DOWNLOAD_STATES.inProgress)
  const native = items.get(1)

  if (!native) {
    throw new Error('native download missing')
  }

  native.state = DOWNLOAD_STATES.complete
  native.filename = `/Downloads/${item.directory}123 (1).mp4`
  const restored = createDownloadManager(ports)

  await restored.refresh()
  expect(await restored.clearHistory()).toBe(0)
  expect((await restored.getArchiveSnapshot()).records[0]).toMatchObject({
    id: 1,
    state: DOWNLOAD_STATES.complete,
    archiveRefs: [submission],
    savedPath: `${item.directory}123 (1).mp4`,
    displayFilename: '123 (1).mp4',
  })
  expect(JSON.stringify(await ports.readRecords())).not.toContain('/Downloads/')
  await restored.acknowledgeArchiveSubmissions(new Set([submission]))
  expect(await restored.clearHistory()).toBe(1)
})

test.each([DOWNLOAD_ACTIONS.pause, DOWNLOAD_ACTIONS.cancel] as const)(
  'archive %s does not dispatch queued items in the mixed batch',
  async action => {
    const { ports, calls } = setup({ concurrency: 1 })
    const { files, save } = setupFiles()
    const openHls = vi.fn(async () => 9)
    const manager = createDownloadManager({ ...ports, files, openHls })
    const { task, item } = archiveFixture()

    task.tabId = 7
    task.settings.gifDownloadFormat = 'gif'
    const requests: DownloadRequest[] = [
      request,
      { ...request, postId: '2' },
      { ...request, postId: '3' },
      poster,
      { ...request, kind: MEDIA_KINDS.animatedGif, postId: '4' },
      {
        type: 'download-hls',
        postId: '5',
        mediaId: '55',
        kind: MEDIA_KINDS.video,
        mediaIndex: 1,
        quality: 'highest',
      },
    ]
    const items = requests.map((row, index) => ({
      ...item,
      postId: row.postId,
      key: `12:${String(index).repeat(64)}`,
      submission: crypto.randomUUID(),
    }))
    const refs = new Set(items.map(row => row.submission))
    const results = await manager.enqueueArchive(task, items, requests)
    const gif = results[4]?.result
    const pageId = crypto.randomUUID()

    expect.assert(gif?.ok)
    await manager.bindGifPage(8, pageId)
    await manager.markGifReady({
      id: gif.downloadId,
      tabId: 8,
      pageId,
      retry: false,
    })
    expect(calls).toHaveLength(1)
    await manager.controlArchive(refs, action)
    expect(calls).toHaveLength(1)
    expect(save).not.toHaveBeenCalled()
    expect(openHls).not.toHaveBeenCalled()
    expect(files.sendGifTaskAction).not.toHaveBeenCalledWith(
      gif.downloadId,
      FILE_JOB_ACTIONS.start,
      pageId,
    )
    expect((await manager.list()).map(row => row.state)).toEqual(
      Array.from({ length: 6 }, () =>
        action === DOWNLOAD_ACTIONS.pause
          ? DOWNLOAD_STATES.paused
          : DOWNLOAD_STATES.cancelled,
      ),
    )

    await manager.controlArchive(refs, DOWNLOAD_ACTIONS.resume)
    expect((await manager.list()).map(row => row.state)).toEqual(
      action === DOWNLOAD_ACTIONS.pause
        ? [
            DOWNLOAD_STATES.queued,
            DOWNLOAD_STATES.queued,
            DOWNLOAD_STATES.queued,
            DOWNLOAD_STATES.queued,
            DOWNLOAD_STATES.queued,
            DOWNLOAD_STATES.inProgress,
          ]
        : Array.from({ length: 6 }, () => DOWNLOAD_STATES.cancelled),
    )
  },
)

test('archive reuse requires the same destination and rendition and preserves shared ownership', async () => {
  const { manager, calls, items } = setup({ concurrency: 4 })
  const { task, item, submission } = archiveFixture()
  const video = { ...request, mediaId: '555' }
  const other = { ...video, url: video.url.replace('1280x720', '640x360') }

  await manager.enqueueDownload(video)
  await manager.enqueueArchive(task, [item], [other])
  await manager.enqueueArchive(
    task,
    [{ ...item, submission: crypto.randomUUID() }],
    [video],
  )
  await manager.enqueueArchive(
    task,
    [
      {
        ...item,
        directory: 'X-Toolkit/ntnyq/',
        submission: crypto.randomUUID(),
      },
    ],
    [other],
  )
  await manager.enqueueArchive(
    task,
    [{ ...item, submission: crypto.randomUUID() }],
    [other],
  )
  expect(calls).toHaveLength(4)
  expect(calls[1]).toMatchObject({
    url: other.url,
    filename: `${item.directory}123.mp4`,
  })
  await manager.controlArchive(new Set([submission]), DOWNLOAD_ACTIONS.cancel)
  expect(items.get(2)?.state).toBe(DOWNLOAD_STATES.inProgress)
  expect(
    (await manager.getArchiveSnapshot()).records.map(row => row.id),
  ).toEqual([2, 3, 4])
})

test('retrying an archived broadcast restores its source and output settings without reusing the receipt', async () => {
  const { ports } = setup()
  const { task, item, submission } = archiveFixture()
  const openHls = vi.fn(async () => 8)
  const manager = createDownloadManager({ ...ports, openHls })
  const replay = { ...item, format: 'replay', broadcastId: 'abc456' } as const
  const hls = {
    type: 'download-hls',
    postId: '123',
    mediaIndex: 1,
    kind: MEDIA_KINDS.video,
    mediaId: 'broadcast-abc456',
    quality: '720p',
  } as const

  task.tabId = 7
  const [entry] = await manager.enqueueArchive(task, [replay], [hls])

  expect.assert(entry?.result.ok)
  await manager.releaseTab(8)
  await manager.acknowledgeArchiveSubmissions(new Set([submission]))
  const restored = createDownloadManager({ ...ports, openHls })
  const id = entry.result.downloadId

  expect(await restored.findRetrySource(id)).toEqual({
    type: 'replay',
    broadcastId: 'abc456',
  })
  const retry = await restored.performAction(id, DOWNLOAD_ACTIONS.retry, {
    retryTabId: 9,
  })

  expect.assert(retry.ok && 'downloadId' in retry)
  expect(openHls).toHaveBeenLastCalledWith(hls, {
    id: retry.downloadId,
    broadcastId: 'abc456',
    sourceTabId: 9,
  })
  expect(
    await restored.claimHls({ id: retry.downloadId, tabId: 8 }),
  ).toMatchObject({
    broadcastId: 'abc456',
    directory: item.directory,
    filenameTemplate: '{postId}',
    saveAs: true,
  })
  expect((await restored.getArchiveSnapshot()).records).toHaveLength(0)
})

test('polling only persists durable changes and keeps live progress in memory', async () => {
  const { ports, items } = setup()
  const write = vi.spyOn(ports, 'writeRecords')
  const manager = createDownloadManager(ports)

  for (let i = 0; i < 10; i++) {
    await manager.list()
  }

  expect(write).not.toHaveBeenCalled()
  await manager.enqueueDownload(request)
  write.mockClear()
  const native = items.get(1)

  expect.assert(native)
  native.bytesReceived = 70
  expect(await manager.getHistorySnapshot()).toMatchObject([
    { bytesReceived: 70 },
  ])
  expect(await manager.list()).toMatchObject([{ bytesReceived: 70 }])
  await manager.refresh(1)
  expect(write).not.toHaveBeenCalled()
  native.state = DOWNLOAD_STATES.complete
  native.filename = '/Downloads/unique.mp4'
  await manager.list()
  await manager.list()
  await createDownloadManager(ports).list()
  expect(write).toHaveBeenCalledOnce()
  expect(await ports.readRecords()).toMatchObject([
    {
      state: DOWNLOAD_STATES.complete,
      displayFilename: 'unique.mp4',
      bytesReceived: 70,
    },
  ])
})

test('GIF refresh frees the old slot and rejects stale page messages across a worker restart', async () => {
  const { ports } = setup({ gifDownloadFormat: 'gif' })
  const { files } = setupFiles()
  const ownsTab = vi.fn(async () => true)
  const options = { ...ports, files: { ...files, ownsTab } }
  const manager = createDownloadManager(options)
  const gif = { ...request, kind: MEDIA_KINDS.animatedGif } as const
  const old = crypto.randomUUID()
  const pageId = crypto.randomUUID()

  await manager.enqueueBatch([gif, { ...gif, mediaIndex: 2 }])
  const [second, first] = await manager.list()

  expect.assert(first && second)
  await manager.bindGifPage(8, old)

  for (const { id } of [first, second]) {
    await manager.markGifReady({ id, tabId: 8, pageId: old, retry: false })
  }

  const restored = createDownloadManager(options)

  await restored.refresh()
  expect((await restored.list()).map(row => row.state)).toEqual([
    DOWNLOAD_STATES.queued,
    DOWNLOAD_STATES.inProgress,
  ])
  expect(files.sendGifTaskAction).toHaveBeenCalledOnce()
  await restored.bindGifPage(8, pageId)
  await restored.bindGifPage(8, old, true)
  expect(
    await restored.markGifReady({
      id: second.id,
      tabId: 8,
      pageId: old,
      retry: false,
    }),
  ).toBe(false)
  await restored.markGifReady({ id: second.id, tabId: 8, pageId, retry: false })
  expect(
    await restored.updateTask({
      id: second.id,
      tabId: 8,
      pageId: old,
      format: 'gif',
      update: { state: DOWNLOAD_STATES.cancelled },
    }),
  ).toBe(false)
  expect((await restored.list()).map(row => row.state)).toEqual([
    DOWNLOAD_STATES.inProgress,
    DOWNLOAD_STATES.interrupted,
  ])
  await restored.releaseTab(8, true)
  expect((await restored.list())[0]?.state).toBe(DOWNLOAD_STATES.inProgress)
  ownsTab.mockResolvedValue(false)
  await restored.releaseTab(8, true)
  expect((await restored.list())[0]?.state).toBe(DOWNLOAD_STATES.interrupted)
})

test('resolves direct MP4 batches per post, strips text and reuses the saved filename on retry', async () => {
  const { ports, calls } = setup({ filenameTemplate: 'regular-{postId}' })
  const readVideoTitlePreferences = vi.fn(async () =>
    normalizeVideoTitlePreferences({ enabled: true, allowMultipleMedia: true }),
  )
  const manager = createDownloadManager({ ...ports, readVideoTitlePreferences })
  const videoTitleContext = { text: '《末日求生》第3集', mediaCount: 2 }

  await manager.enqueueBatch([
    { ...request, videoTitleContext },
    {
      ...request,
      mediaIndex: 2,
      url: 'https://video.twimg.com/second.mp4',
      videoTitleContext,
    },
    {
      ...request,
      postId: '456',
      url: 'https://video.twimg.com/third.mp4',
      videoTitleContext: { text: '普通视频', mediaCount: 1 },
    },
  ])
  expect(readVideoTitlePreferences).toHaveBeenCalledTimes(1)
  expect(calls.map(call => call.filename)).toEqual([
    '末日求生-第003集_1.mp4',
    '末日求生-第003集_2.mp4',
    'regular-456.mp4',
  ])

  for (const record of await ports.readRecords()) {
    expect(record.request).not.toHaveProperty('videoTitleContext')
  }

  await manager.performAction(1, DOWNLOAD_ACTIONS.cancel)
  await manager.list('123')
  const restored = createDownloadManager(ports)

  expect((await restored.performAction(1, DOWNLOAD_ACTIONS.retry)).ok).toBe(
    true,
  )
  expect(calls.at(-1)?.filename).toBe(calls[0]?.filename)
})

test('keeps GIF sources and unavailable title preferences on the regular template', async () => {
  const { ports, calls } = setup({ filenameTemplate: 'regular-{postId}' })
  const readVideoTitlePreferences = vi.fn(async () => {
    throw new Error('storage')
  })
  const manager = createDownloadManager({ ...ports, readVideoTitlePreferences })
  const videoTitleContext = { text: '《末日求生》第3集', mediaCount: 1 }

  await manager.enqueueDownload({
    ...request,
    kind: MEDIA_KINDS.animatedGif,
    videoTitleContext,
  })
  expect(readVideoTitlePreferences).not.toHaveBeenCalled()
  await manager.enqueueDownload({
    ...request,
    postId: '456',
    videoTitleContext,
  })
  expect(calls.map(call => call.filename)).toEqual([
    'regular-123.mp4',
    'regular-456.mp4',
  ])
})

test('deduplicates a full batch against prior records and earlier admissions in order', async () => {
  const { manager } = setup({ concurrency: 1 })
  const requests = Array.from({ length: 50 }, (_, index) => ({
    ...request,
    postId: String(index + 1),
    mediaId: `13_${index + 1}`,
  }))

  await manager.enqueueBatch(requests.slice(0, 25))
  const results = await manager.enqueueBatch([...requests, ...requests])

  expect(results).toHaveLength(100)
  expect(results.slice(50)).toEqual(results.slice(0, 50))
  expect(
    new Set(results.map(({ result }) => result.ok && result.downloadId)).size,
  ).toBe(50)
  expect(await manager.clearHistory()).toBe(0)
})

test('indexed matching preserves admission order across media and post keys and new reservations', () => {
  const shared = { ...request, mediaId: '12345' }
  const records: DownloadRecord[] = [
    {
      id: 1,
      filename: 'a.mp4',
      request: { ...shared, postId: '999' },
      state: 'complete',
    },
    { id: 2, filename: 'b.mp4', request: shared, state: 'in_progress' },
    {
      id: 3,
      filename: 'c.mp4',
      request: { ...shared, postId: '999' },
      state: 'in_progress',
    },
  ]
  const matcher = createDownloadMatcher(records, 2)
  const next: DownloadRecord = {
    id: 4,
    queueId: -4,
    filename: 'd.mp4',
    request: shared,
  }

  records.push(next)
  matcher.indexRecord(next, records.length - 1)
  const options = {
    request: shared,
    preferences: normalizePreferences({}),
    filename: 'a.mp4',
  }

  expect(matcher.findMatches(options)).toEqual(
    createDownloadMatcher(records, 1).findMatches(options),
  )
  expect(matcher.findMatches(options).map(record => record.id)).toEqual([
    1, 2, 4,
  ])
  expect(matcher.usedIds?.has(-4)).toBe(true)
})

test('history removal by queue ID preserves active and unacknowledged archive records', () => {
  const base: DownloadRecord = {
    id: 1,
    queueId: -1,
    filename: 'test.mp4',
    request,
    state: 'complete',
  }
  const active = {
    ...base,
    id: 2,
    queueId: -2,
    state: DOWNLOAD_STATES.inProgress,
  }
  const receipt = {
    ...base,
    id: 3,
    queueId: -3,
    archiveRefs: [crypto.randomUUID()],
  }
  const other = { ...base, id: 4, queueId: -4 }

  expect(partitionHistory([active, base, receipt, other], [-1, 2, 3])).toEqual({
    retained: [active, receipt, other],
    removed: [base],
  })
})

test('a failed HLS launch frees the exclusive slot for the next queued replay', async () => {
  const { ports, calls } = setup({ concurrency: 3 })
  const openHls = vi
    .fn()
    .mockRejectedValueOnce(new Error('closed'))
    .mockResolvedValue(42)
  const manager = createDownloadManager({
    ...ports,
    openHls,
    ownsHlsTab: async () => true,
  })
  const batch = Array.from({ length: 20 }, (_, index) => ({
    type: 'download-hls' as const,
    postId: String(index + 100),
    mediaIndex: 1,
    mediaId: 'auto-1',
    kind: MEDIA_KINDS.video,
    quality: 'highest' as const,
  }))

  await manager.enqueueBatch([...batch, { ...request, postId: '999' }], {
    sourceTabId: 7,
  })
  expect(openHls).toHaveBeenCalledTimes(2)
  expect(calls).toHaveLength(1)
})

test('tracks repeated native ID reuse inside one dispatch without losing the original queue handles', async () => {
  const { ports } = setup({ concurrency: 3 })
  const manager = createDownloadManager({ ...ports, download: async () => 77 })

  await manager.enqueueBatch(
    ['101', '102', '103'].map(postId => ({
      ...request,
      postId,
    })),
  )
  const records = await ports.readRecords()

  expect(new Set(records.map(record => record.id)).size).toBe(3)
  expect(records.filter(record => record.id === 77)).toHaveLength(1)
  expect(
    records.filter(record => record.state === DOWNLOAD_STATES.missing),
  ).toHaveLength(2)
})
