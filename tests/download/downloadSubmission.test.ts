import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import * as vue from 'vue'
import { createRuntimeMessaging } from '../helpers/runtimeMessaging'
import type { DownloadRequest } from '../../features/downloads/types'
import type { RuntimeMessageResponder } from '../helpers/runtimeMessaging'

vi.mock('#i18n', () => ({
  i18n: {
    t: (key: string, values: unknown[] = []) => `${key}:${values.join('|')}`,
  },
}))
vi.mock('../../utils/i18n', () => ({
  localizeDownloadError: (error: unknown) => `error:${String(error)}`,
}))
/**
 * Valid media request for testing batch results and repeat confirmation.
 */
const request = {
  type: 'download-video',
  postId: '123',
  mediaIndex: 1,
  url: 'https://video.twimg.com/video.mp4',
} satisfies DownloadRequest

async function createSubmission(
  respond: RuntimeMessageResponder,
  ids: vue.MaybeRefOrGetter<string> = '123,456,789',
  url = vue.shallowRef(request.url),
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
        return vue
          .toValue(ids)
          .split(',')
          .map(id => ({
            id,
            text: '',
            media: [
              {
                id: '11',
                hasHls: false,
                variants: [{ url: url.value, width: 0, height: 0, bitrate: 0 }],
              },
            ],
          }))
      },
    }),
  )

  expect.assert(state)

  return {
    state,
    calls,
    stop: () => scope.stop(),
  }
}

test('duplicate confirmation resubmits only matching post-media pairs and preserves successful downloads', async ({
  onTestFinished,
}) => {
  const duplicate = { ...request, postId: '456' }
  const failed = { ...request, postId: '789' }
  const harness = await createSubmission(message => {
    return {
      ok: true,
      results:
        message['force'] === true
          ? [
              {
                postId: '456',
                mediaIndex: 1,
                result: { ok: true, downloadId: 44 },
              },
            ]
          : [
              {
                postId: '123',
                mediaIndex: 1,
                result: { ok: true, downloadId: 42 },
              },
              {
                postId: '456',
                mediaIndex: 1,
                result: { ok: false, error: 'duplicateDownload' },
              },
              {
                postId: '789',
                mediaIndex: 1,
                result: { ok: false, error: 'NETWORK_FAILED' },
              },
            ],
    }
  })

  onTestFinished(() => harness.stop())
  await harness.state.submit([request, duplicate, failed])
  expect(
    [...harness.state.duplicateRequests.value].map(item => item.postId),
  ).toStrictEqual(['456'])
  expect(harness.state.message.value).toBe('download.created:1')
  expect(harness.state.requestError.value).toMatch(
    /789\|1\|error:NETWORK_FAILED/,
  )
  await harness.state.confirmDuplicates()
  const batches = harness.calls.filter(
    item => item['type'] === 'download-videos',
  )

  expect(batches.length).toBe(2)
  expect(batches[1]?.['requests']).toStrictEqual([duplicate])
  expect(batches[1]?.['force']).toBe(true)
  expect(harness.state.duplicateRequests.value.length).toBe(0)
  expect(harness.state.message.value).toBe('download.created:1')
  expect(harness.state.requestError.value).toBe('')
})

test('dismissing duplicate confirmation never starts another download', async ({
  onTestFinished,
}) => {
  const harness = await createSubmission(() => ({
    ok: true,
    results: [
      {
        postId: '123',
        mediaIndex: 1,
        result: { ok: false, error: 'duplicateDownload' },
      },
    ],
  }))

  onTestFinished(() => harness.stop())
  await harness.state.submit([request])
  harness.state.dismissDuplicates()
  expect(harness.state.message.value).toBe('')
  await harness.state.confirmDuplicates()
  expect(
    harness.calls.filter(item => item['type'] === 'download-videos').length,
  ).toBe(1)
  expect(harness.state.duplicateRequests.value.length).toBe(0)
})

