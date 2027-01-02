import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import {
  extractEmbeddedPosts,
  observeEmbeddedPosts,
} from '../../entrypoints/content/embeddedPosts'

const post = {
  rest_id: '123',
  details: { full_text: 'A "quoted" title with a newline\n' },
  media_entities2: [
    {
      type: 'video',
      id_str: '456',
      video_info: {
        variants: [
          {
            url: 'https://video.twimg.com/amplify_video/456/vid/320x426/sample.mp4',
          },
        ],
      },
    },
  ],
}

function result(data: unknown) {
  return `result:$R[36]={kind:0,value:${JSON.stringify(JSON.stringify({ data }))}}`
}

test('decodes public post and subsequent timeline results without evaluating scripts', () => {
  for (const root of [
    'tweet_result_by_rest_id',
    'threaded_conversation_with_injections_v2',
    'user_result_by_screen_name',
  ]) {
    const data = result({ [root]: { result: post } })
    const script = `($R=>$R[38].next({kind:1,${data}}))($R);throw Error()`

    expect(extractEmbeddedPosts(script)).toMatchObject([
      { id: '123', text: post.details.full_text, media: [{ id: '456' }] },
    ])
  }
})

test('skips unrelated and malformed data while reading subsequent public results', () => {
  const other = result({ direct_messages: { result: post } })
  const data = result({
    tweet_result_by_rest_id: { result: post },
    unrelated: { ...post, rest_id: '789' },
  })
  const malformed = 'result:$R[2]={kind:0,value:"{bad json}"}'

  expect(extractEmbeddedPosts(other)).toEqual([])
  expect(extractEmbeddedPosts(JSON.stringify(post))).toEqual([])
  expect(
    extractEmbeddedPosts(
      `(self.$R=self.$R||{});[${other},${malformed},${data}]`,
    ).map(item => item.id),
  ).toEqual(['123'])
})

test('captures a transient script once and stops observing at DOM readiness or invalidation', () => {
  const document = Object.assign(new EventTarget(), { readyState: 'loading' })
  const observe = vi.fn()
  const disconnect = vi.fn()
  const onPost = vi.fn()

  class Script {
    src = ''
    textContent = result({ tweet_result_by_rest_id: { result: post } })
  }

  const script = new Script()
  const mutations = [
    { target: document, addedNodes: [script] },
    { target: script, addedNodes: [] },
  ]
  let deliver = () => {}

  vi.stubGlobal('document', document)
  vi.stubGlobal('HTMLScriptElement', Script)
  vi.stubGlobal(
    'MutationObserver',
    class {
      constructor(callback: (records: typeof mutations) => void) {
        deliver = () => callback(mutations)
      }
      observe = observe
      disconnect = disconnect
    },
  )

  for (const pathname of ['/messages', '/i/chat/456', '/messages/123']) {
    vi.stubGlobal('location', { pathname })
    observeEmbeddedPosts({ signal: new AbortController().signal, onPost })
  }

  expect(observe).not.toHaveBeenCalled()
  const controller = new AbortController()

  vi.stubGlobal('location', { pathname: '/example/status/123/video/1' })
  observeEmbeddedPosts({ signal: controller.signal, onPost })
  expect(observe).toHaveBeenCalledOnce()
  deliver()
  expect(onPost).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: '123' }),
  )
  document.dispatchEvent(new Event('DOMContentLoaded'))
  controller.abort()
  expect(disconnect).toHaveBeenCalledOnce()

  vi.stubGlobal('location', { pathname: '/example' })
  const next = new AbortController()

  observeEmbeddedPosts({ signal: next.signal, onPost })
  next.abort()
  expect(disconnect).toHaveBeenCalledTimes(2)
})

test('captures a video when the parser appends the rest of an inline result to its text node', () => {
  const document = Object.assign(new EventTarget(), { readyState: 'loading' })
  const observe = vi.fn()
  const onPost = vi.fn()
  const data = result({ user_result_by_screen_name: { result: post } })

  class Script {
    src = ''
    textContent = data.slice(0, -12)
  }

  const script = new Script()
  const text = { parentElement: script }
  const deliver = vi.fn()

  vi.stubGlobal('document', document)
  vi.stubGlobal('location', { pathname: '/author' })
  vi.stubGlobal('HTMLScriptElement', Script)
  vi.stubGlobal(
    'MutationObserver',
    class {
      constructor(callback: MutationCallback) {
        deliver.mockImplementation(callback)
      }
      observe = observe
      disconnect() {}
    },
  )

  observeEmbeddedPosts({ signal: new AbortController().signal, onPost })
  deliver([{ type: 'childList', target: script, addedNodes: [text] }])
  expect(onPost).not.toHaveBeenCalled()
  script.textContent = data
  deliver([{ type: 'characterData', target: text, addedNodes: [] }])
  expect(onPost).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: '123' }),
  )
  expect(observe).toHaveBeenCalledWith(
    document,
    expect.objectContaining({ characterData: true }),
  )
})

test('detects photo-only posts without a player in public page scripts', () => {
  const data = result({
    tweet_result_by_rest_id: {
      result: {
        rest_id: '123',
        media_entities2: [
          {
            type: 'photo',
            media_url_https: 'https://pbs.twimg.com/media/abc.png',
          },
        ],
      },
    },
  })

  expect(extractEmbeddedPosts(data)).toMatchObject([
    {
      id: '123',
      media: [
        {
          kind: MEDIA_KINDS.photo,
          imageUrl: 'https://pbs.twimg.com/media/abc?format=png&name=orig',
        },
      ],
    },
  ])
})

test('shares only public text posts with reader and reply filters', () => {
  const visit = vi.fn()
  const tweet = { rest_id: '123', legacy: { full_text: 'hello' } }
  const script = result({
    threaded_conversation_with_injections_v2: { result: tweet },
    direct_messages: { result: { ...tweet, rest_id: '456' } },
  })

  expect(extractEmbeddedPosts(script, undefined, visit)).toEqual([])
  expect(visit).toHaveBeenCalledExactlyOnceWith(tweet)
})

test('reads the signed-in viewer and public timeline from X JSON batches without accepting unrelated records', () => {
  const viewer = {
    viewer: {
      user_results: {
        result: { rest_id: '1', core: { screen_name: 'owner' } },
      },
    },
  }
  const timeline = { user_result_by_screen_name: { result: post } }
  const record = (data: unknown) => ({
    kind: 1,
    result: { kind: 0, value: { data } },
  })
  const accept = vi.fn()
  const batch = JSON.stringify([
    record(viewer),
    record(timeline),
    record({ unrelated: true }),
    { kind: 1, result: { kind: 2, value: { data: viewer } } },
  ])

  expect(extractEmbeddedPosts(batch.slice(0, -1), accept)).toEqual([])
  expect(accept).not.toHaveBeenCalled()
  expect(extractEmbeddedPosts(batch, accept)).toMatchObject([{ id: '123' }])
  expect(accept.mock.calls).toEqual([[{ data: viewer }], [{ data: timeline }]])
})
