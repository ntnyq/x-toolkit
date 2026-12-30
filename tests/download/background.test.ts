import { createDeferred } from '@ntnyq/utils'
import * as v from 'valibot'
import { expect, test, vi } from 'vitest'
import { ReadingSchema } from '~/features/browsing/utils/model'
import { normalizeVideoTitlePreferences } from '~/schemas/preference/videoTitle'
import * as requests from '../../features/downloads/utils/requests'
import { normalizePreferences } from '../../features/preferences/utils/preferences'
import { isRecord } from '../../utils/isRecord'
import { defineBackground } from '../helpers/wxt'
import 'fake-indexeddb/auto'

/**
 * Representative video request with a large post ID kept as a string.
 */
const request = {
  type: 'download-video',
  postId: '2105974296740811141',
  mediaIndex: 2,
  url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/sample.mp4',
}
/**
 * Mock extension URL used to identify popup-originated requests.
 */
const popupUrl = 'chrome-extension://test/popup.html'
const hlsIdentity = { postId: '123', mediaIndex: 2, mediaId: '13_555' }
const hlsVideo = {
  ...hlsIdentity,
  playlist: 'https://video.twimg.com/master.m3u8?tag=1',
}
/**
 * Captured replay returned by the simulated X content script.
 */
const replay = {
  post: {
    id: 'broadcast-replay123',
    broadcastId: 'replay123',
    text: '',
    media: [],
  },
  playlist: 'https://video.twimg.com/replay/source.m3u8',
}

/**
 * Sender metadata supplied to the background listener in tests.
 */
type Sender = {
  frameId?: number
  /**
   * Extension identifier supplied to the simulated message listener.
   */
  id: string
  /**
   * Popup or content-script URL supplied by the simulated sender.
   */
  url: string
  /**
   * Optional tab marker used to simulate a content-script sender.
   */
  tab?: object
}
/**
 * Background message listener signature exercised by the mock runtime.
 */
type Listener = (
  message: unknown,
  sender: Sender,
  respond: (value: unknown) => void,
) => unknown
/**
 * Installation event fields needed to exercise welcome and upgrade navigation.
 */
type InstalledDetails = {
  reason: string
  previousVersion?: string
}
/**
 * Minimal native download event used to signal that a transfer resumed.
 */
type DownloadDelta = {
  id: number
  state?: { current: 'in_progress' | 'complete' }
}

/**
 * Runs the background entrypoint against in-memory browser and storage adapters.
 *
 * @param shouldFail - Whether native download attempts should simulate user cancellation.
 * @param isDevelopment - Whether the background is running in WXT development mode.
 * @param gifDownloadFormat - Stored output format supplied by the simulated settings reader.
 * @returns Recorded download options and a helper for sending runtime messages.
 * @throws When the entrypoint cannot be loaded or requests an unexpected dependency.
 */
async function createBackground(
  shouldFail = false,
  isDevelopment = false,
  gifDownloadFormat: 'gif' | 'mp4' = 'mp4',
  enableTitles = false,
) {
  const calls: unknown[] = []
  const openedUrls: string[] = []
  const warnings: unknown[][] = []
  const session = new Map<string, unknown>()
  let listener: Listener | undefined
  let installedListener:
    | ((details: InstalledDetails) => Promise<void>)
    | undefined
  const changedListeners = new Set<(delta: DownloadDelta) => void>()
  let removedListener: ((tabId: number) => void) | undefined
  let nextId = 42
  const items = new Map<
    number,
    {
      id: number
      url: string
      byExtensionId?: string
      state: 'in_progress' | 'complete' | 'interrupted'
      bytesReceived: number
      totalBytes: number
      paused?: boolean
      error?: string
    }
  >()
  const erasedListeners = new Set<(id: number) => void>()
  const browser = {
    alarms: {
      clear: vi.fn(),
      get: vi.fn(async () => undefined),
      create: vi.fn(),
      onAlarm: { addListener: vi.fn() },
    },
    permissions: { contains: async () => true },
    runtime: {
      sendMessage: vi.fn().mockResolvedValue({ ok: true }),
      id: 'test',
      /**
       * Resolves extension page URLs for navigation tests.
       *
       * @returns An absolute URL in the test extension.
       */
      getURL: (path: string) => `chrome-extension://test${path}`,
      getManifest() {
        return {
          version: '0.0.3',
        }
      },
      /**
       * Records settings navigation or simulates a browser API failure.
       */
      async openOptionsPage() {
        if (shouldFail) {
          throw new Error('OPTIONS_FAILED')
        }

        calls.push('open-settings')
      },
      onMessage: {
        /**
         * Captures the background message listener for test-driven message delivery.
         *
         * @param callback - Listener registered by the background entrypoint.
         */
        addListener(callback: Listener) {
          listener = callback
        },
      },
      onInstalled: {
        /**
         * Captures the listener for installation and update lifecycle tests.
         */
        addListener(callback: (details: InstalledDetails) => Promise<void>) {
          installedListener = callback
        },
      },
    },
    tabs: {
      onRemoved: {
        addListener(callback: (tabId: number) => void) {
          removedListener = callback
        },
      },
      async query() {
        return [{ id: 7, url: 'https://x.com/home' }]
      },
      async sendMessage(
        tabId: number,
        message: { type: string; broadcastId?: string },
        options: { frameId: number },
      ): Promise<unknown> {
        if (
          tabId === 7
          && message.type === 'get-captured-hls-video'
          && options.frameId === 0
        ) {
          return hlsVideo
        }

        if (
          tabId === 7
          && message.type === 'get-captured-broadcast-replay'
          && message.broadcastId === replay.post.broadcastId
          && options.frameId === 0
        ) {
          return replay
        }
      },
      async create({ url }: { url: string }) {
        if (shouldFail) {
          throw new Error('TAB_FAILED')
        }

        openedUrls.push(url)

        return {
          id: 8,
        }
      },
      async update(_id: number, { url }: { url: string }) {
        openedUrls.push(url)
      },
      async remove() {},
    },
    storage: {
      local: {
        remove: vi.fn().mockResolvedValue(undefined),
        get: vi.fn().mockResolvedValue({}),
        set: vi.fn().mockResolvedValue(undefined),
      },
      session: {
        async get(key: string) {
          return {
            [key]: session.get(key),
          }
        },
        async set(items: Record<string, unknown>) {
          for (const [key, value] of Object.entries(items)) {
            session.set(key, value)
          }
        },
        async remove(key: string | string[]) {
          for (const item of [key].flat()) {
            session.delete(item)
          }
        },
      },
    },
    commands: {
      onCommand: {
        /**
         * Ignores command listeners because keyboard shortcuts are outside these message tests.
         */
        addListener() {},
      },
    },
    downloads: {
      onChanged: {
        addListener(callback: (delta: DownloadDelta) => void) {
          changedListeners.add(callback)
        },
        removeListener(callback: (delta: DownloadDelta) => void) {
          changedListeners.delete(callback)
        },
      },
      onErased: {
        addListener(callback: (id: number) => void) {
          erasedListeners.add(callback)
        },
        removeListener(callback: (id: number) => void) {
          erasedListeners.delete(callback)
        },
      },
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
      /**
       * Simulates the absence of previously recorded browser downloads.
       *
       * @returns A promise resolving to an empty native-download list.
       */
      async search({ id }: { id: number }) {
        return items.has(id) ? [items.get(id)] : []
      },
      /**
       * Accepts cancellation without a native browser in this harness.
       *
       * @returns A resolved cancellation promise.
       */
      async cancel(id: number) {
        const item = items.get(id)

        if (item) {
          item.state = 'interrupted'
          item.error = 'USER_CANCELED'
        }
      },
      /**
       * Records native download options and simulates browser acceptance or cancellation.
       *
       * @param options - Options passed to the mocked downloads API.
       * @param options.url - Original URL reported by the native download item.
       * @returns The fixed browser download identifier 42.
       * @throws With USER_CANCELED when this harness is configured to reject downloads.
       */
      async download(options: { url: string }) {
        calls.push(options)

        if (shouldFail) {
          throw new Error('USER_CANCELED')
        }

        const id = nextId++

        items.set(id, {
          id,
          url: options.url,
          byExtensionId: browser.runtime.id,
          state: 'in_progress',
          bytesReceived: 0,
          totalBytes: 100,
        })

        return id
      },
    },
  }

  vi.resetModules()
  vi.stubEnv('DEV', isDevelopment)
  using _imports = vi.doMock('#imports', () => ({
    browser,
    defineBackground,
  }))
  using _logger = vi.doMock('../../utils/logger', () => ({
    logger: {
      withTag() {
        return {
          warn: (...args: unknown[]) => warnings.push(args),
        }
      },
    },
  }))
  using _titles = vi.doMock('~/features/video-title/utils/preferences', () => ({
    async readVideoTitlePreferences() {
      return normalizeVideoTitlePreferences({ enabled: enableTitles })
    },
  }))
  using _preferences = vi.doMock(
    '../../features/preferences/utils/downloadPreferences',
    () => ({
      async readDownloadPreferences() {
        return normalizePreferences({
          concurrency: 1,
          filenameTemplate: 'X-{postId}-{index}',
          gifDownloadFormat,
        })
      },
      concurrencySetting: { watch() {} },
    }),
  )
  using _records = vi.doMock(
    '../../features/downloads/utils/downloadRecords',
    () => ({
      downloadRecords: { getValue: async () => [], setValue: async () => {} },
    }),
  )

  const { default: background } = await import('../../entrypoints/background')

  background.main()

  /**
   * Delivers a message to the captured runtime listener and waits for its response.
   *
   * @param message - Payload to deliver to the background entrypoint.
   * @param sender - Simulated browser sender metadata.
   * @returns A promise resolving with the listener's response payload.
   */
  function send(message: unknown, sender: Sender) {
    return new Promise<unknown>(resolve => {
      if (listener?.(message, sender, resolve) !== true) {
        resolve(undefined)
      }
    })
  }

  return {
    calls,
    openedUrls,
    warnings,
    installed: (details: InstalledDetails) => installedListener?.(details),
    send,
    items,
    browser,
    changed(id: number, state?: DownloadDelta['state']) {
      for (const listener of changedListeners) {
        listener({ id, state })
      }
    },
    removed: (id: number) => removedListener?.(id),
    erased: (id: number) => erasedListeners.forEach(listener => listener(id)),
  }
}

