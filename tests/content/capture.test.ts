import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import { UNFOLLOW_RESULTS } from '~/features/relationships/constants/following'
import * as constants from '../../constants/video'
import capture from '../../entrypoints/capture.content'
import { isRecord } from '../../utils/isRecord'
import * as broadcast from '../../utils/replay/broadcast'
import { stubGlobals } from '../helpers/globals'

/**
 * Allowed MP4 URL embedded in the observed response fixture.
 */
const mediaUrl =
  'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/sample.mp4'
/**
 * Minimal X response containing one downloadable video in the legacy media list.
 */
const payload = {
  rest_id: '2105974296740811141',
  legacy: {
    extended_entities: {
      media: [
        {
          id_str: '1',
          type: 'video',
          video_info: { variants: [{ url: mediaUrl }] },
        },
      ],
    },
  },
}

/**
 * Executes the page capture script with mocked fetch, XHR, and message channels.
 *
 * @param response - Native response that the fetch stub should resolve with.
 * @param readyState - Document loading phase at capture startup.
 * @returns The simulated page APIs, captured messages, replay listeners, and XHR class.
 * @throws When the entrypoint cannot be loaded or imports an unexpected module.
 */
function createHarness(
  response: Response,
  readyState = 'complete',
  href = 'https://x.com/home',
) {
  const messages: unknown[] = []
  const activations = new Map<string, (event: unknown) => void>()
  const listeners: Array<(event: unknown) => void> = []
  const promise = Promise.resolve(response)

  class MockXhr extends EventTarget {
    addedListeners = vi.spyOn(this as EventTarget, 'addEventListener')
    removedListeners = vi.spyOn(this as EventTarget, 'removeEventListener')
    status = 200
    responseType = 'json'
    responseURL = ''
    response = payload
    responseText = JSON.stringify(payload)
    contentType: string | null = 'application/json'
    openArgs: unknown[] = []
    autoComplete = true
    sendError?: Error
    openError?: Error
    /**
     * Supplies the configured content type for the XHR response.
     *
     * @returns The response MIME type, when provided.
     */
    getResponseHeader() {
      return this.contentType
    }
    /**
     * Records arguments passed through the capture script's XHR open wrapper.
     *
     * @param args - Native open arguments supplied by the test.
     */
    open(...args: unknown[]) {
      if (this.openError) {
        throw this.openError
      }

      this.openArgs = args
      this.dispatchEvent(new Event('readystatechange'))
    }
    /**
     * Synchronously emits the load event to exercise XHR response capture.
     */
    send() {
      if (this.sendError) {
        throw this.sendError
      }

      if (this.autoComplete) {
        this.dispatchEvent(new Event('load'))
        this.dispatchEvent(new Event('loadend'))
      }
    }
  }

  const window = {
    /**
     * Returns the original promise so tests can check that capture preserves its identity.
     *
     * @returns The promise resolving to the supplied response.
     */
    fetch: (_url: string) => promise,
    /**
     * Records messages published by the capture script.
     *
     * @param message - Payload posted to the simulated page channel.
     * @returns The number of recorded messages after appending the payload.
     */
    postMessage: (message: unknown) => messages.push(message),
    /**
     * Collects replay listeners for explicit delivery by the test.
     *
     * @param type - Only message callbacks receive replay events.
     * @param listener - Callback registered by the capture entrypoint.
     */
    addEventListener(type: string, listener: (event: unknown) => void) {
      if (type === 'message') {
        listeners.push(listener)
      } else if (type === 'click' || type === 'keydown') {
        activations.set(type, listener)
      }
    },
  }

  stubGlobals({
    document: Object.assign(new EventTarget(), { readyState }),
    window,
    XMLHttpRequest: MockXhr,
    location: new URL(href),
  })
  expect.assert(capture.world === 'MAIN')
  capture.main()

  function expectObserversReleased(xhr: MockXhr) {
    const observers = xhr.addedListeners.mock.calls.filter(
      ([event]) => event === 'load' || event === 'loadend',
    )

    expect(observers.map(([event]) => event)).toEqual(
      expect.arrayContaining(['load', 'loadend']),
    )

    for (const [event, listener] of observers) {
      expect(xhr.removedListeners).toHaveBeenCalledWith(event, listener)
    }
  }

  return {
    window,
    messages,
    activations,
    listeners,
    promise,
    MockXhr,
    expectObserversReleased,
  }
}

test('boots independently, preserves fetch promise and leaves response readable', async () => {
  const response = Response.json(payload)
  const harness = createHarness(response)
  const { fetch } = harness.window

  expect(fetch('https://x.com/i/api/graphql/hash/TweetDetail')).toBe(
    harness.promise,
  )
  expect(isRecord(harness.messages[0]) && harness.messages[0]['type']).toBe(
    'capture-ready',
  )
  await vi.waitFor(() => {
    expect(harness.messages).toContainEqual(
      expect.objectContaining({ type: 'post' }),
    )
  })
  expect(await response.json()).toStrictEqual(payload)
})