test('a pending batch cannot show old duplicates or errors after the selected post changes', async ({
  onTestFinished,
}) => {
  for (const shouldReject of [false, true]) {
    const batch = createDeferred<unknown>()
    const postId = vue.shallowRef('123')
    const harness = await createSubmission(() => batch.promise, postId)

    onTestFinished(() => harness.stop())
    const pending = harness.state.submit([request])

    postId.value = '456'
    await vue.nextTick()

    if (shouldReject) {
      batch.reject(new Error('Old post request failed'))
    } else {
      batch.resolve({
        ok: true,
        results: [
          {
            postId: '123',
            mediaIndex: 1,
            result: { ok: false, error: 'duplicateDownload' },
          },
        ],
      })
    }

    await pending
    expect(harness.state.duplicateRequests.value.length).toBe(0)
    expect(harness.state.requestError.value).toBe('')
    expect(harness.state.message.value).toBe('')
    expect(harness.state.isPending.value).toBe(false)
  }
})

test('finishing a batch after disposal does not repopulate prompts or start another refresh', async () => {
  const batch = createDeferred<unknown>()
  const harness = await createSubmission(() => batch.promise)

  const pending = harness.state.submit([request])

  harness.stop()
  const messageAtDisposal = harness.state.message.value
  const callsAtDisposal = harness.calls.length

  batch.resolve({
    ok: true,
    results: [
      {
        postId: '123',
        mediaIndex: 1,
        result: { ok: false, error: 'duplicateDownload' },
      },
    ],
  })
  await pending
  expect(harness.state.duplicateRequests.value.length).toBe(0)
  expect(harness.state.message.value).toBe(messageAtDisposal)
  expect(harness.calls.length).toBe(callsAtDisposal)
})

test('changing the visible cross-post context invalidates a pending duplicate result', async ({
  onTestFinished,
}) => {
  const batch = createDeferred<unknown>()
  const contextKey = vue.shallowRef('123,456')
  const harness = await createSubmission(() => batch.promise, contextKey)

  onTestFinished(() => harness.stop())
  const pending = harness.state.submit([request])

  contextKey.value = '789'
  await vue.nextTick()
  batch.resolve({
    ok: true,
    results: [
      {
        postId: '123',
        mediaIndex: 1,
        result: { ok: false, error: 'duplicateDownload' },
      },
    ],
  })
  await pending
  expect(harness.state.duplicateRequests.value.length).toBe(0)
  expect(harness.state.message.value).toBe('')
})

test('returning to the same post cannot revive a response from an earlier visit', async ({
  onTestFinished,
}) => {
  const batch = createDeferred<unknown>()
  const postId = vue.shallowRef('123')
  const harness = await createSubmission(() => batch.promise, postId)

  onTestFinished(() => harness.stop())
  const pending = harness.state.submit([request])

  postId.value = '456'
  await vue.nextTick()
  postId.value = '123'
  await vue.nextTick()
  batch.resolve({
    ok: true,
    results: [
      {
        postId: '123',
        mediaIndex: 1,
        result: { ok: false, error: 'duplicateDownload' },
      },
    ],
  })
  await pending
  expect(harness.state.duplicateRequests.value.length).toBe(0)
  expect(harness.state.message.value).toBe('')
})

test('rescanning the same visible post IDs preserves pending replies and duplicate notices', async ({
  onTestFinished,
}) => {
  const batch = createDeferred<unknown>()
  const snapshot = vue.shallowRef({ posts: [{ id: '123' }] })
  const harness = await createSubmission(
    () => batch.promise,
    () => snapshot.value.posts.map(post => post.id).join(','),
  )

  onTestFinished(() => harness.stop())
  const pending = harness.state.submit([request])

  snapshot.value = { posts: [{ id: '123' }] }
  await vue.nextTick()
  expect(harness.state.message.value).toBe('download.starting:')

  batch.resolve({
    ok: true,
    results: [
      {
        postId: '123',
        mediaIndex: 1,
        result: { ok: false, error: 'duplicateDownload' },
      },
    ],
  })
  await pending
  expect(harness.state.duplicateRequests.value.length).toBe(1)
  expect(harness.state.message.value).toBe('')

  snapshot.value = { posts: [{ id: '123' }] }
  await vue.nextTick()
  expect(harness.state.duplicateRequests.value.length).toBe(1)
  expect(harness.state.message.value).toBe('')

  snapshot.value = { posts: [{ id: '456' }] }
  await vue.nextTick()
  expect(harness.state.duplicateRequests.value.length).toBe(0)
  expect(harness.state.message.value).toBe('')
})