test('serializes reading edits across tabs and merges only changed layout fields', async () => {
  const { browser, send } = await createBackground()
  const options = {
    id: 'test',
    url: 'chrome-extension://test/options.html#reading',
  }
  const content = {
    id: 'test',
    url: 'https://x.com/home',
    frameId: 0,
    tab: { id: 7 },
  }
  const { layout, filter } = v.parse(ReadingSchema, {})
  let reading = {}

  browser.storage.local.get.mockImplementation(async () => ({
    reading,
  }))
  browser.storage.local.set.mockImplementation(async values => {
    reading = values.reading
  })
  const edit = { type: 'save-reading', key: 'layout', previous: layout }
  const size = { ...edit, value: { ...layout, size: 22 } }
  const enabled = {
    type: 'save-reading',
    key: 'enabled',
    previous: false,
    value: true,
  }

  expect(
    await Promise.all([
      send(enabled, options),
      send(size, content),
      send({ ...edit, value: { ...layout, sidebarOpen: false } }, content),
      send({ ...edit, value: { ...layout, font: 'serif' } }, options),
    ]),
  ).toEqual([true, true, true, true])
  expect(reading).toMatchObject({
    enabled: true,
    layout: { size: 22, font: 'serif', sidebarOpen: false },
  })
  expect(
    await send({ ...size, value: { ...layout, size: 100 } }, options),
  ).toBe(false)
  expect(await send({ ...enabled, key: 'unknown' }, options)).toBe(false)

  for (const sender of [options, content]) {
    expect(await send(size, { ...sender, id: 'other' })).not.toBe(true)
  }

  expect(await send(enabled, content)).not.toBe(true)
  const subframe = { ...content, frameId: 1 }

  expect(await send(size, subframe)).not.toBe(true)
  expect(browser.storage.local.set).toHaveBeenCalledTimes(4)

  const change = { ...edit, key: 'filter', previous: filter }

  expect(
    await send({ ...change, value: { ...filter, allow: ['other'] } }, content),
  ).toBe(false)
  const rule = {
    keyword: 'test',
    mode: 'word',
    target: 'text',
    caseSensitive: false,
    enabled: true,
  }

  expect(
    await send({ ...change, value: { ...filter, rules: [rule] } }, content),
  ).toBe(true)
  expect(
    await send({ ...change, value: { ...filter, allow: ['first'] } }, options),
  ).toBe(true)
  expect(
    await send({ ...change, value: { ...filter, allow: ['stale'] } }, options),
  ).toBe(false)
  expect(
    await send({ ...change, value: { ...filter, spaces: false } }, options),
  ).toBe(true)
  expect(reading).toMatchObject({
    filter: { allow: ['first'], spaces: false, rules: [rule] },
  })
})

test('rejects controls when a stored native ID belongs to another browser download', async () => {
  const background = await createBackground()
  const sender = { id: 'test', url: popupUrl }

  await background.send(request, sender)

  const item = background.items.get(42)!

  delete item.byExtensionId
  const result = await background.send(
    { type: 'download-action', downloadId: 42, action: 'cancel' },
    sender,
  )

  expect(isRecord(result) && result['error']).toBe('finishedDownload')
  expect(item.state).toBe('in_progress')
})