test('ignores direct-message operations and responses redirected outside the capture scope', async () => {
  const tweetUrl = 'https://x.com/i/api/graphql/hash/TweetDetail'
  const messageUrl = 'https://x.com/i/api/graphql/hash/DmAllSearchSlice'
  const redirected = Response.json(payload)

  Object.defineProperty(redirected, 'url', {
    value: 'https://example.org/i/api/graphql/hash/TweetDetail',
  })

  for (const [input, response] of [
    [messageUrl, Response.json(payload)],
    [tweetUrl, redirected],
  ] as const) {
    const clone = vi.spyOn(response, 'clone')
    const harness = createHarness(response)
    const xhr = new harness.MockXhr()

    await harness.window.fetch(input)
    xhr.open('GET', input)
    xhr.responseURL = response.url || input
    xhr.send()
    expect(clone).not.toHaveBeenCalled()
    expect(
      harness.messages.map(message => isRecord(message) && message['type']),
    ).toStrictEqual(['capture-ready'])
  }
})

test('replays cached videos when the isolated script starts later', async () => {
  const harness = createHarness(Response.json(payload))
  const xhr = new harness.MockXhr()

  xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
  xhr.send()
  harness.messages.length = 0
  harness.listeners[0]?.({
    source: harness.window,
    origin: 'https://x.com',
    data: { channel: constants.MEDIA_CAPTURE_CHANNEL, type: 'ready' },
  })
  expect(
    harness.messages.filter(
      message => isRecord(message) && message['type'] === 'post',
    ).length,
  ).toBe(1)
  expect(xhr.openArgs).toStrictEqual([
    'GET',
    'https://x.com/i/api/graphql/hash/TweetDetail',
  ])
})

test('joins a direct BroadcastQuery response with a Periscope playback response missing its content type', async () => {
  const broadcastId = 'FixtureReplay'
  const mediaKey = '28_1200'
  const playlist = 'https://prod-fastly-p.video.pscp.tv/replay/master.m3u8'
  const response = new Response(
    new TextEncoder().encode(
      JSON.stringify({ source: { location: playlist, streamType: 'HLS' } }),
    ),
  )
  const harness = createHarness(response)
  const { fetch } = harness.window
  const xhr = new harness.MockXhr()

  expect(response.headers.get('content-type')).toBeNull()
  await fetch(`https://api.x.com/1.1/live_video_stream/status/${mediaKey}`)

  xhr.responseType = 'text'
  xhr.responseText = JSON.stringify({
    data: {
      broadcast_by_rest_id: {
        available_for_replay: true,
        broadcast_id: broadcastId,
        media_key: mediaKey,
        state: 'Ended',
      },
    },
  })
  xhr.open('GET', 'https://api.x.com/graphql/hash/BroadcastQuery')
  xhr.send()
  await vi.waitFor(() => {
    expect(harness.messages).toContainEqual(
      expect.objectContaining({ type: 'broadcast-replay' }),
    )
  })

  const replay = harness.messages.find(
    message => isRecord(message) && message['type'] === 'broadcast-replay',
  )

  expect.assert(isRecord(replay))
  expect(broadcast.normalizeBroadcastReplay(replay['replay'])?.playlist).toBe(
    playlist,
  )
  expect(
    broadcast.normalizeBroadcastReplay(replay['replay'])?.post.broadcastId,
  ).toBe(broadcastId)
})

test('captures an X replay when the same-origin playback XHR has no content type', () => {
  const harness = createHarness(Response.json(payload))
  const xhr = new harness.MockXhr()
  const broadcastId = 'FixtureReplay'
  const mediaKey = '28_1200'
  const playlist = 'https://prod-fastly-p.video.pscp.tv/replay/master.m3u8'

  xhr.responseType = ''
  xhr.open('GET', '/i/api/graphql/hash/BroadcastQuery')
  xhr.responseURL = 'https://x.com/i/api/graphql/hash/BroadcastQuery'
  xhr.responseText = JSON.stringify({
    data: {
      broadcast: {
        available_for_replay: true,
        broadcast_id: broadcastId,
        media_key: mediaKey,
        state: 'Ended',
      },
    },
  })
  xhr.send()

  const playbackPath = `/i/api/1.1/live_video_stream/status/${mediaKey}`

  xhr.open('GET', playbackPath)
  xhr.responseURL = `https://x.com${playbackPath}`
  xhr.contentType = null
  xhr.responseText = JSON.stringify({ source: { location: playlist } })
  xhr.send()

  const replay = harness.messages.find(
    message => isRecord(message) && message['type'] === 'broadcast-replay',
  )

  expect.assert(isRecord(replay))
  expect(broadcast.normalizeBroadcastReplay(replay['replay'])?.playlist).toBe(
    playlist,
  )
  expect(
    broadcast.normalizeBroadcastReplay(replay['replay'])?.post.broadcastId,
  ).toBe(broadcastId)
})

