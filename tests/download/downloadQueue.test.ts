import { createDeferred } from '@ntnyq/utils'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as vue from 'vue'
import {
  DOWNLOAD_ACTIONS,
  DOWNLOAD_REFRESH_INTERVAL_MS,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import * as downloadHistory from '../../features/downloads/utils/history'
import { createRuntimeMessaging } from '../helpers/runtimeMessaging'
import type { DownloadStatus } from '../../features/downloads/types'
import type { RuntimeMessageResponder } from '../helpers/runtimeMessaging'

vi.mock('#i18n', () => ({
  i18n: {
    t: (key: string, values: unknown[] = []) => `${key}:${values.join('|')}`,
  },
}))
vi.mock('../../utils/i18n', () => ({
  localizeDownloadError: (error: unknown) => `error:${String(error)}`,
}))
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})
/**
 * In-progress browser download returned by mocked progress requests.
 */
const download: DownloadStatus = {
  id: 42,
  postId: '123',
  mediaIndex: 1,
  filename: 'demo.mp4',
  author: 'Alice',
  startedAt: 1000,
  bytesReceived: 25,
  totalBytes: 100,
  state: DOWNLOAD_STATES.inProgress,
}

async function createQueue(
  respond: RuntimeMessageResponder,
  postId?: vue.MaybeRefOrGetter<string>,
) {
  const { browser, calls } = createRuntimeMessaging(respond)
  const scope = vue.effectScope()

  vi.resetModules()
  using _imports = vi.doMock('#imports', () => ({
    browser,
  }))
  const { useDownloadQueue } =
    await import('../../features/downloads/composables/useDownloadQueue')
  const state = scope.run(() =>
    useDownloadQueue(postId ? () => [vue.toValue(postId)] : undefined),
  )

  expect.assert(state)

  return {
    state,
    calls,
    poll: () => vi.advanceTimersByTime(DOWNLOAD_REFRESH_INTERVAL_MS),
    stop: () => scope.stop(),
  }
}

test('global history includes multiple posts while post views reject unrelated and invalid records', async ({
  onTestFinished,
}) => {
  const response = {
    ok: true,
    downloads: [
      download,
      { ...download, id: 43, postId: '456' },
      { ...download, id: 'bad' },
    ],
  }
  const global = await createQueue(() => response)
  const post = await createQueue(() => response, '123')

  onTestFinished(() => global.stop())
  onTestFinished(() => post.stop())
  await vi.advanceTimersByTimeAsync(0)
  expect(global.state.downloads.value.map(item => item.id)).toStrictEqual([
    42, 43,
  ])
  expect(post.state.downloads.value.map(item => item.id)).toStrictEqual([42])
  expect(global.calls[0]?.['postId']).toBeUndefined()
  expect(post.calls[0]?.['postId']).toBeUndefined()
})

test('pause and resume send owned actions and refresh the resulting transfer state', async ({
  onTestFinished,
}) => {
  let state: DownloadStatus['state'] = DOWNLOAD_STATES.inProgress
  const harness = await createQueue(message => {
    if (message['type'] === 'get-downloads') {
      return {
        ok: true,
        downloads: [{ ...download, state }],
      }
    }

    state =
      message['action'] === DOWNLOAD_ACTIONS.pause
        ? DOWNLOAD_STATES.paused
        : DOWNLOAD_STATES.inProgress

    return {
      ok: true,
    }
  })

  onTestFinished(() => harness.stop())
  await vi.advanceTimersByTimeAsync(0)
  await harness.state.performAction(42, DOWNLOAD_ACTIONS.pause)
  expect(harness.state.downloads.value[0]?.state).toBe(DOWNLOAD_STATES.paused)
  expect(harness.state.message.value).toBe('download.paused:')
  await harness.state.performAction(42, DOWNLOAD_ACTIONS.resume)
  expect(harness.state.downloads.value[0]?.state).toBe(
    DOWNLOAD_STATES.inProgress,
  )
  expect(harness.state.message.value).toBe('download.resumed:')
  expect(
    harness.calls.filter(item => item['type'] === 'download-action'),
  ).toStrictEqual([
    { type: 'download-action', downloadId: 42, action: 'pause' },
    { type: 'download-action', downloadId: 42, action: 'resume' },
  ])
})

test('history clearing sends only terminal IDs selected by the active filters', async ({
  onTestFinished,
}) => {
  const history: DownloadStatus[] = [
    { ...download, state: DOWNLOAD_STATES.complete },
    { ...download, id: 43, state: DOWNLOAD_STATES.paused },
    { ...download, id: 44, author: 'Bob', state: DOWNLOAD_STATES.complete },
    { ...download, id: 45, postId: '456', state: DOWNLOAD_STATES.cancelled },
  ]
  const harness = await createQueue(message =>
    message['type'] === 'get-downloads'
      ? { ok: true, downloads: history }
      : { ok: true },
  )

  onTestFinished(() => harness.stop())
  await vi.advanceTimersByTimeAsync(0)
  const ids = downloadHistory
    .filterDownloadHistory(harness.state.downloads.value, { author: 'Alice' })
    .filter(downloadHistory.isTerminalDownload)
    .map(item => item.id)

  await harness.state.clearHistory(ids)
  expect(
    harness.calls.find(item => item['type'] === 'clear-downloads'),
  ).toStrictEqual({
    type: 'clear-downloads',
    ids: [42, 45],
  })
  expect(harness.state.message.value).toBe('history.cleared:')
  await harness.state.clearHistory([])
  expect(
    harness.calls.filter(item => item['type'] === 'clear-downloads').length,
  ).toBe(1)
})