test('waits for Firefox resume to start without waiting for transfer completion', async () => {
  const background = await createBackground()
  const sender = { id: 'test', url: popupUrl }
  const requested = createDeferred<void>()
  const completed = createDeferred<void>()

  await background.send(request, sender)

  const item = background.items.get(42)!

  item.paused = true
  item.state = 'interrupted'
  item.error = 'USER_CANCELED'
  const resume = vi
    .spyOn(background.browser.downloads, 'resume')
    .mockImplementation(() => {
      requested.resolve()

      return completed.promise
    })

  const response = background.send(
    { type: 'download-action', downloadId: 42, action: 'resume' },
    sender,
  )

  await Promise.race([requested.promise, response])
  expect(resume).toHaveBeenCalledTimes(1)
  item.state = 'in_progress'
  item.paused = false
  delete item.error
  background.changed(42, { current: 'in_progress' })

  try {
    const result = await response

    expect(isRecord(result) && result['ok']).toBe(true)
  } finally {
    completed.resolve()
  }
})

test('opens an ordinary HLS task by captured identity without a URL or native download', async () => {
  const background = await createBackground()
  const open = { type: 'open-hls-video-v1', ...hlsIdentity }
  const sender = { id: 'test', url: 'https://x.com/home', tab: { id: 7 } }

  for (const change of [
    { postId: '456' },
    { mediaIndex: 1 },
    { mediaId: '999' },
    { playlist: hlsVideo.playlist },
    { url: hlsVideo.playlist },
  ]) {
    expect(await background.send({ ...open, ...change }, sender)).toMatchObject(
      { ok: false },
    )
  }

  await background.send(open, { ...sender, id: 'foreign' })
  await background.send(open, { ...sender, tab: { id: 9 } })
  expect(background.openedUrls).toEqual([])

  const url = 'chrome-extension://test/replay.html#video/7/123/2/13_555'

  await background.send(open, sender)
  await background.send(open, { id: 'test', url: popupUrl })
  expect(background.openedUrls).toEqual([url, url])
  expect(background.calls).toEqual([])

  const get = { type: 'get-hls-video-v1' }

  for (const invalid of [
    popupUrl,
    url.replace('/2/', '/1/'),
    url.replace('13_555', '999'),
    url.replace('/7/', '/8/'),
    url.replace('video/', ''),
  ]) {
    expect(
      await background.send(get, { id: 'test', url: invalid }),
    ).toMatchObject({ ok: false })
  }

  expect(await background.send(get, { id: 'test', url })).toEqual({
    ok: true,
    video: hlsVideo,
  })

  vi.spyOn(background.browser.tabs, 'sendMessage').mockResolvedValue({
    ...hlsVideo,
    playlist: 'https://prod-fastly-p.video.pscp.tv/master.m3u8',
  })
  expect(await background.send(get, { id: 'test', url })).toEqual({ ok: false })
  expect(await background.send(open, sender)).toMatchObject({ ok: false })
})

test('opens a replay task only for an ID captured on the source tab', async () => {
  const background = await createBackground()
  const sender = { id: 'test', url: 'https://x.com/home', tab: { id: 7 } }
  const kind = 'open-broadcast-replay-v1'

  await background.send(
    { type: kind, broadcastId: 'other', playlist: replay.playlist },
    sender,
  )
  await background.send(
    { type: kind, broadcastId: 'replay123' },
    { ...sender, id: 'other' },
  )
  expect(background.openedUrls).toStrictEqual([])

  await background.send({ type: kind, broadcastId: 'replay123' }, sender)
  expect(background.openedUrls).toStrictEqual([
    'chrome-extension://test/replay.html#7/replay123',
  ])
  expect(background.calls).toStrictEqual([])
})

test('a popup hosted in a tab still opens the replay from the active X tab', async () => {
  const background = await createBackground()

  await background.send(
    { type: 'open-broadcast-replay-v1', broadcastId: 'replay123' },
    { id: 'test', url: popupUrl, tab: { id: 8 } },
  )

  expect(background.openedUrls).toStrictEqual([
    'chrome-extension://test/replay.html#7/replay123',
  ])
})

test('returns captured playlist data only to the matching extension task page', async () => {
  const background = await createBackground()
  const type = 'get-broadcast-replay-v1'

  const unauthorized = await background.send(
    { type },
    { id: 'test', url: popupUrl },
  )

  expect(isRecord(unauthorized) && unauthorized['ok']).toBe(false)

  const result = await background.send(
    { type, broadcastId: 'other' },
    {
      id: 'test',
      url: 'chrome-extension://test/replay.html#7/replay123',
    },
  )

  expect(isRecord(result) && result['ok']).toBe(true)
  expect(isRecord(result) && result['replay']).toStrictEqual(replay)
})

test('first installation opens the welcome page only', async () => {
  const background = await createBackground()

  await background.installed({ reason: 'install' })
  expect(background.openedUrls).toStrictEqual([
    'chrome-extension://test/welcome.html',
  ])
})

test('version updates open the bundled changelog, including skipped releases', async () => {
  for (const previousVersion of ['0.0.1', '0.0.2', undefined]) {
    const background = await createBackground()

    await background.installed({ reason: 'update', previousVersion })
    expect(background.openedUrls).toStrictEqual([
      'chrome-extension://test/changelog.html',
    ])
  }
})

test('same-version reloads, browser updates and development updates do not open release notes', async () => {
  const background = await createBackground()

  await background.installed({ reason: 'update', previousVersion: '0.0.3' })
  await background.installed({ reason: 'chrome_update' })
  await background.installed({ reason: 'shared_module_update' })
  expect(background.openedUrls).toStrictEqual([])

  const development = await createBackground(false, true)

  await development.installed({ reason: 'update', previousVersion: '0.0.2' })
  expect(development.openedUrls).toStrictEqual([])
})

test('failed introduction tabs are logged without rejecting the installation listener', async () => {
  for (const reason of ['install', 'update']) {
    const background = await createBackground(true)

    await background.installed({ reason, previousVersion: '0.0.2' })
    expect(background.openedUrls).toStrictEqual([])
    expect(background.warnings.length).toBe(1)
    expect(background.warnings[0]?.[0]).toBe(
      'Could not open the extension introduction page',
    )
    expect(String(background.warnings[0]?.[1])).toBe('Error: TAB_FAILED')
  }
})

test('background starts downloads with chosen quality, stable filename and saved preference', async () => {
  const background = await createBackground()
  const result = await background.send(request, { id: 'test', url: popupUrl })

  expect(JSON.stringify(result)).toBe(
    JSON.stringify({ ok: true, downloadId: 42 }),
  )
  expect(JSON.stringify(background.calls[0])).toBe(
    JSON.stringify({
      url: request.url,
      filename: 'X-2105974296740811141-2.mp4',
      conflictAction: 'uniquify',
      saveAs: false,
    }),
  )
})

test('background returns browser failures to the content script', async () => {
  const background = await createBackground(true)
  const result = await background.send(request, {
    id: 'test',
    url: 'https://x.com/home',
    tab: {},
  })

  expect(JSON.stringify(result)).toBe(
    JSON.stringify({ ok: false, error: 'USER_CANCELED' }),
  )
})