test('captures text JSON while ignoring malformed and non-object XHR payloads', () => {
  const harness = createHarness(Response.json(payload))

  for (const responseText of [
    JSON.stringify(payload),
    '{broken',
    'null',
    '42',
  ]) {
    const xhr = new harness.MockXhr()

    xhr.responseType = 'text'
    xhr.responseText = responseText
    xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
    xhr.send()
    expect(xhr.responseText).toBe(responseText)
  }

  const posts = harness.messages.filter(
    message => isRecord(message) && message['type'] === 'post',
  )

  expect(posts.length).toBe(1)
})

test('ignores unrelated requests, direct messages and cross-origin replay messages', async () => {
  const response = Response.json(payload)
  const clone = vi.spyOn(response, 'clone')
  const harness = createHarness(response)
  const { fetch } = harness.window

  await fetch('https://other.test/i/api/graphql/hash/TweetDetail')
  await fetch('https://x.com/i/api/1.1/dm/inbox_initial_state.json')
  expect(clone).not.toHaveBeenCalled()
  expect(harness.messages.length).toBe(1)
  harness.listeners[0]?.({
    source: harness.window,
    origin: 'https://evil.test',
    data: { channel: constants.MEDIA_CAPTURE_CHANNEL, type: 'ready' },
  })
  expect(harness.messages.length).toBe(1)
})

test('reports failed native Following requests only on the dedicated sync page', async () => {
  const url = 'https://x.com/i/api/graphql/hash/Following'
  const response = new Response(null, { status: 503 })
  const ordinary = createHarness(response)

  await ordinary.window.fetch(url)
  expect(ordinary.messages).toHaveLength(1)
  const harness = createHarness(
    response,
    'complete',
    'https://x.com/owner/following#xtk-following',
  )

  await harness.window.fetch(url.replace('Following', 'Followers'))
  expect(harness.messages).toHaveLength(1)
  await harness.window.fetch(url)
  const xhr = new harness.MockXhr()

  xhr.autoComplete = false
  xhr.open('GET', url)
  xhr.send()
  xhr.dispatchEvent(new Event('error'))
  xhr.dispatchEvent(new Event('loadend'))
  xhr.dispatchEvent(new Event('timeout'))
  expect(harness.messages.slice(1)).toEqual(
    Array.from({ length: 2 }, () => ({
      channel: constants.MEDIA_CAPTURE_CHANNEL,
      type: 'following-sync',
      evidence: { kind: 'network' },
    })),
  )
})

for (const termination of ['abort', 'error', 'timeout']) {
  test(`releases observers after ${termination} and ignores an excluded response on XHR reuse`, () => {
    const harness = createHarness(Response.json(payload))
    const xhr = new harness.MockXhr()

    xhr.autoComplete = false
    xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
    xhr.send()
    xhr.dispatchEvent(new Event(termination))
    xhr.dispatchEvent(new Event('loadend'))
    harness.expectObserversReleased(xhr)

    xhr.autoComplete = true
    xhr.open('GET', 'https://x.com/i/api/1.1/dm/inbox_initial_state.json')
    xhr.send()
    expect(harness.messages.length, 'only capture-ready is published').toBe(1)

    xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
    xhr.send()
    expect(
      harness.messages.length,
      'a later eligible response is captured',
    ).toBe(2)
    harness.expectObserversReleased(xhr)
  })
}

test('reopening a pending XHR replaces its observer even without a terminal event', () => {
  const harness = createHarness(Response.json(payload))
  const xhr = new harness.MockXhr()

  xhr.autoComplete = false
  xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
  xhr.send()
  xhr.open('GET', 'https://other.test/i/api/graphql/hash/TweetDetail')
  harness.expectObserversReleased(xhr)
  xhr.autoComplete = true
  xhr.send()
  expect(harness.messages.length).toBe(1)

  xhr.autoComplete = false

  for (let index = 0; index < 3; index++) {
    xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
    xhr.send()
  }

  xhr.dispatchEvent(new Event('load'))
  xhr.dispatchEvent(new Event('loadend'))
  expect(harness.messages.length, 'the replacement is captured once').toBe(2)
})

test('a synchronous send failure preserves its error and leaves no stale capture observer', () => {
  const harness = createHarness(Response.json(payload))
  const xhr = new harness.MockXhr()
  const error = new Error('send failed')

  xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
  xhr.sendError = error
  expect(() => xhr.send()).toThrow(
    expect.toSatisfy(candidate => candidate === error),
  )
  harness.expectObserversReleased(xhr)

  xhr.sendError = undefined
  xhr.send()
  expect(harness.messages.length, 'retrying send captures exactly once').toBe(2)
})

test('a rejected second send preserves capture of the already pending request', () => {
  const harness = createHarness(Response.json(payload))
  const xhr = new harness.MockXhr()

  xhr.autoComplete = false
  xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
  xhr.send()
  const error = new Error('request already sent')

  xhr.sendError = error
  expect(() => xhr.send()).toThrow(
    expect.toSatisfy(candidate => candidate === error),
  )
  xhr.dispatchEvent(new Event('load'))
  xhr.dispatchEvent(new Event('loadend'))
  expect(harness.messages.length, 'the pending request is captured once').toBe(
    2,
  )
  harness.expectObserversReleased(xhr)
})

