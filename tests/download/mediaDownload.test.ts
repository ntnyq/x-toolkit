import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import * as vue from 'vue'
import { createRuntimeMessaging } from '../helpers/runtimeMessaging'
import type { DownloadRequest } from '../../features/downloads/types'
import type { RuntimeMessageResponder } from '../helpers/runtimeMessaging'

vi.mock('../../utils/i18n', () => ({
  localizeDownloadError: (error: unknown) => `error:${String(error)}`,
}))

/**
 * Valid single-video request sent through the composable's mocked runtime.
 */
const request = {
  type: 'download-video',
  postId: '123',
  mediaIndex: 1,
  url: 'https://video.twimg.com/video.mp4',
} satisfies DownloadRequest
/**
 * Background rejection that requires a separate repeat confirmation.
 */
const duplicateResult = { ok: false, error: 'duplicateDownload' }

/**
 * Loads the inline-download composable with real Vue scope and controlled replies.
 *
 * @param respond - Reply produced for each outgoing download request.
 * @param contextKey - Reactive identity of the inline post.
 * @returns Public inline state, sent requests, and the disposable scope.
 * @throws When an imported dependency is unsupported or initialization fails.
 */
async function createInlineDownload(
  respond: RuntimeMessageResponder,
  contextKey = vue.shallowRef('123'),
) {
  const { browser, calls } = createRuntimeMessaging(respond)
  const scope = vue.effectScope()

  vi.resetModules()
  using _imports = vi.doMock('#imports', () => ({
    browser,
  }))
  const { useDownloadSubmission } =
    await import('../../features/downloads/composables/useDownloadSubmission')
  const state = scope.run(() =>
    useDownloadSubmission({
      getPosts() {
        return [
          {
            id: contextKey.value,
            text: '',
            media: [
              {
                id: '11',
                hasHls: false,
                variants: [
                  { url: request.url, width: 0, height: 0, bitrate: 0 },
                ],
              },
            ],
          },
        ]
      },
    }),
  )

  expect.assert(state)

  return {
    state,
    calls,
    scope,
    contextKey,
  }
}

test('inline duplicates require explicit force and clear the prompt after acceptance', async ({
  onTestFinished,
}) => {
  const harness = await createInlineDownload(message =>
    message['force'] ? { ok: true, downloadId: 42 } : duplicateResult,
  )

  onTestFinished(() => harness.scope.stop())
  expect(await harness.state.submit(request)).toBe(false)
  expect(harness.state.duplicateRequests.value[0]).toStrictEqual(request)
  expect(harness.state.requestError.value).toBe('')
  expect(harness.state.message.value).toBe('')
  expect(await harness.state.confirmDuplicates()).toBe(true)
  expect(harness.calls).toStrictEqual([
    { ...request, force: false },
    { ...request, force: true },
  ])
  expect(harness.state.duplicateRequests.value[0]).toBeUndefined()
  expect(harness.state.message.value).toBe('download.queued')
  expect(harness.state.isPending.value).toBe(false)
})

test('inline pending clicks share one request and expose native errors', async ({
  onTestFinished,
}) => {
  const response = createDeferred<unknown>()
  const harness = await createInlineDownload(() => response.promise)

  onTestFinished(() => harness.scope.stop())
  const pending = harness.state.submit(request)

  expect(await harness.state.submit(request)).toBeUndefined()
  response.resolve({ ok: false, error: 'NETWORK_FAILED' })
  expect(await pending).toBe(false)
  expect(harness.calls.length).toBe(1)
  expect(harness.state.requestError.value).toBe('error:NETWORK_FAILED')
  expect(harness.state.isPending.value).toBe(false)
})

test('old inline replies cannot reopen the panel or restore prompts after post changes', async ({
  onTestFinished,
}) => {
  for (const result of [
    duplicateResult,
    { ok: true, downloadId: 42 },
    new Error('Old post failed'),
  ]) {
    const response = createDeferred<unknown>()
    const harness = await createInlineDownload(() => response.promise)

    onTestFinished(() => harness.scope.stop())
    const pending = harness.state.submit(request)

    harness.contextKey.value = '456'
    await vue.nextTick()
    harness.contextKey.value = '123'
    await vue.nextTick()

    if (result instanceof Error) {
      response.reject(result)
    } else {
      response.resolve(result)
    }

    expect(await pending).toBe(false)
    expect(harness.state.duplicateRequests.value[0]).toBeUndefined()
    expect(harness.state.message.value).toBe('')
    expect(harness.state.requestError.value).toBe('')
  }
})

test('disposed inline controls ignore late replies and reject new download attempts', async () => {
  for (const result of [
    duplicateResult,
    { ok: true, downloadId: 42 },
    new Error('Closed control'),
  ]) {
    const response = createDeferred<unknown>()
    const harness = await createInlineDownload(() => response.promise)
    const pending = harness.state.submit(request)

    harness.scope.stop()

    if (result instanceof Error) {
      response.reject(result)
    } else {
      response.resolve(result)
    }

    expect(await pending).toBe(false)
    expect(harness.state.duplicateRequests.value[0]).toBeUndefined()
    expect(harness.state.message.value).toBe('download.startingSave')
    expect(harness.state.requestError.value).toBe('')
    expect(await harness.state.submit(request)).toBeUndefined()
    expect(harness.calls.length).toBe(1)
  }
})