test('keeps X animated GIF downloads on the native MP4 queue by default', async () => {
  const background = await createBackground()
  const result = await background.send(
    { ...request, kind: 'animated_gif' },
    { id: 'test', url: popupUrl },
  )

  expect(JSON.stringify(result)).toBe(
    JSON.stringify({ ok: true, downloadId: 42 }),
  )
  expect(background.openedUrls).toStrictEqual([])
})

test('groups X GIFs in one tab and queues ordinary and unclassified videos in input order', async () => {
  const background = await createBackground(false, false, 'gif')
  const gif = { ...request, kind: 'animated_gif' }
  const video = { ...request, postId: '456', kind: 'video' }
  const nextGif = { ...gif, mediaIndex: 3 }
  const unclassified = { ...request, postId: '789' }
  const response = await background.send(
    { type: 'download-videos', requests: [gif, video, nextGif, unclassified] },
    { id: 'test', url: popupUrl },
  )
  const gifPage = 'chrome-extension://test/gif.html'

  expect(background.openedUrls).toStrictEqual(['about:blank', gifPage])
  expect(background.calls.length).toBe(1)
  expect.assert(isRecord(response) && Array.isArray(response['results']))
  expect(response['results']).toMatchObject([
    { mediaIndex: 2, result: { downloadId: expect.any(Number) } },
    { mediaIndex: 2, result: { downloadId: 42 } },
    { mediaIndex: 3, result: { downloadId: expect.any(Number) } },
    { mediaIndex: 2, result: { downloadId: expect.any(Number) } },
  ])

  const message = { type: 'get-gif-job', pageId: crypto.randomUUID() }
  const wrongPage = await background.send(message, {
    id: 'test',
    url: popupUrl,
    tab: { id: 8 },
  })
  const wrongTab = await background.send(message, {
    id: 'test',
    url: gifPage,
    tab: { id: 9 },
  })
  const conversion = await background.send(message, {
    id: 'test',
    url: gifPage,
    tab: { id: 8 },
  })

  expect(isRecord(wrongPage) && wrongPage['error']).toBe('invalidSender')
  expect(wrongTab).toStrictEqual({ ok: false })
  expect(conversion).toEqual({
    ok: true,
    job: {
      requests: [
        requests.normalizeVideoDownloadRequest(gif),
        requests.normalizeVideoDownloadRequest(nextGif),
      ],
      queueIds: [expect.any(Number), expect.any(Number)],
      filenameTemplate: 'X-{postId}-{index}',
      saveAs: false,
    },
  })
})

test('GIF tabs reject invalid jobs and image task messages are retired', async () => {
  const background = await createBackground()
  const sender = {
    id: 'test',
    url: 'chrome-extension://test/gif.html',
    tab: { id: 8 },
  }
  const job = {
    requests: [{ ...request, kind: 'animated_gif' }],
    saveAs: false,
    filenameTemplate: '{postId}',
    queueIds: [-1],
  }

  for (const change of [
    { saveAs: 'false' },
    { requests: [request] },
    { queueIds: [] },
    {
      requests: [
        {
          ...request,
          kind: 'animated_gif',
          url: 'https://example.org/file.mp4',
        },
      ],
    },
  ]) {
    await background.browser.storage.session.set({
      'gifJob:8': { ...job, ...change },
    })
    expect(
      await background.send(
        { type: 'get-gif-job', pageId: crypto.randomUUID() },
        sender,
      ),
    ).toStrictEqual({ ok: false })
  }

  expect(
    await background.send({ type: 'get-image-job' }, sender),
  ).toBeUndefined()
})

test('background never starts a download for untrusted senders or URLs', async () => {
  const background = await createBackground()

  await background.send(request, { id: 'other', url: popupUrl })
  await background.send(
    { ...request, url: 'https://example.com/video.mp4' },
    { id: 'test', url: popupUrl },
  )
  expect(background.calls.length).toBe(0)
})

test('opens the fixed player settings section from an X tab', async () => {
  const background = await createBackground()

  expect(
    await background.send(
      { type: 'open-settings', section: 'player' },
      { id: 'test', url: 'https://x.com/home', tab: {} },
    ),
  ).toEqual({ ok: true })
  expect(background.openedUrls).toEqual([
    'chrome-extension://test/options.html#player',
  ])
})

test('opens the independent bookmark library from the popup and rejects untrusted requests', async () => {
  const { send, openedUrls } = await createBackground()
  const message = { type: 'open-bookmarks' }
  const popup = { id: 'test', url: popupUrl }

  expect(await send(message, popup)).toBe(true)
  expect(await send(message, { ...popup, id: 'foreign' })).toBeUndefined()
  expect(
    await send(message, { ...popup, tab: { incognito: true } }),
  ).toBeUndefined()
  expect(
    await send({ ...message, url: 'chrome://bookmarks' }, popup),
  ).toBeUndefined()
  expect(openedUrls).toEqual(['chrome-extension://test/bookmark-library.html'])
})

test('opens settings for this extension on X while rejecting untrusted senders', async () => {
  const background = await createBackground()
  const message = { type: 'open-settings' }
  const result = await background.send(message, {
    id: 'test',
    url: 'https://x.com/home',
    tab: {},
  })

  expect(JSON.stringify(result)).toBe(JSON.stringify({ ok: true }))
  expect(background.calls).toStrictEqual(['open-settings'])

  for (const sender of [
    { id: 'other', url: 'https://x.com/home', tab: {} },
    { id: 'test', url: 'https://example.com/', tab: {} },
  ]) {
    const rejected = await background.send(message, sender)

    expect(JSON.stringify(rejected)).toBe(
      JSON.stringify({ ok: false, error: 'invalidSender' }),
    )
  }

  expect(background.calls.length).toBe(1)
})

test('reports a settings navigation failure to the requesting panel', async () => {
  const background = await createBackground(true)
  const result = await background.send(
    { type: 'open-settings' },
    { id: 'test', url: 'https://x.com/home', tab: {} },
  )

  expect(JSON.stringify(result)).toBe(
    JSON.stringify({ ok: false, error: 'OPTIONS_FAILED' }),
  )
})

test('background advances cross-post queues from native completion and erased events', async () => {
  const background = await createBackground()
  const sender = { id: 'test', url: popupUrl }

  await background.send(
    {
      type: 'download-videos',
      requests: [
        request,
        { ...request, postId: '456' },
        { ...request, postId: '789' },
      ],
    },
    sender,
  )
  expect(background.calls.length).toBe(1)
  background.items.get(42)!.state = 'complete'
  background.changed(42)
  await background.send({ type: 'get-downloads' }, sender)
  expect(background.calls.length).toBe(2)
  background.items.delete(43)
  background.erased(43)
  await background.send({ type: 'get-downloads' }, sender)
  expect(background.calls.length).toBe(3)
})