test('toolbar submissions never read progress or let an old reply unlock a new post', async ({
  onTestFinished,
}) => {
  const first = createDeferred<unknown>()
  const second = createDeferred<unknown>()
  const post = vue.shallowRef('123')
  const harness = await createSubmission(
    () => (post.value === '123' ? first.promise : second.promise),
    post,
  )

  onTestFinished(harness.stop)
  const pending = harness.state.submit([request])

  post.value = '456'
  await vue.nextTick()
  const next = harness.state.submit([{ ...request, postId: '456' }])

  first.resolve({ ok: false, error: 'invalidRequest' })
  await pending
  expect(harness.state.isPending.value).toBe(true)
  expect(harness.state.requestError.value).toBe('')
  second.resolve({
    ok: true,
    results: [
      { postId: '456', mediaIndex: 1, result: { ok: true, downloadId: 1 } },
    ],
  })
  await next
  expect(harness.calls.map(call => call['type'])).toEqual([
    'download-videos',
    'download-videos',
  ])
})

test('unrelated additions and reordering preserve confirmation until its target disappears', async ({
  onTestFinished,
}) => {
  const ids = vue.shallowRef('123')
  const response = createDeferred<unknown>()
  const harness = await createSubmission(() => response.promise, ids)

  onTestFinished(harness.stop)
  const pending = harness.state.submit([request])

  ids.value = '456,123'
  await vue.nextTick()
  response.resolve({
    ok: true,
    results: [
      {
        postId: '123',
        mediaIndex: 1,
        result: { ok: false, error: 'duplicateDownload' },
      },
    ],
  })
  await pending
  ids.value = '123,456'
  await vue.nextTick()
  expect(harness.state.duplicateRequests.value).toEqual([request])
  ids.value = '456'
  await harness.state.confirmDuplicates()
  expect(
    harness.calls.filter(call => call['type'] === 'download-videos'),
  ).toHaveLength(1)
})

test('missing or malformed batch results are reported for each affected request', async ({
  onTestFinished,
}) => {
  const harness = await createSubmission(() => ({
    ok: true,
    results: [{ postId: '123', mediaIndex: 1, result: { ok: true } }, null],
  }))

  onTestFinished(harness.stop)
  await harness.state.submit([
    request,
    { ...request, postId: '456' },
    { ...request, postId: '789' },
  ])
  expect(harness.state.requestError.value).toMatch(/123.*456.*789/)
  expect(harness.state.message.value).toBe('')
})

test('a replaced source cannot be forced even when the post and position are unchanged', async ({
  onTestFinished,
}) => {
  const url = vue.shallowRef(request.url)
  const harness = await createSubmission(
    () => ({
      ok: true,
      results: [
        {
          postId: '123',
          mediaIndex: 1,
          result: { ok: false, error: 'duplicateDownload' },
        },
      ],
    }),
    '123',
    url,
  )

  onTestFinished(harness.stop)
  await harness.state.submit([request])
  expect(harness.state.duplicateRequests.value).toHaveLength(1)
  url.value = 'https://video.twimg.com/other.mp4'
  await harness.state.confirmDuplicates()
  expect(harness.calls).toHaveLength(1)
  expect(harness.state.duplicateRequests.value).toHaveLength(0)
})