test('a rejected open preserves the pending request identity and native error', () => {
  const harness = createHarness(Response.json(payload))
  const xhr = new harness.MockXhr()

  xhr.autoComplete = false
  xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
  xhr.send()
  const error = new Error('invalid URL')

  xhr.openError = error
  expect(() => xhr.open('GET', 'invalid URL')).toThrow(
    expect.toSatisfy(candidate => candidate === error),
  )
  xhr.dispatchEvent(new Event('load'))
  xhr.dispatchEvent(new Event('loadend'))
  expect(harness.messages.length).toBe(2)
})

test('send inside the synchronous open event uses the new request eligibility', () => {
  const harness = createHarness(Response.json(payload))
  const xhr = new harness.MockXhr()

  xhr.addEventListener('readystatechange', () => xhr.send())
  xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
  expect(harness.messages.length, 'the eligible response is captured').toBe(2)
  xhr.open('GET', 'https://x.com/i/api/1.1/dm/inbox_initial_state.json')
  expect(harness.messages.length, 'the excluded response is ignored').toBe(2)
  harness.expectObserversReleased(xhr)
})

test('captures the public post query on api.x.com without opening unrelated GraphQL operations', async () => {
  const result = {
    rest_id: payload.rest_id,
    media_entities2: payload.legacy.extended_entities.media,
  }
  const response = Response.json({
    data: { tweet_result_by_rest_id: { result } },
  })
  const harness = createHarness(response)
  const { fetch } = harness.window
  const clone = vi.spyOn(response, 'clone')

  for (const path of [
    'DmAllSearchSlice',
    'UserSportsProfile',
    'TweetResultByRestIdExtra',
  ]) {
    await fetch(`https://api.x.com/graphql/hash/${path}`)
  }

  expect(clone).not.toHaveBeenCalled()
  await fetch('https://api.x.com/graphql/hash/TweetResultByRestId')
  expect(clone).toHaveBeenCalledOnce()
  await vi.waitFor(() => {
    expect(harness.messages).toContainEqual(
      expect.objectContaining({
        type: 'post',
        post: expect.objectContaining({ id: payload.rest_id }),
      }),
    )
  })
})

test('only publishes successful media viewer responses with supported post data', () => {
  const harness = createHarness(Response.json({}))
  const url = 'https://api.x.com/graphql/hash/tweetMediaViewerQuery'
  const xhr = new harness.MockXhr()

  xhr.status = 404
  xhr.open('GET', url)
  xhr.send()
  expect(harness.messages).toHaveLength(1)

  xhr.status = 200
  xhr.open('GET', url)
  xhr.send()
  expect(harness.messages).toContainEqual(
    expect.objectContaining({
      type: 'post',
      post: expect.objectContaining({ id: payload.rest_id }),
    }),
  )
})

test('publishes merged media after partial responses for the same post', () => {
  const { MockXhr, messages } = createHarness(Response.json(payload))
  const xhr = new MockXhr()
  const url = 'https://x.com/i/api/graphql/hash/TweetDetail'

  xhr.open('GET', url)
  xhr.send()
  xhr.response = {
    rest_id: payload.rest_id,
    legacy: {
      extended_entities: {
        media: [
          {
            id_str: '1',
            type: 'video',
            video_info: {
              variants: [{ url: 'https://video.twimg.com/640x360/low.mp4' }],
            },
          },
        ],
      },
    },
  }
  xhr.open('GET', url)
  xhr.send()
  expect(messages.at(-1)).toMatchObject({
    post: {
      media: [
        {
          variants: [
            { url: mediaUrl },
            { url: 'https://video.twimg.com/640x360/low.mp4' },
          ],
        },
      ],
    },
  })
})

test('captures mixed posts on public profile timeline navigation without matching unrelated queries', async () => {
  const response = Response.json({
    data: {
      user_result_by_screen_name: {
        result: {
          timeline: [
            {
              rest_id: payload.rest_id,
              media_entities2: [
                {
                  type: 'photo',
                  id_str: '2',
                  media_url_https: 'https://pbs.twimg.com/media/sample.jpg',
                },
                ...payload.legacy.extended_entities.media,
              ],
            },
          ],
        },
      },
    },
  })
  const harness = createHarness(response)
  const { fetch } = harness.window
  const clone = vi.spyOn(response, 'clone')

  await fetch('https://api.x.com/graphql/hash/UserOriginalsTimelineExtra')
  expect(clone).not.toHaveBeenCalled()
  await fetch('https://api.x.com/graphql/hash/UserOriginalsTimeline')
  expect(clone).toHaveBeenCalledOnce()
  await vi.waitFor(() => {
    expect(harness.messages.at(-1)).toMatchObject({
      type: 'post',
      post: {
        id: payload.rest_id,
        media: [{ kind: MEDIA_KINDS.photo }, { kind: MEDIA_KINDS.video }],
      },
    })
  })
})