test('validates management payloads and repeat confirmation before native effects', async () => {
  const background = await createBackground()
  const sender = { id: 'test', url: popupUrl }
  const sparseIds = [42]
  const sparseRequests = [request]

  sparseIds.length = 2
  sparseRequests.length = 2

  for (const message of [
    { ...request, force: 'yes' },
    { ...request, force: undefined },
    { type: 'get-downloads', force: 1 },
    { type: 'clear-downloads', force: null },
    { type: 'open-settings', force: 'true' },
    { type: 'open-settings', section: 'https://example.com' },
    { type: 'get-downloads', postId: 'invalid' },
    { type: 'download-action', downloadId: 42.5, action: 'pause' },
    { type: 'download-action', downloadId: 42, action: 'erase' },
    { type: 'clear-downloads', ids: ['42'] },
    { type: 'clear-downloads', ids: [42], includeLegacy: 'yes' },
    { type: 'clear-downloads', ids: [42.5] },
    { type: 'clear-downloads', ids: sparseIds },
    { type: 'download-videos', requests: [request, request] },
    { type: 'download-videos', requests: sparseRequests },
  ]) {
    expect(JSON.stringify(await background.send(message, sender))).toBe(
      JSON.stringify({ ok: false, error: 'invalidRequest' }),
    )
  }

  for (const message of [
    { type: 'get-downloads' },
    { type: 'clear-downloads' },
    { type: 'download-action', downloadId: 42, action: 'pause' },
    { type: 'download-action', downloadId: 42, action: 'resume' },
  ]) {
    expect(
      JSON.stringify(
        await background.send(message, { id: 'other', url: popupUrl }),
      ),
    ).toBe(JSON.stringify({ ok: false, error: 'invalidSender' }))
  }

  expect(background.calls.length).toBe(0)
})

test('ignores non-string message types without coercing them', async () => {
  const background = await createBackground()
  const sender = { id: 'test', url: popupUrl }

  expect(await background.send({ type: 'constructor' }, sender)).toBeUndefined()
  expect(
    await background.send({ type: { toString: null, valueOf: null } }, sender),
  ).toBeUndefined()
  expect(background.calls.length).toBe(0)
})

test('confirms completed repeats explicitly and clears terminal records without deleting native history', async () => {
  const background = await createBackground()
  const sender = { id: 'test', url: popupUrl }

  await background.send(request, sender)
  background.items.get(42)!.state = 'complete'
  expect(JSON.stringify(await background.send(request, sender))).toBe(
    JSON.stringify({ ok: false, error: 'duplicateDownload' }),
  )
  expect(
    JSON.stringify(await background.send({ ...request, force: true }, sender)),
  ).toBe(JSON.stringify({ ok: true, downloadId: 43 }))
  expect(
    JSON.stringify(
      await background.send({ type: 'clear-downloads', ids: [42, 43] }, sender),
    ),
  ).toBe(JSON.stringify({ ok: true, removed: 1 }))
  expect(background.items.size).toBe(2)
})

const photo = {
  type: 'download-image',
  kind: 'photo',
  mediaIndex: 1,
  postId: request.postId,
  url: 'https://pbs.twimg.com/media/sample.jpg',
}
const popup = { id: 'test', url: popupUrl }

test('a photo keeps its FIFO slot through the Blob save and shares history and confirmation with videos', async () => {
  const background = await createBackground()
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockImplementation(
      async () =>
        new Response('image', { headers: { 'content-type': 'image/png' } }),
    )

  vi.stubGlobal('fetch', fetch)
  const response = await background.send(
    { type: 'download-videos', requests: [photo, request] },
    popup,
  )

  expect(response).toMatchObject({
    ok: true,
    results: [
      { mediaIndex: 1, result: { ok: true, downloadId: expect.any(Number) } },
      { mediaIndex: 2, result: { ok: true, downloadId: expect.any(Number) } },
    ],
  })
  await vi.waitFor(() =>
    expect(background.calls).toMatchObject([
      {
        url: expect.stringMatching(/^blob:/),
        filename: `X-${request.postId}-1.png`,
      },
    ]),
  )
  expect(background.openedUrls).toEqual([])
  const list = () => background.send({ type: 'get-downloads' }, popup)

  expect(await list()).toMatchObject({
    downloads: [
      { state: 'queued' },
      { state: 'in_progress', format: 'image', progress: { phase: 'saving' } },
    ],
  })
  background.items.get(42)!.state = 'complete'
  background.changed(42, { current: 'complete' })
  await vi.waitFor(() => expect(background.calls).toHaveLength(2))
  expect(await list()).toMatchObject({
    downloads: [
      { state: 'in_progress', id: 43 },
      {
        state: 'complete',
        format: 'image',
        imageKind: 'photo',
        imageSize: '4096x4096',
        bytesReceived: 5,
      },
    ],
  })
  expect(
    await background.send(
      {
        ...photo,
        url: 'https://pbs.twimg.com/media/sample?format=jpg&name=small',
      },
      popup,
    ),
  ).toEqual({ ok: false, error: 'duplicateDownload' })
  expect(await list()).toMatchObject({ downloads: [{}, {}] })
  expect(await background.send({ ...photo, force: true }, popup)).toMatchObject(
    { ok: true },
  )
  expect(fetch).toHaveBeenCalledTimes(2)

  for (const invalid of [
    { ...photo, url: request.url },
    { ...photo, type: 'download-video' },
    { ...photo, mediaIndex: 17 },
  ]) {
    expect(await background.send(invalid, popup)).toMatchObject({
      ok: false,
      error: 'invalidRequest',
    })
  }
})

test('one permission page covers pending images without occupying a slot, and checks sender and grant', async () => {
  const background = await createBackground()
  const access = vi
    .spyOn(background.browser.permissions, 'contains')
    .mockResolvedValue(false)
  const page = {
    id: 'test',
    url: 'chrome-extension://test/image-access.html',
    tab: { id: 8 },
  }
  const grant = { type: 'image-access-granted' }

  await background.send(photo, popup)
  await background.send(
    { ...photo, mediaIndex: 2, url: 'https://pbs.twimg.com/media/second.jpg' },
    popup,
  )
  await background.send(request, popup)
  expect(background.calls).toMatchObject([{ url: request.url }])
  expect(background.openedUrls).toEqual([page.url])
  expect(await background.send(grant, popup)).toMatchObject({ ok: false })
  expect(await background.send(grant, page)).toMatchObject({ ok: false })
  access.mockResolvedValue(true)
  expect(await background.send(grant, page)).toMatchObject({ ok: true })
  background.removed(8)
  expect(await background.send({ type: 'get-downloads' }, popup)).toMatchObject(
    {
      downloads: [
        { state: 'in_progress' },
        { state: 'queued' },
        { state: 'queued' },
      ],
    },
  )
})

test('an image permission page failure leaves interleaved video and GIF admissions intact', async () => {
  const background = await createBackground(false, false, 'gif')

  vi.spyOn(background.browser.permissions, 'contains').mockResolvedValue(false)
  vi.spyOn(background.browser.tabs, 'create').mockRejectedValueOnce(
    new Error('failed'),
  )
  const response = await background.send(
    {
      type: 'download-videos',
      requests: [
        request,
        photo,
        { ...request, kind: 'animated_gif', mediaIndex: 3 },
        { ...request, mediaIndex: 4 },
      ],
    },
    popup,
  )

  expect(response).toMatchObject({
    ok: true,
    results: [
      { mediaIndex: 2, result: { ok: true, downloadId: 42 } },
      { mediaIndex: 1, result: { ok: false, error: 'actionFailed' } },
      { mediaIndex: 3, result: { ok: true } },
      { mediaIndex: 4, result: { ok: true } },
    ],
  })
  expect(background.calls).toHaveLength(1)
})