test('only duplicate targets that remain visible are confirmed after a partial removal', async ({
  onTestFinished,
}) => {
  const ids = vue.shallowRef('123,456')
  const second = { ...request, postId: '456' }
  const harness = await createSubmission(
    () => ({
      ok: true,
      results: [request, second].map(item => ({
        ...item,
        result: { ok: false, error: 'duplicateDownload' },
      })),
    }),
    ids,
  )

  onTestFinished(harness.stop)
  await harness.state.submit([request, second])
  ids.value = '456'
  expect(harness.state.duplicateRequests.value).toEqual([second])
  await harness.state.confirmDuplicates()
  expect(harness.calls[1]).toEqual({
    type: 'download-videos',
    requests: [second],
    force: true,
  })
})

test('a missing result does not hide another request’s successful admission', async ({
  onTestFinished,
}) => {
  const harness = await createSubmission(() => ({
    ok: true,
    results: [
      { postId: '456', mediaIndex: 1, result: { ok: true, downloadId: 22 } },
    ],
  }))

  onTestFinished(harness.stop)
  await harness.state.submit([request, { ...request, postId: '456' }])
  expect(harness.state.message.value).toBe('download.created:1')
  expect(harness.state.requestError.value).toContain('123|1')
  expect(harness.state.requestError.value).not.toContain('456|1')
})

test('conflicting results cannot enable a forced download', async ({
  onTestFinished,
}) => {
  const harness = await createSubmission(() => ({
    ok: true,
    results: [
      {
        postId: '123',
        mediaIndex: 1,
        result: { ok: false, error: 'duplicateDownload' },
      },
      { postId: '123', mediaIndex: 1, result: { ok: true, downloadId: 22 } },
    ],
  }))

  onTestFinished(harness.stop)
  await harness.state.submit([request])
  await harness.state.confirmDuplicates()
  expect(harness.calls).toHaveLength(1)
  expect(harness.state.requestError.value).toContain('123|1')
})

test('a malformed duplicate invalidates only its own pair in an out-of-order reply', async ({
  onTestFinished,
}) => {
  const harness = await createSubmission(() => ({
    ok: true,
    results: [
      { postId: '456', mediaIndex: 1, result: { ok: true, downloadId: -2 } },
      {
        postId: '123',
        mediaIndex: 1,
        result: { ok: false, error: 'duplicateDownload' },
      },
      null,
      { postId: '123', mediaIndex: 1, result: { ok: true } },
    ],
  }))

  onTestFinished(harness.stop)
  await harness.state.submit([request, { ...request, postId: '456' }])
  expect(harness.state.message.value).toBe('download.created:1')
  expect(harness.state.requestError.value).toContain('123|1')
  expect(harness.state.requestError.value).not.toContain('456|1')
  expect(harness.state.duplicateRequests.value).toHaveLength(0)
})

test('extra replies preserve a full batch and late duplicates invalidate only their own pair', async ({
  onTestFinished,
}) => {
  const requests = Array.from({ length: 100 }, (_, i) => ({
    ...request,
    postId: String(i + 1),
  }))
  const results = requests.map(({ postId, mediaIndex }, i) => ({
    postId,
    mediaIndex,
    result: { ok: true, downloadId: i + 1 },
  }))
  const replies: unknown[] = [null, ...results]
  const harness = await createSubmission(
    () => ({
      ok: true,
      results: replies,
    }),
    requests.map(item => item.postId).join(','),
  )

  onTestFinished(harness.stop)
  await harness.state.submit(requests)
  expect(harness.state.message.value).toBe('download.created:100')
  expect(harness.state.requestError.value).toBe('')

  replies.push({
    postId: '1',
    mediaIndex: 1,
    result: { ok: false, error: 'duplicateDownload' },
  })
  await harness.state.submit(requests)
  expect(harness.state.message.value).toBe('download.created:99')
  expect(harness.state.requestError.value).toContain('1|1')
  expect(harness.state.duplicateRequests.value).toHaveLength(0)
})