test('replies to a viewer retry after X loads the signed-in account through GraphQL', () => {
  const { window, messages, listeners, MockXhr } = createHarness(
    Response.json({}),
  )
  const request = () =>
    listeners[0]?.({
      source: window,
      origin: location.origin,
      data: {
        channel: constants.MEDIA_CAPTURE_CHANNEL,
        type: 'request-viewer',
      },
    })
  const viewer = { viewerId: '2105974296740811141', handle: 'reader' }
  const xhr = new MockXhr()

  Object.assign(xhr, {
    response: {
      data: {
        viewer: {
          user_results: {
            result: {
              rest_id: viewer.viewerId,
              core: { screen_name: viewer.handle },
            },
          },
        },
      },
    },
  })
  xhr.open('GET', 'https://api.x.com/graphql/hash/Viewer')
  xhr.send()
  messages.length = 0
  request()
  expect(messages).toContainEqual({
    channel: constants.MEDIA_CAPTURE_CHANNEL,
    type: 'viewer',
    viewer,
  })
})

test('retains only the account fields when X removes its initial state before the first viewer request', () => {
  const disconnect = vi.fn()
  let deliver = () => {}

  vi.stubGlobal(
    'MutationObserver',
    class {
      constructor(callback: () => void) {
        deliver = callback
      }
      observe() {}
      disconnect = disconnect
    },
  )

  const { window, listeners, messages } = createHarness(
    Response.json({}),
    'loading',
  )

  Reflect.set(window, '__INITIAL_STATE__', {
    session: { user_id: '10' },
    entities: {
      users: { entities: { 10: { screen_name: 'reader', name: 'Reader' } } },
    },
  })
  deliver()
  Reflect.deleteProperty(window, '__INITIAL_STATE__')
  listeners[0]?.({
    source: window,
    origin: location.origin,
    data: { channel: constants.MEDIA_CAPTURE_CHANNEL, type: 'request-viewer' },
  })
  expect(messages.at(-1)).toStrictEqual({
    channel: constants.MEDIA_CAPTURE_CHANNEL,
    type: 'viewer',
    viewer: { viewerId: '10', handle: 'reader' },
  })
  expect(disconnect).toHaveBeenCalledOnce()
})

test('publishes a late account response but ignores a visited user with the same fields', async () => {
  const account = { id_str: '21', screen_name: 'new_reader', name: 'Reader' }
  const { window, messages, listeners, MockXhr } = createHarness(
    Response.json(account),
  )

  listeners[0]?.({
    source: window,
    origin: location.origin,
    data: { channel: constants.MEDIA_CAPTURE_CHANNEL, type: 'request-viewer' },
  })
  const xhr = new MockXhr()

  Object.assign(xhr, { response: account })
  xhr.open('GET', 'https://x.com/i/api/1.1/users/show.json')
  xhr.send()
  expect(messages).toHaveLength(1)

  await window.fetch('https://x.com/i/api/1.1/account/verify_credentials.json')
  await vi.waitFor(() => {
    expect(messages.at(-1)).toStrictEqual({
      channel: constants.MEDIA_CAPTURE_CHANNEL,
      type: 'viewer',
      viewer: { viewerId: '21', handle: 'new_reader' },
    })
  })
})

test('publishes originals for the current archive alongside downloadable media', () => {
  const { MockXhr, messages } = createHarness(Response.json({}))
  const xhr = new MockXhr()
  const owner = { rest_id: '123', core: { screen_name: 'Example' } }
  const tweet = {
    rest_id: payload.rest_id,
    media_entities2: payload.legacy.extended_entities.media,
    core: { user_results: { result: owner } },
    details: { full_text: 'Public post', created_at_ms: 1797143757000 },
  }
  const entry = {
    entry_id: `tweet-${tweet.rest_id}`,
    content: { itemContent: { tweet_results: { result: tweet } } },
  }
  const timeline = { instructions: [{ entries: [entry] }] }
  const result = { profile_user_originals_timeline: { timeline } }

  Object.assign(xhr, {
    response: { data: { user_result_by_screen_name: { result } } },
  })
  location.href = 'https://x.com/Example'
  xhr.open(
    'GET',
    'https://api.x.com/graphql/hash/UserOriginalsTimeline?cursor=next',
  )
  xhr.send()
  expect(messages).toContainEqual(expect.objectContaining({ type: 'post' }))
  expect(messages).toContainEqual(
    expect.objectContaining({
      type: 'profile',
      route: 'example',
      profile: { userId: '123', author: 'Example' },
      posts: [expect.objectContaining({ id: tweet.rest_id, userId: '123' })],
    }),
  )
})

test('identifies a profile from the public user query before any posts arrive', () => {
  const { MockXhr, messages } = createHarness(Response.json({}))
  const xhr = new MockXhr()
  const result = { rest_id: '123', core: { screen_name: 'Example' } }

  Object.assign(xhr, {
    response: { data: { user_result_by_screen_name: { result } } },
  })
  location.href = 'https://x.com/Example'
  xhr.open('GET', 'https://api.x.com/graphql/hash/UserByScreenName')
  xhr.send()
  expect(messages.at(-1)).toMatchObject({
    type: 'profile',
    profile: { userId: '123', author: 'Example' },
    posts: [],
  })
})