const queuedHls = {
  type: 'download-hls',
  kind: 'video',
  quality: 'highest',
  ...hlsIdentity,
  rendition: { width: 640, height: 360, bitrate: 500000 },
}

test('a queued HLS job only accepts its owning tab and releases the next MP4 after saving', async () => {
  const background = await createBackground()
  const sender = { id: 'test', url: popupUrl }
  const response = await background.send(
    { type: 'download-videos', requests: [queuedHls, request] },
    sender,
  )

  expect(response).toMatchObject({
    ok: true,
    results: [
      { postId: '123', result: { ok: true } },
      { postId: request.postId, result: { ok: true } },
    ],
  })
  expect(background.calls).toEqual([])
  const url = background.openedUrls[0]!

  expect(url).toMatch(/replay\.html#queue\/-\d+$/)
  const owner = { id: 'test', url, tab: { id: 8 } }
  const claim = { type: 'claim-hls-job' }
  const update = (state: unknown) => ({
    type: 'update-hls-job',
    update: state,
  })
  const done = update({ state: 'complete', filename: 'saved.mp4', bytes: 456 })

  expect(await background.send(done, owner)).toEqual({ ok: false })
  expect(await background.send(claim, { ...owner, tab: { id: 9 } })).toEqual({
    ok: false,
  })
  expect(await background.send(claim, owner)).toMatchObject({
    ok: true,
    job: { video: hlsVideo, rendition: queuedHls.rendition },
  })
  expect(await background.send(claim, owner)).toEqual({ ok: false })
  const progress = { phase: 'fetching', completed: 5, total: 20 }

  expect(
    await background.send(update({ state: 'in_progress', progress }), owner),
  ).toEqual({ ok: true })
  const snapshot = await background.send({ type: 'get-downloads' }, sender)

  expect(snapshot).toMatchObject({
    downloads: [
      { state: 'queued' },
      { state: 'in_progress', format: 'hls', mediaId: '555', progress },
    ],
  })
  expect(JSON.stringify(snapshot)).not.toContain('m3u8')
  expect(await background.send(done, { ...owner, tab: { id: 9 } })).toEqual({
    ok: false,
  })
  expect(await background.send(done, owner)).toEqual({ ok: true })
  expect(background.calls).toMatchObject([{ url: request.url }])
  expect(await background.send(done, owner)).toEqual({ ok: false })
  expect(
    await background.send({ type: 'get-downloads' }, sender),
  ).toMatchObject({
    downloads: [
      { id: 42 },
      { state: 'complete', filename: 'saved.mp4', bytesReceived: 456 },
    ],
  })
  expect(
    await background.send(
      { ...request, postId: '123', mediaId: '555' },
      sender,
    ),
  ).toEqual({ ok: false, error: 'duplicateDownload' })
})

test('missing or injected HLS sources cannot open a queue task or enter native downloads', async () => {
  const background = await createBackground()

  for (const patch of [
    { mediaId: '777' },
    { url: hlsVideo.playlist },
    { playlist: hlsVideo.playlist },
    { quality: '360p' },
    { rendition: { ...queuedHls.rendition, videoUrl: hlsVideo.playlist } },
  ]) {
    expect(
      await background.send(
        { ...queuedHls, ...patch },
        { id: 'test', url: popupUrl },
      ),
    ).toMatchObject({ ok: false })
  }

  expect(background.openedUrls).toEqual([])
  expect(background.calls).toEqual([])
})

test('master inspection sends only compatible dimensions and bitrates to the popup', async () => {
  const background = await createBackground()
  const get = { type: 'get-hls-choices', ...hlsIdentity }
  const fetch = vi.fn(
    async () =>
      new Response(
        `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360,CODECS="avc1.4D401F"
video.m3u8?tag=1
#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360
mirror.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360
higher.m3u8`,
      ),
  )

  vi.stubGlobal('fetch', fetch)
  const sender = { id: 'test', url: popupUrl }

  expect(await background.send({ ...get, mediaIndex: 1 }, sender)).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
  expect(await background.send(get, sender)).toEqual([
    queuedHls.rendition,
    { ...queuedHls.rendition, bitrate: 600000 },
  ])
  expect(fetch).toHaveBeenCalledWith(
    hlsVideo.playlist,
    expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
  )
})

test('one selection admits MP4, images, HLS and GIFs with a shared transfer limit', async () => {
  const background = await createBackground(false, false, 'gif')
  const sender = { id: 'test', url: popupUrl }
  const image = {
    type: 'download-image',
    kind: 'photo',
    mediaIndex: 1,
    postId: request.postId,
    url: 'https://pbs.twimg.com/media/sample.jpg',
  }
  const gif = { ...request, kind: 'animated_gif', mediaIndex: 3 }

  expect(
    await background.send(
      {
        type: 'download-videos',
        requests: [request, image, queuedHls, gif],
      },
      sender,
    ),
  ).toMatchObject({
    ok: true,
    results: [
      { mediaIndex: 2, result: { ok: true, downloadId: 42 } },
      { mediaIndex: 1, result: { ok: true, downloadId: expect.any(Number) } },
      { postId: queuedHls.postId, result: { ok: true } },
      { mediaIndex: 3, result: { ok: true, downloadId: expect.any(Number) } },
    ],
  })

  const snapshot = await background.send({ type: 'get-downloads' }, sender)

  expect(snapshot).toEqual({
    ok: true,
    downloads: expect.arrayContaining([
      expect.objectContaining({ id: 42, state: 'in_progress' }),
      ...['image', 'gif', 'hls'].map(format =>
        expect.objectContaining({ format, state: 'queued' }),
      ),
    ]),
  })
  expect(JSON.stringify(snapshot)).not.toContain('twimg.com')
  expect(background.calls).toHaveLength(1)
  expect(background.openedUrls.join(',')).not.toContain('replay.html')
})

test('retry uses the validated session source and requires a matching post once it expires', async () => {
  const background = await createBackground()

  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () => new Response(null, { status: 403 })),
  )
  const result = await background.send(photo, popup)

  expect.assert(isRecord(result))
  const id = result['downloadId']
  const retry = { type: 'download-action', action: 'retry', downloadId: id }

  await vi.waitFor(async () =>
    expect(
      await background.send({ type: 'get-downloads' }, popup),
    ).toMatchObject({ downloads: [{ state: 'interrupted' }] }),
  )
  expect(await background.send(retry, popup)).toMatchObject({ ok: true })
  await background.browser.storage.session.remove(`imageSource:${id}`)
  expect(await background.send(retry, popup)).toMatchObject({
    ok: false,
    error: 'sourceUnavailable',
  })
  const capture = (imageUrl: string) => ({
    posts: [
      {
        id: request.postId,
        media: [
          {
            id: '1',
            kind: 'photo',
            hasHls: false,
            variants: [],
            imageUrl,
          },
        ],
      },
    ],
  })

  const readCapture = vi
    .fn()
    .mockResolvedValueOnce(capture('https://pbs.twimg.com/media/replaced.jpg'))
    .mockResolvedValueOnce(capture(photo.url))

  vi.spyOn(background.browser.tabs, 'sendMessage').mockImplementation(
    async (_, message) =>
      message.type === 'get-page-videos' ? readCapture() : undefined,
  )
  expect(await background.send(retry, popup)).toMatchObject({
    ok: false,
    error: 'sourceUnavailable',
  })
  expect(await background.send(retry, popup)).toMatchObject({ ok: true })
  expect(background.openedUrls).toEqual([])
})

