import { expect, test, vi } from 'vitest'
import { browser } from '#imports'
import { AI_ACTIONS } from '~/features/ai/constants/messages'
import {
  readOutput,
  registerAiService,
  updateAiHistory,
} from '~/features/ai/service'
import { createProvider, createSettings } from '~/features/ai/utils/model'

const { connect, store, permission } = vi.hoisted(() => ({
  connect: vi.fn(),
  store: new Map<string, unknown>(),
  permission: vi.fn(async () => true),
}))

vi.mock('#imports', () => ({
  browser: {
    runtime: {
      id: 'ext',
      getURL: (path: string) => `chrome-extension://ext${path}`,
      onConnect: { addListener: connect },
    },
    permissions: { contains: permission },
    storage: {
      local: {
        async get(keys: string | string[]) {
          return Object.fromEntries([keys].flat().map(k => [k, store.get(k)]))
        },
        async remove(keys: string[]) {
          for (const key of keys) {
            store.delete(key)
          }
        },
        async set(values: Record<string, unknown>) {
          for (const [key, value] of Object.entries(values)) {
            store.set(key, value)
          }
        },
      },
      session: {
        async get(key: string) {
          return {
            [key]: store.get(key),
          }
        },
      },
    },
  },
}))

function setup(index = 0, url = 'https://x.com/home') {
  store.clear()
  const provider = createProvider(index)

  provider.models = ['a', 'b'].map(id => ({
    id,
    name: id,
    hidden: false,
    favorite: false,
  }))
  const settings = { ...createSettings(), enabled: true, providers: [provider] }

  store.set('aiSettings', settings)
  store.set(`aiConsent:${provider.id}`, provider.url)
  store.set(`aiSecret:${provider.id}`, {
    url: provider.url,
    key: 'example',
    params: '{}',
    headers: '{}',
  })
  const fetch = vi.fn(async (_url: URL, _init: RequestInit) =>
    Response.json({
      choices: [{ message: { content: 'hello' } }],
      usage: { total_tokens: 17 },
    }),
  )

  vi.stubGlobal('fetch', fetch)
  registerAiService()
  const disconnect = vi.fn()
  const send = vi.fn()
  const listen = vi.fn()

  connect.mock.lastCall![0]({
    sender: { id: 'ext', url, tab: {} },
    name: 'ai-reply',
    disconnect: vi.fn(),
    onMessage: { addListener: listen },
    onDisconnect: { addListener: disconnect },
    postMessage: send,
  })

  return {
    provider,
    settings,
    fetch,
    send,
    abort: () => disconnect.mock.lastCall![0](),
    run(confirmed = false, action: string = AI_ACTIONS.generate, model = 'a') {
      return listen.mock.lastCall![0]({
        action,
        provider: provider.id,
        model,
        prompt: 'example input',
        destination: provider.url,
        count: 1,
        confirmed,
      })
    },
  }
}

test('model failover stays on the confirmed provider and reports actual model and usage', async () => {
  const { provider, fetch, send, run } = setup()

  provider.backup = 'b'
  fetch.mockResolvedValueOnce(new Response('', { status: 404 }))
  await run()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(JSON.parse(String(fetch.mock.calls[1]![1].body)).model).toBe('b')
  expect(send).toHaveBeenLastCalledWith({
    model: 'b',
    result: [{ text: 'hello' }],
  })
  expect(store.get('aiUsage')).toEqual({
    calls: 1,
    tokens: 17,
    models: [{ provider: provider.id, model: 'b', tokens: 17, calls: 1 }],
  })
  expect(JSON.stringify(store.get('aiUsage'))).not.toContain('example')
})

test('per-request confirmation supersedes prior consent, and opt-out leaves no counters', async () => {
  const denied = setup()

  denied.settings.confirmEach = true
  await denied.run()
  expect(denied.fetch).not.toHaveBeenCalled()
  const accepted = setup()

  accepted.settings.confirmEach = true
  accepted.settings.trackUsage = false
  await accepted.run(true)
  expect(accepted.fetch).toHaveBeenCalledOnce()
  expect(store.has('aiUsage')).toBe(false)
})

test('abort cancels the active fetch and suppresses both retry and result', async () => {
  const { provider, fetch, run, abort, send } = setup()

  provider.retry = true
  provider.backup = 'b'
  fetch.mockImplementationOnce(
    (_url, init) =>
      new Promise((_resolve, reject) =>
        init.signal?.addEventListener('abort', () =>
          reject(new Error('closed')),
        ),
      ),
  )
  const pending = run()

  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  abort()
  await pending
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch.mock.calls[0]![1].signal?.aborted).toBe(true)
  expect(send).not.toHaveBeenCalled()
})

test('insufficient balance does not trigger paid retries or expose provider errors', async () => {
  const { provider, fetch, run, send } = setup()

  provider.retry = true
  fetch.mockResolvedValueOnce(
    Response.json(
      { error: { code: 'insufficient_quota', message: 'private' } },
      { status: 429 },
    ),
  )
  await run()
  expect(send).toHaveBeenCalledWith({ error: 'balance' })
  expect(fetch).toHaveBeenCalledOnce()
})

test.for([
  [6, '/v1/messages', 'x-api-key'],
  [7, '/v1beta/models/a:generateContent', 'x-goog-api-key'],
  [8, '/openai/v1/chat/completions', 'api-key'],
] as const)(
  'native preset %i sends its own endpoint and auth header',
  async ([index, path, header]) => {
    const { fetch, provider, run } = setup(index)

    provider.stream = false
    provider.temperature = ''
    await run()
    const [url, init] = fetch.mock.calls[0]!

    expect(url.pathname).toBe(path)
    expect(new Headers(init.headers).get(header)).toBe('example')
    expect(init.credentials).toBe('omit')
    expect(String(init.body)).not.toContain('"temperature"')
    expect(String(init.body)).toContain('example input')
  },
)