test('publishes reply metadata and reader bodies only for enabled consumers', () => {
  const harness = createHarness(Response.json(payload))
  const xhr = new harness.MockXhr()
  const read = () => {
    harness.messages.length = 0
    xhr.open('GET', 'https://x.com/i/api/graphql/hash/TweetDetail')
    xhr.send()

    return harness.messages.map(message => isRecord(message) && message['type'])
  }

  xhr.response = Object.assign(structuredClone(payload), {
    __typename: 'Tweet',
  })
  expect(read()).toEqual(['post'])
  harness.listeners[0]?.({
    source: harness.window,
    origin: 'https://x.com',
    data: {
      channel: constants.MEDIA_CAPTURE_CHANNEL,
      type: 'reader-enabled',
      enabled: true,
      replies: true,
      duplicates: false,
    },
  })
  expect(read()).toEqual(['reader-posts', 'timeline-identities', 'post'])
})

test('captures successful native follow operations only and ignores echoed direction', async () => {
  const account = { id_str: '123', screen_name: 'alice', following: false }
  const { window, messages, MockXhr } = createHarness(Response.json(account))

  await window.fetch('/i/api/1.1/friendships/create.json')
  await vi.waitFor(() =>
    expect(messages).toContainEqual(
      expect.objectContaining({
        type: 'relationships',
        items: [expect.objectContaining({ id: '123', following: true })],
      }),
    ),
  )
  const xhr = new MockXhr()

  xhr.open('POST', '/i/api/1.1/friendships/destroy.json')
  Object.assign(xhr, { response: account, status: 403 })
  xhr.send()
  expect(
    messages.filter(item => isRecord(item) && item['type'] === 'relationships'),
  ).toHaveLength(1)
})

test('drops delayed viewer and timeline responses across an account switch and return', () => {
  const { window, messages, listeners, MockXhr } = createHarness(
    Response.json({}),
  )

  listeners[0]?.({
    source: window,
    origin: location.origin,
    data: { channel: constants.MEDIA_CAPTURE_CHANNEL, type: 'request-viewer' },
  })

  function start(query: string, response: unknown) {
    const xhr = new MockXhr()

    Object.assign(xhr, { autoComplete: false, response })
    xhr.open('GET', `https://api.x.com/graphql/hash/${query}`)
    xhr.send()

    return () => xhr.dispatchEvent(new Event('load'))
  }

  const viewer = (id: string) =>
    start('Viewer', {
      data: {
        viewer: {
          user_results: {
            result: { rest_id: id, core: { screen_name: `user${id}` } },
          },
        },
      },
    })

  viewer('1')()
  const delayed = viewer('1')
  const timeline = start('HomeTimeline', {
    rest_id: '333',
    core: { screen_name: 'alice' },
    relationship_counts: { followers: 20 },
  })

  viewer('2')()
  messages.length = 0
  delayed()
  expect(messages).toEqual([])
  viewer('1')()
  messages.length = 0
  timeline()
  expect(messages).toEqual([])
})

test('only reports the exact profile count in a dedicated following sync tab', () => {
  const { MockXhr, messages } = createHarness(Response.json({}))
  const xhr = new MockXhr()
  const result = {
    rest_id: '123',
    core: { screen_name: 'Example' },
    relationship_counts: { following: 60 },
  }

  Object.assign(xhr, { response: { data: { user: { result } } } })
  const url = 'https://api.x.com/graphql/hash/UserByScreenName'
  const message = expect.objectContaining({
    type: 'following-sync',
    evidence: { kind: 'profile', id: '123', total: 60 },
  })

  location.href = 'https://x.com/Example'
  xhr.open('GET', url)
  xhr.send()
  expect(messages).not.toContainEqual(message)

  location.hash = '#xtk-following'
  xhr.open('GET', url)
  xhr.send()
  expect(messages).toContainEqual(message)
})

test.each([
  'https://x.com/i/api/graphql/hash/UserRepliesTimeline',
  'https://api.x.com/graphql/hash/UserRepliesTimeline',
  'https://x.com/i/api/graphql/hash/UserTweetsAndReplies',
])('captures only the profile reply and its direct parent from %s', url => {
  const { MockXhr, messages } = createHarness(Response.json({}))
  const xhr = new MockXhr()
  const owner = { rest_id: '123', core: { screen_name: 'Example' } }
  const parent = {
    rest_id: '101',
    core: {
      user_results: {
        result: { rest_id: '456', core: { screen_name: 'Other' } },
      },
    },
    legacy: { full_text: 'Parent' },
  }
  const reply = {
    rest_id: '102',
    core: { user_results: { result: owner } },
    ...(url.endsWith('UserRepliesTimeline')
      ? {
          reply_to_results: { rest_id: '101' },
          details: { full_text: 'Reply' },
        }
      : { legacy: { full_text: 'Reply', in_reply_to_status_id_str: '101' } }),
  }
  const items = [parent, reply].map(result => ({
    item: { itemContent: { tweet_results: { result } } },
  }))
  const entries = [{ entryId: 'profile-conversation-102', content: { items } }]
  const result = {
    ...owner,
    [url.endsWith('UserRepliesTimeline')
      ? 'profile_user_replies_timeline'
      : 'timeline']: { timeline: { instructions: [{ entries }] } },
  }

  Object.assign(xhr, { response: { data: { user: { result } } } })
  location.href = 'https://x.com/Example/with_replies'
  xhr.open('GET', url)
  xhr.send()
  expect(messages).toContainEqual(
    expect.objectContaining({
      type: 'profile',
      route: 'example',
      signals: expect.objectContaining({
        samples: [expect.objectContaining({ id: '102', parent: '101' })],
      }),
    }),
  )
})