test('only the owning GIF tab can become ready and transfers start on a background signal', async () => {
  const background = await createBackground(false, false, 'gif')
  const owner = {
    id: 'test',
    url: 'chrome-extension://test/gif.html',
    tab: { id: 8 },
  }
  const result = await background.send(
    { ...request, kind: 'animated_gif' },
    popup,
  )

  expect.assert(isRecord(result))
  const id = result['downloadId']
  const pageId = crypto.randomUUID()

  await background.send({ type: 'get-gif-job', pageId }, owner)
  const ready = { type: 'ready-file-task', id, pageId, retry: false }
  const complete = {
    type: 'update-file-task',
    pageId,
    id,
    update: { state: 'complete', bytes: 7, filename: 'test.gif' },
  }

  expect(
    await background.send(ready, { ...owner, tab: { id: 7 } }),
  ).toMatchObject({ ok: false })
  expect(await background.send(complete, owner)).toMatchObject({ ok: false })
  expect(await background.send(ready, owner)).toEqual({ ok: true })
  expect(background.browser.runtime.sendMessage).toHaveBeenCalledWith({
    type: 'file-task-action',
    pageId,
    action: 'start',
    id,
  })
  expect(
    await background.send({ ...complete, pageId: crypto.randomUUID() }, owner),
  ).toEqual({ ok: false })
  expect(await background.send(complete, owner)).toEqual({ ok: true })
  expect(
    await background.send({ ...request, kind: 'animated_gif' }, popup),
  ).toEqual({ ok: false, error: 'duplicateDownload' })
  expect(background.openedUrls).toHaveLength(2)
})

test('closing the permission page interrupts only waiting images and retry prompts again', async () => {
  const background = await createBackground()

  vi.spyOn(background.browser.permissions, 'contains').mockResolvedValue(false)
  const result = await background.send(photo, popup)

  expect.assert(isRecord(result))
  await background.send(request, popup)
  background.removed(8)
  expect(await background.send({ type: 'get-downloads' }, popup)).toMatchObject(
    { downloads: [{ state: 'in_progress' }, { state: 'interrupted' }] },
  )
  expect(
    await background.send(
      {
        type: 'download-action',
        action: 'retry',
        downloadId: result['downloadId'],
      },
      popup,
    ),
  ).toMatchObject({ ok: true })
  expect(background.openedUrls).toHaveLength(2)
  expect(background.calls).toHaveLength(1)
})

test('filtered removal retains unrelated legacy reminders until unfiltered cleanup', async () => {
  const background = await createBackground()
  const legacy = { key: photo.url, id: 5, url: 'blob:legacy' }

  background.browser.storage.local.get.mockResolvedValue({
    imageDownloadHistory: [legacy],
  })
  await background.send(request, popup)
  background.items.get(42)!.state = 'complete'
  await background.send({ type: 'clear-downloads', ids: [42] }, popup)
  expect(background.browser.storage.local.set).not.toHaveBeenCalled()
  await background.send(request, popup)
  background.items.get(43)!.state = 'complete'
  await background.send(
    { type: 'clear-downloads', ids: [43], includeLegacy: true },
    popup,
  )
  expect(background.browser.storage.local.set).toHaveBeenCalledWith({
    imageDownloadHistory: [],
  })
})

test('schedules another local midnight cleanup when the history alarm fires', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })

  try {
    vi.setSystemTime(new Date(2026, 11, 31, 18))
    const { browser } = await createBackground()
    const { create, onAlarm } = browser.alarms

    expect(create).toHaveBeenCalledWith('expire-browsing-history', {
      when: new Date(2027, 0, 1).getTime(),
    })
    const fire = onAlarm.addListener.mock.calls[0]![0]

    fire({ name: 'unrelated' })
    expect(create).toHaveBeenCalledTimes(1)
    vi.setSystemTime(new Date(2027, 0, 1, 0, 1))
    fire({ name: 'expire-browsing-history' })
    expect(create).toHaveBeenLastCalledWith('expire-browsing-history', {
      when: new Date(2027, 0, 2).getTime(),
    })
  } finally {
    vi.useRealTimers()
  }
})

test('recognizes a validated popup or content submission only after opt-in', async () => {
  for (const enabled of [false, true]) {
    const background = await createBackground(false, false, 'mp4', enabled)
    const result = await background.send(
      {
        ...request,
        videoTitleContext: { text: '《末日求生》第十二集', mediaCount: 1 },
      },
      enabled
        ? { id: 'test', url: 'https://x.com/home', tab: {} }
        : { id: 'test', url: popupUrl },
    )

    expect(result).toMatchObject({ ok: true })
    expect(background.calls[0]).toMatchObject({
      url: request.url,
      filename: enabled
        ? '末日求生-第012集.mp4'
        : 'X-2105974296740811141-2.mp4',
      conflictAction: 'uniquify',
    })
  }
})

test('rejects reply progress outside the matching normal X top frame', async () => {
  const { send, browser } = await createBackground()
  const sender = {
    id: 'test',
    frameId: 0,
    url: 'https://x.com/example/status/50',
    tab: { id: 8, windowId: 2 },
  }
  const message = {
    type: 'capture-visibility-reply',
    check: { kind: 'thread', target: '50' },
  }

  for (const invalid of [
    { id: 'foreign' },
    { frameId: 1 },
    { url: 'https://x.com/example/status/51' },
    { url: 'https://example.com/example/status/50' },
    { tab: { ...sender.tab, incognito: true } },
  ]) {
    expect(await send(message, { ...sender, ...invalid })).toBeUndefined()
  }

  expect(
    await send(
      { ...message, check: { ...message.check, recency: { ids: ['bad'] } } },
      sender,
    ),
  ).toBeUndefined()
  expect(browser.storage.local.set).not.toHaveBeenCalled()
})

test('opens only a fixed profile note route without forwarding private data', async () => {
  const background = await createBackground()
  const message = { type: 'open-profile-note', author: 'Alice' }
  const sender = { id: 'test', url: 'https://x.com/Alice', tab: { id: 7 } }

  expect(await background.send(message, sender)).toEqual({ ok: true })
  await background.send({ ...message, author: '../home' }, sender)
  await background.send({ ...message, reason: 'private' }, sender)
  await background.send(message, { ...sender, id: 'other' })
  await background.send(message, { ...sender, tab: { id: 7, incognito: true } })
  expect(background.openedUrls).toEqual([
    'chrome-extension://test/options.html#notes/7/Alice',
  ])
})