test.each([AI_ACTIONS.probe, AI_ACTIONS.models])(
  'missing catalog on %s requests suggests manual model entry without retrying generation',
  async action => {
    const { fetch, send, run } = setup(
      0,
      'chrome-extension://ext/options.html#ai',
    )

    fetch.mockResolvedValueOnce(new Response(null, { status: 405 }))
    await run(false, action)
    expect(send).toHaveBeenCalledWith({ error: 'catalogUnavailable' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]?.[1].body).toBeUndefined()
  },
)

test('Ollama access denial is distinguished from missing credentials and never retried', async () => {
  const { provider, fetch, run, send } = setup(4)

  provider.retry = true
  provider.backup = 'b'
  fetch.mockResolvedValueOnce(new Response('', { status: 403 }))
  await run()
  expect(send).toHaveBeenLastCalledWith({ error: 'localDenied' })
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('local Qwen keeps the short generation budget for answers and requests token totals', async () => {
  const { provider, fetch, run } = setup(4)

  provider.models[0]!.id = 'qwen3:8b'
  await run(false, AI_ACTIONS.generate, 'qwen3:8b')
  expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toMatchObject({
    model: 'qwen3:8b',
    reasoning_effort: 'none',
    stream_options: { include_usage: true },
  })
  const remote = setup()

  remote.provider.models[0]!.id = 'qwen3:8b'
  await remote.run(false, AI_ACTIONS.generate, 'qwen3:8b')
  expect(
    JSON.parse(String(remote.fetch.mock.calls[0]![1].body)),
  ).not.toHaveProperty('reasoning_effort')
})

test('clearing usage waits for a pending counter write and drops stale languages', async () => {
  const { run } = setup()

  await updateAiHistory('fr')
  let reset: Promise<void> | undefined
  const original = browser.storage.local.set

  vi.spyOn(browser.storage.local, 'set').mockImplementationOnce(
    async values => {
      reset = updateAiHistory()
      await original(values)
    },
  )
  await run()
  expect(reset).toBeDefined()
  await reset
  await updateAiHistory('ja')
  expect(store.has('aiUsage')).toBe(false)
  expect(store.get('aiRecent')).toEqual(['ja'])
})

test('non-streaming JSON stops at the byte budget and cancels the reader', async () => {
  const cancel = vi.fn()
  const response = new Response(
    new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024))
      },
      cancel,
    }),
  )

  await expect(readOutput(response, vi.fn())).rejects.toThrow(
    'responseTooLarge',
  )
  expect(cancel).toHaveBeenCalledOnce()
})

test.each([200, 403])(
  'model catalog status %i rejects excessive response lengths',
  async status => {
    const { run, fetch, send } = setup(0, 'chrome-extension://ext/options.html')

    fetch.mockResolvedValueOnce(
      new Response('{}', { status, headers: { 'content-length': '5000000' } }),
    )
    await run(false, AI_ACTIONS.models)
    expect(send).toHaveBeenLastCalledWith({ error: 'responseTooLarge' })
  },
)

test.each([
  '[DONE]',
  '{"type":"message_stop"}',
  '{"candidates":[{"finishReason":"STOP"}]}',
])(
  'terminal event %s releases an open provider stream and flushes the last preview',
  async terminal => {
    const cancel = vi.fn()
    const progress = vi.fn()
    const report = vi.fn()
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              [
                'data: {"choices":[{"delta":{"content":"one"}}]}',
                'data: {"choices":[{"delta":{"content":" two"}}]}',
                'data: {"usage":{"total_tokens":42}}',
                `data: ${terminal}`,
                'data: invalid',
                '',
              ].join('\n'),
            ),
          )
        },
        cancel,
      }),
      { headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
    )

    await expect(readOutput(response, progress, report)).resolves.toEqual([
      { text: 'one two' },
    ])
    expect(cancel).toHaveBeenCalledOnce()
    expect(progress).toHaveBeenLastCalledWith('one two')
    expect(report).toHaveBeenCalledWith(42)
  },
)

test('SSE counts multibyte metadata across events against the response budget', async () => {
  const cancel = vi.fn()
  const chunk = new TextEncoder().encode(
    `data: ${JSON.stringify({ metadata: '字'.repeat(100000) })}\n\n`,
  )
  const response = new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < 14; i++) {
          controller.enqueue(chunk)
        }

        controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'))
      },
      cancel,
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )

  await expect(readOutput(response, vi.fn())).rejects.toThrow(
    'responseTooLarge',
  )
  expect(cancel).toHaveBeenCalledOnce()
})

test('SSE applies length limits even when an oversized line ends in the same chunk', async () => {
  const response = new Response(`data: ${' '.repeat(1000000)}[DONE]\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  })

  await expect(readOutput(response, vi.fn())).rejects.toThrow('limit')
})

test('SSE rejects excessive declared size before retrying or switching models', async () => {
  const { provider, fetch, send, run } = setup()

  provider.retry = true
  provider.backup = 'b'
  fetch.mockResolvedValueOnce(
    new Response('data: [DONE]\n', {
      headers: {
        'Content-Type': 'text/event-stream',
        'Content-Length': '4194305',
      },
    }),
  )
  await run()
  expect(fetch).toHaveBeenCalledOnce()
  expect(send).toHaveBeenLastCalledWith({ error: 'responseTooLarge' })
})