test('two main-world hooks share one publisher and isolate subscriptions from legacy clients', async () => {
  const response = Response.json({
    data: { home: { home_timeline_urt: { instructions: [] } } },
  })
  const h = createHarness(response)

  expect.assert(capture.world === 'MAIN')
  capture.main()
  const first = crypto.randomUUID()
  const second = crypto.randomUUID()
  const send = (
    client: string,
    enabled: boolean,
    channel = 'x-toolkit:ad-timeline:v3',
  ) => {
    for (const listener of h.listeners) {
      listener({
        source: h.window,
        origin: location.origin,
        data: { channel, type: 'ads-enabled', client, enabled },
      })
    }
  }
  const reports = () =>
    h.messages
      .filter(m => isRecord(m) && m['report'])
      .map(m => Reflect.get(m as object, 'client'))

  send(first, true)
  send(first, true)
  send(second, true)
  send(first, false, constants.MEDIA_CAPTURE_CHANNEL)
  const url = 'https://x.com/i/api/graphql/hash/HomeTimeline'

  await h.window.fetch(url)
  await vi.waitFor(() => expect(reports()).toEqual([first, second]))
  send(first, false)
  await h.window.fetch(url)
  await vi.waitFor(() => expect(reports()).toEqual([first, second, second]))
})

test('reports interrupted profile and unfollow requests without treating a lost response as a rejection', () => {
  const { MockXhr, messages } = createHarness(
    Response.json({}),
    'complete',
    'https://x.com/owner#xtk-unfollow-test',
  )
  const xhr = new MockXhr()

  xhr.status = 503
  xhr.open('POST', 'https://x.com/i/api/1.1/friendships/destroy.json')
  xhr.send()
  xhr.autoComplete = false

  for (const operation of ['UserByScreenName', 'UserByRestId', 'TweetDetail']) {
    xhr.open('GET', `https://x.com/i/api/graphql/id/${operation}`)
    xhr.send()
    xhr.dispatchEvent(
      new Event(operation === 'UserByRestId' ? 'timeout' : 'error'),
    )
    xhr.dispatchEvent(new Event('loadend'))
  }

  const interruption = expect.objectContaining({
    evidence: { kind: 'network' },
  })

  expect(
    messages.filter(
      item => isRecord(item) && item['type'] === 'unfollow-evidence',
    ),
  ).toEqual([interruption, interruption, interruption])
})

test('reports HTTP rate limits only to dedicated unfollow documents', () => {
  const { MockXhr, messages } = createHarness(Response.json({}))
  const xhr = new MockXhr()
  const url = 'https://x.com/i/api/1.1/friendships/destroy.json'
  const message = expect.objectContaining({
    type: 'unfollow-evidence',
    evidence: { kind: UNFOLLOW_RESULTS.limited },
  })

  xhr.status = 429
  xhr.open('POST', url)
  xhr.send()
  expect(messages).not.toContainEqual(message)
  location.hash = '#xtk-unfollow-test'
  xhr.open('POST', url)
  xhr.send()
  expect(messages).toContainEqual(message)
})

test.each([
  ['click', {}, 'spamSection'],
  ['keydown', { key: 'Enter' }, 'spamSection'],
  ['keydown', { key: ' ' }, 'spamSection'],
  ['keydown', { key: 'Tab' }, 'unknownSource'],
  ['keydown', { key: 'Enter', isTrusted: false }, 'unknownSource'],
  ['keydown', { key: ' ', ctrlKey: true }, 'unknownSource'],
  ['keydown', { key: 'Enter', repeat: true }, 'unknownSource'],
] as const)(
  'classifies a matching reply branch after %s %j',
  (type, event, source) => {
    const { MockXhr, messages, activations } = createHarness(Response.json({}))

    class Button {
      closest() {
        return {
          getAttribute: () => null,
          textContent: 'Show probable spam',
        }
      }
    }

    stubGlobals({ Element: Button })
    location.href = 'https://x.com/example/status/50'

    function deliver(entries: unknown[], cursor?: string) {
      const xhr = new MockXhr()
      const url = new URL('https://x.com/i/api/graphql/hash/TweetDetail')

      url.searchParams.set(
        'variables',
        JSON.stringify({ focalTweetId: '50', cursor }),
      )
      Object.assign(xhr, {
        response: {
          data: {
            threaded_conversation_with_injections_v2: {
              instructions: [{ entries }],
            },
          },
        },
      })
      xhr.open('GET', url.href)
      xhr.send()
    }

    deliver([
      {
        entry_id: 'cursor-more',
        content: { cursor_type: 'ShowMoreThreads', value: 'branch' },
      },
    ])
    activations.get(type)?.({ target: new Button(), isTrusted: true, ...event })
    const result = { rest_id: '60', reply_to_results: { rest_id: '50' } }

    deliver(
      [
        {
          entry_id: 'tweet-60',
          content: { itemContent: { tweet_results: { result } } },
        },
      ],
      'branch',
    )
    const checks = messages.filter(
      message => isRecord(message) && message['type'] === 'visibility-check',
    )

    expect(checks.at(-1)).toMatchObject({
      check: { relevance: { previews: [{ id: '60', source }] } },
    })
  },
)