test('only trusted top frames edit the bar and only options can clear AI usage', async () => {
  const { browser, send } = await createBackground()
  const options = {
    id: 'test',
    frameId: 0,
    url: 'chrome-extension://test/options.html?privacy=1#ai',
  }
  const content = { id: 'test', frameId: 0, url: 'https://x.com/home', tab: {} }
  const update = { type: 'update-post-bar', changes: { reader: 'menu' } }
  const clear = { type: 'clear-ai-history' }

  for (const sender of [
    { ...options, id: 'other' },
    { ...content, frameId: 1 },
    { ...content, url: 'https://example.org' },
  ]) {
    expect(await send(update, sender)).toBeUndefined()
  }

  expect(await send(clear, content)).toBeUndefined()
  expect(await send({ ...clear, extra: 1 }, options)).toBeUndefined()
  expect(await send(clear, options)).toBe(true)
  expect(browser.storage.local.remove).toHaveBeenCalledWith([
    'aiUsage',
    'aiRecent',
  ])
  expect(await send(update, content)).toBe(true)
  expect(await send(update, options)).toBe(true)
})

test('opens only registered command destinations from the content script', async () => {
  const background = await createBackground()

  for (const section of [
    'shortcuts',
    'shortcuts/hidden',
    'help',
    'support',
    'changelog',
    'relationships/activity',
    'interface-cleanup/statistics',
  ]) {
    expect(
      await background.send(
        { type: 'open-settings', section },
        { id: 'test', url: 'https://x.com/home', tab: {} },
      ),
    ).toEqual({ ok: true })
  }

  expect(background.openedUrls).toEqual([
    'chrome-extension://test/options.html#shortcuts',
    'chrome-extension://test/options.html#shortcuts/hidden',
    'chrome-extension://test/options.html#help',
    'chrome-extension://test/options.html#support',
    'chrome-extension://test/changelog.html',
    'chrome-extension://test/options.html#relationships/activity',
    'chrome-extension://test/options.html#interface-cleanup/statistics',
  ])
})

test('binds pending meme photos to the permission tab and rejects untrusted senders', async () => {
  const { browser, openedUrls, send, removed } = await createBackground()
  const sender = {
    id: 'test',
    tab: { id: 7 },
    url: 'https://x.com/home',
    frameId: 0,
  }
  const photo = {
    type: 'save-meme',
    postId: '123',
    url: 'https://pbs.twimg.com/media/a?format=png&name=orig',
  }
  const access = 'chrome-extension://test/image-access.html#memes'
  const allowed = vi
    .spyOn(browser.permissions, 'contains')
    .mockResolvedValue(false)

  for (const change of [
    { frameId: 1 },
    { id: 'other' },
    { tab: { id: 7, incognito: true } },
    { url: 'https://example.org/' },
  ]) {
    expect(await send(photo, { ...sender, ...change })).toBeUndefined()
  }

  expect(await send({ ...photo, postId: '0x123' }, sender)).toBeUndefined()
  expect(allowed).not.toHaveBeenCalled()
  expect(await send(photo, sender)).toEqual({ status: 'permission' })
  expect(openedUrls).toEqual([access])
  const grant = { type: 'grant-meme' }
  const page = { ...sender, url: access, tab: { id: 8 } }

  expect(await send(grant, page)).toBeUndefined()
  allowed.mockResolvedValue(true)
  expect(await send(grant, sender)).toBeUndefined()
  expect(await send(grant, { ...page, tab: { id: 9 } })).toBeUndefined()
  expect(await browser.storage.session.get('memePhoto:8')).toEqual({
    'memePhoto:8': photo,
  })
  removed(8)
  expect(await send(grant, page)).toBeUndefined()
})

test('rejects cross-frame, private and malformed meme picker requests', async () => {
  const { send, openedUrls } = await createBackground()
  const sender = {
    id: 'test',
    tab: { id: 2 },
    frameId: 0,
    url: 'https://x.com/home',
  }
  const request = { type: 'manage-memes' }

  for (const change of [
    { frameId: 2 },
    { url: 'https://example.org/' },
    { tab: { id: 2, incognito: true } },
    { id: 'other' },
  ]) {
    expect(await send(request, { ...sender, ...change })).toBeUndefined()
  }

  for (const message of [
    { ...request, url: 'https://example.org' },
    { type: 'read-meme', hash: 'invalid', original: true },
    { type: 'list-memes', offset: -1, query: '', group: null },
    { type: 'used-meme', hash: 'abc' },
  ]) {
    expect(await send(message, sender)).toBeUndefined()
  }

  expect(openedUrls).toEqual([])
  expect(await send(request, sender)).toEqual({ ok: true })
  expect(openedUrls).toEqual(['chrome-extension://test/options.html#memes'])
})

test('only forwards valid bookmark author filters from trusted top frames', async () => {
  const { send, openedUrls } = await createBackground()
  const sender = {
    id: 'test',
    url: 'https://x.com/example',
    frameId: 0,
    tab: { id: 2 },
  }
  const request = {
    type: 'open-bookmarks',
    author: 'Example_1',
    viewerId: '72',
  }

  expect(await send(request, sender)).toBe(true)

  for (const invalid of [
    { author: 'a/b' },
    { viewerId: '3#x' },
    { url: 'https://example.org' },
  ]) {
    expect(await send({ ...request, ...invalid }, sender)).toBeUndefined()
  }

  expect(await send(request, { ...sender, frameId: 2 })).toBeUndefined()
  expect(
    await send(request, { ...sender, tab: { ...sender.tab, incognito: true } }),
  ).toBeUndefined()
  expect(openedUrls).toEqual([
    'chrome-extension://test/bookmark-library.html#@Example_1:72',
  ])
})

test('rejects unauthorized command edits, unknown fields and private usage records', async () => {
  const { send, browser } = await createBackground()
  const sender = {
    id: 'test',
    frameId: 0,
    url: 'https://x.com/home',
    tab: { id: 7 },
  }
  const change = { action: 'record', id: 'downloads', scope: 'profile' }
  const message = { type: 'update-command', change }

  for (const invalid of [
    { id: 'other' },
    { frameId: 2 },
    { url: 'https://example.org' },
    { tab: { id: 7, incognito: true } },
  ]) {
    expect(await send(message, { ...sender, ...invalid })).toBeUndefined()
  }

  for (const update of [
    { ...change, scope: 'https://x.com/home' },
    { ...change, id: 'unknown' },
    { ...change, extra: 'x' },
    { action: 'trigger', value: 'Alt+J', previous: 'Alt+K' },
  ]) {
    expect(await send({ ...message, change: update }, sender)).toBeUndefined()
  }

  expect(browser.storage.local.set).not.toHaveBeenCalled()
})