test('pending actions block conflicting clear requests and surface browser failures', async ({
  onTestFinished,
}) => {
  const action = createDeferred<unknown>()
  const harness = await createQueue(message =>
    message['type'] === 'get-downloads'
      ? { ok: true, downloads: [download] }
      : action.promise,
  )

  onTestFinished(() => harness.stop())
  await vi.advanceTimersByTimeAsync(0)
  const pending = harness.state.performAction(42, DOWNLOAD_ACTIONS.pause)

  expect(harness.state.isActionPending.value).toBe(true)
  await harness.state.clearHistory([42])
  await harness.state.performAction(42, DOWNLOAD_ACTIONS.resume)
  action.resolve({ ok: false, error: 'NETWORK_FAILED' })
  await pending
  expect(
    harness.calls.filter(item => item['type'] === 'download-action').length,
  ).toBe(1)
  expect(
    harness.calls.filter(item => item['type'] === 'clear-downloads').length,
  ).toBe(0)
  expect(harness.state.isActionPending.value).toBe(false)
  expect(harness.state.requestError.value).toBe('error:NETWORK_FAILED')
})

test('late refreshes use the current view filter after navigation', async ({
  onTestFinished,
}) => {
  const initial = createDeferred<unknown>()
  const postId = vue.shallowRef('123')
  const harness = await createQueue(() => initial.promise, postId)

  onTestFinished(harness.stop)
  postId.value = '456'
  const nextDownload = { ...download, postId: '456', id: 43 }

  initial.resolve({ ok: true, downloads: [download, nextDownload] })
  await vi.advanceTimersByTimeAsync(0)
  expect(harness.state.downloads.value).toEqual([nextDownload])
})
test('a failed queue refresh preserves the last valid snapshot and recovers', async ({
  onTestFinished,
}) => {
  let failed = false
  const harness = await createQueue(() =>
    failed ? { ok: false } : { ok: true, downloads: [download] },
  )

  onTestFinished(harness.stop)
  await vi.advanceTimersByTimeAsync(0)
  failed = true
  await harness.state.refresh()
  expect(harness.state.downloads.value).toEqual([download])
  expect(harness.state.progressError.value).toBe('download.progressReadFailed:')
  failed = false
  await harness.state.refresh()
  expect(harness.state.progressError.value).toBe('')
})
test('disposed scopes ignore late progress responses and stop polling', async () => {
  for (const shouldReject of [false, true]) {
    const response = createDeferred<unknown>()
    const harness = await createQueue(() => response.promise)

    harness.stop()

    if (shouldReject) {
      response.reject(new Error('Closed tab'))
    } else {
      response.resolve({ ok: true, downloads: [download] })
    }

    await vi.advanceTimersByTimeAsync(0)
    harness.poll()
    expect(harness.state.downloads.value.length).toBe(0)
    expect(harness.state.progressError.value).toBe('')
    expect(harness.calls.length).toBe(1)
  }
})

test('late actions do not show success or failure on a newly selected post', async ({
  onTestFinished,
}) => {
  for (const shouldReject of [false, true]) {
    const action = createDeferred<unknown>()
    const postId = vue.shallowRef('123')
    const harness = await createQueue(
      message =>
        message['type'] === 'get-downloads'
          ? { ok: true, downloads: [download] }
          : action.promise,
      postId,
    )

    onTestFinished(() => harness.stop())
    await vi.advanceTimersByTimeAsync(0)
    const pending = harness.state.performAction(42, DOWNLOAD_ACTIONS.pause)

    postId.value = '456'
    await vue.nextTick()

    if (shouldReject) {
      action.reject(new Error('Old post pause failed'))
    } else {
      action.resolve({ ok: true })
    }

    await pending
    expect(harness.state.message.value).toBe('')
    expect(harness.state.requestError.value).toBe('')
    expect(harness.state.isActionPending.value).toBe(false)
  }
})

test('rejects malformed action acknowledgements and still refreshes progress', async ({
  onTestFinished,
}) => {
  const harness = await createQueue(message => {
    if (message['type'] === 'get-downloads') {
      return {
        ok: true,
        downloads: [download],
      }
    }

    return message['type'] === 'clear-downloads'
      ? { ok: true, removed: -1 }
      : { ok: true, downloadId: 0.5 }
  })

  onTestFinished(harness.stop)
  await vi.advanceTimersByTimeAsync(0)
  await harness.state.performAction(42, DOWNLOAD_ACTIONS.retry)
  expect(harness.state.requestError.value).toBe('errors.actionFailed:')
  await harness.state.clearHistory([42])
  expect(harness.state.requestError.value).toBe('errors.actionFailed:')
  expect(harness.state.message.value).toBe('')
  expect(
    harness.calls.filter(call => call['type'] === 'get-downloads'),
  ).toHaveLength(3)
})