test('publishes only normalized actions and rate limits on the marked circle route', async () => {
  const marker = `#xtk-circle-replies/${crypto.randomUUID()}`
  const tweet = {
    rest_id: '11',
    legacy: {
      user_id_str: '1',
      created_at: '2026-01-02',
      in_reply_to_user_id_str: '2',
      full_text: 'omitted',
    },
  }
  const result = {
    rest_id: '1',
    profile_user_replies_timeline: {
      timeline: {
        instructions: [{ entries: [{ tweet_results: { result: tweet } }] }],
      },
    },
  }
  const url = 'https://api.x.com/graphql/id/UserRepliesTimeline'
  const h = createHarness(
    Response.json({ data: { user: { result } } }),
    'complete',
    `https://x.com/owner/with_replies${marker}`,
  )

  Object.assign(h.window, {
    __INITIAL_STATE__: {
      session: { user_id: '1' },
      entities: { users: { entities: { 1: { screen_name: 'owner' } } } },
    },
  })
  await h.window.fetch(url)
  await vi.waitFor(() =>
    expect(h.messages).toContainEqual(
      expect.objectContaining({
        marker,
        page: expect.objectContaining({
          events: [expect.objectContaining({ kind: 'reply', peerId: '2' })],
        }),
      }),
    ),
  )
  expect(JSON.stringify(h.messages)).not.toContain('omitted')
  const xhr = new h.MockXhr()

  xhr.status = 429
  xhr.open('GET', url)
  xhr.send()
  expect(h.messages).toContainEqual({ marker, error: 'rateLimit' })
})

test.each(['replies', 'mentions'])(
  'shares the streamed viewer and first %s page with subsequent requests',
  source => {
    const callbacks: MutationCallback[] = []

    class Script {
      src = ''
      textContent = ''
    }

    vi.stubGlobal('HTMLScriptElement', Script)
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(callback: MutationCallback) {
          callbacks.push(callback)
        }
        observe() {}
        disconnect() {}
      },
    )
    const marker = `#xtk-circle-${source}/${crypto.randomUUID()}`
    const path =
      source === 'mentions' ? 'notifications/mentions' : 'owner/with_replies'
    const { messages, MockXhr } = createHarness(
      Response.json({}),
      'loading',
      `https://x.com/${path}${marker}`,
    )
    const script = new Script()
    const viewer = { rest_id: '11', core: { screen_name: 'owner' } }
    const result = {
      rest_id: '11',
      profile_user_replies_timeline: { timeline: { instructions: [] } },
    }

    function notification(cursorType: string) {
      const content = {
        __typename: 'TimelineTimelineCursor',
        cursor_type: cursorType,
        value: 'private-cursor',
      }
      const instructions = [
        { __typename: 'TimelineAddEntries', entries: [{ content }] },
      ]
      const result = { notification_timeline: { timeline: { instructions } } }

      return {
        viewer_v2: { user_results: { result } },
      }
    }

    script.textContent = JSON.stringify(
      [
        {
          user_result_by_screen_name: {
            result: { rest_id: '12', core: { screen_name: 'other' } },
          },
        },
        { viewer: { user_results: { result: viewer } } },
        source === 'mentions'
          ? notification('Bottom')
          : { user_result_by_screen_name: { result } },
      ].map(data => ({
        kind: 1,
        result: { kind: 0, value: { data } },
      })),
    )

    for (const callback of callbacks) {
      Reflect.apply(callback, undefined, [
        [{ type: 'childList', target: document, addedNodes: [script] }],
      ])
    }

    expect(messages.filter(m => isRecord(m) && m['marker'] === marker)).toEqual(
      [
        {
          marker,
          viewer: { viewerId: '11', handle: 'owner' },
          page: expect.objectContaining({
            posts: [],
            terminal: false,
            advanced: source === 'mentions',
          }),
        },
      ],
    )

    const xhr = new MockXhr()

    xhr.responseType = 'text'
    xhr.responseText = JSON.stringify({ data: notification('Top') })
    xhr.open('GET', 'https://api.x.com/graphql/id/NotificationsTimeline')
    xhr.send()
    const pages = messages.filter(m => isRecord(m) && m['marker'] === marker)

    expect(pages.slice(1)).toMatchObject(
      source === 'mentions'
        ? [
            {
              marker,
              page: { advanced: false, terminal: true, posts: [] },
            },
          ]
        : [],
    )
    expect(JSON.stringify(pages)).not.toContain('private-cursor')
  },
)
