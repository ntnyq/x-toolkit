import * as v from 'valibot'
import { browser } from '#imports'
import { isAllowedSender } from '~/utils/extension/sender'
import { AI_ACTIONS, AI_PORT_NAME } from './constants/messages'
import { SYSTEM_PROMPT } from './constants/prompts'
import {
  createUsage,
  getEndpoint,
  getModels,
  getPermissions,
  parseCandidates,
  RequestSchema,
} from './utils/model'
import type { AiUsage, Provider, Settings } from './types'
import type { RequestData } from './utils/model'

/**
 * Serialize counter writes across simultaneous editors.
 */
let usageQueue = Promise.resolve()

/**
 * Queue clearing and language edits behind pending usage writes. Only a single
 * new language comes from the editor so cleared history cannot be replayed.
 * @param language - Recently chosen language, omitted for an explicit reset.
 */
export function updateAiHistory(language?: string) {
  const operation = usageQueue.then(async () => {
    const area = browser.storage.local

    if (!language) {
      await area.remove(['aiUsage', 'aiRecent'])

      return
    }

    const { aiRecent } = await area.get('aiRecent')
    const previous = Array.isArray(aiRecent) ? aiRecent : []

    await area.set({
      aiRecent: [...new Set([language, ...previous])].slice(0, 5),
    })
  })

  usageQueue = operation.catch(() => {})

  return operation
}

/**
 * Cap decoded HTTP bodies, including error details and model catalogs, at 4 MiB.
 */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

/**
 * Limit each SSE line to one million UTF-16 code units, regardless of chunking.
 */
const MAX_EVENT_LINE_LENGTH = 1_000_000

/**
 * Publish at most twenty intermediate previews per second.
 */
const PROGRESS_INTERVAL_MS = 50

/**
 * Stop reading as soon as the declared or received response exceeds the budget.
 * @param response - Provider response consumed once.
 * @yields UTF-8 text decoded across chunk boundaries.
 */
async function* readResponseChunks(response: Response) {
  if (!response.body) {
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0

  try {
    if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
      throw new Error('responseTooLarge')
    }

    while (true) {
      const { done, value } = await reader.read()

      if (done) {
        yield decoder.decode()

        return
      }

      bytes += value.byteLength

      if (bytes > MAX_RESPONSE_BYTES) {
        throw new Error('responseTooLarge')
      }

      yield decoder.decode(value, { stream: true })
    }
  } finally {
    // A provider may keep the transport open after its terminal event.
    reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

/**
 * Decode provider event lines without rescanning a long partial line on each read.
 * @param response - SSE response subject to the shared byte limit.
 * @yields Nonempty lines, including a final line without a newline.
 */
async function* readEventLines(response: Response) {
  let buffer = ''

  for await (const chunk of readResponseChunks(response)) {
    let start = 0

    // CR and LF each delimit a line. Ignore the empty half of CRLF pairs.
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== '\n' && chunk[i] !== '\r') {
        continue
      }

      if (buffer.length + i - start > MAX_EVENT_LINE_LENGTH) {
        throw new Error('limit')
      }

      if (buffer || i > start) {
        yield buffer + chunk.slice(start, i)
        buffer = ''
      }

      start = i + 1
    }

    buffer += chunk.slice(start)

    if (buffer.length > MAX_EVENT_LINE_LENGTH) {
      throw new Error('limit')
    }
  }

  if (buffer) {
    yield buffer
  }
}

/**
 * Read a non-streaming response under the same byte limit as SSE.
 * @param response - Provider response consumed once.
 * @returns Complete JSON or error text.
 */
async function readResponseText(response: Response) {
  let text = ''

  for await (const chunk of readResponseChunks(response)) {
    text += chunk
  }

  return text
}

/**
 * Record only counts, including reported token usage where available.
 * @param provider - Local configuration identifier.
 * @param model - Actual model used, including failover.
 * @param tokens - Reported token count for this completed generation.
 */
function recordUsage(provider: string, model: string, tokens: number) {
  usageQueue = usageQueue
    .then(async () => {
      const { aiUsage, aiSettings } = await browser.storage.local.get([
        'aiUsage',
        'aiSettings',
      ])

      if ((aiSettings as Settings)?.trackUsage === false) {
        return
      }

      const usage = {
        ...createUsage(),
        ...(aiUsage as AiUsage),
      }
      const row = usage.models.find(
        m => m.provider === provider && m.model === model,
      ) ?? { provider, model, calls: 0, tokens: 0 }

      row.calls++
      row.tokens += tokens
      usage.calls++
      usage.tokens += tokens
      usage.models = [row, ...usage.models.filter(m => m !== row)].slice(0, 100)
      await browser.storage.local.set({ aiUsage: usage })
    })
    .catch(() => {})

  return usageQueue
}

/**
 * Decode the text and token fields of native and compatible response envelopes.
 */
const ResponseSchema = v.object({
  type: v.optional(v.unknown()),
  choices: v.optional(
    v.array(
      v.object({
        message: v.optional(v.object({ content: v.nullish(v.string()) })),
        delta: v.optional(v.object({ content: v.nullish(v.string()) })),
        finish_reason: v.nullish(v.string()),
      }),
    ),
  ),
  candidates: v.optional(
    v.array(
      v.object({
        content: v.optional(
          v.object({
            parts: v.array(
              v.object({
                text: v.optional(v.string()),
                thought: v.optional(v.boolean()),
              }),
            ),
          }),
        ),
        finishReason: v.optional(v.string()),
      }),
    ),
  ),
  content: v.optional(v.array(v.object({ text: v.optional(v.string()) }))),
  delta: v.optional(
    v.object({
      text: v.optional(v.string()),
      stop_reason: v.nullish(v.string()),
    }),
  ),
  stop_reason: v.nullish(v.string()),
  error: v.optional(v.unknown()),
  usageMetadata: v.optional(
    v.object({ totalTokenCount: v.optional(v.number()) }),
  ),
  usage: v.optional(
    v.object({
      total_tokens: v.optional(v.number()),
      input_tokens: v.optional(v.number()),
      output_tokens: v.optional(v.number()),
    }),
  ),
  message: v.optional(
    v.object({
      usage: v.optional(v.object({ input_tokens: v.optional(v.number()) })),
    }),
  ),
})

/**
 * Buffer split UTF-8 and SSE lines. Never forward provider metadata to X.
 * @param response - Successful HTTP response.
 * @param progress - Text updates for the originating port only.
 * @param report - Usage callback for completed responses.
 * @returns Distinct public reply candidates after the final preview.
 * @throws When the response exceeds the byte, line or output limit.
 */
export async function readOutput(
  response: Response,
  progress: (value: string) => void,
  report?: (tokens: number) => Promise<void>,
) {
  let text = ''
  let tokens = 0
  let input = 0
  let lastProgress = -Infinity
  let publishedLength = 0

  function consume(raw: string) {
    const item = v.parse(ResponseSchema, JSON.parse(raw))
    const choice = item.choices?.[0]
    const candidate = item.candidates?.[0]

    if (item.error) {
      throw new Error('network')
    }

    if (
      ['length', 'MAX_TOKENS', 'max_tokens'].includes(
        choice?.finish_reason
          ?? candidate?.finishReason
          ?? item.stop_reason
          ?? item.delta?.stop_reason
          ?? '',
      )
    ) {
      throw new Error('limit')
    }

    input =
      item.message?.usage?.input_tokens ?? item.usage?.input_tokens ?? input
    tokens =
      item.usageMetadata?.totalTokenCount
      ?? item.usage?.total_tokens
      ?? (item.usage?.output_tokens === undefined
        ? tokens
        : input + item.usage.output_tokens)
    text +=
      choice?.message?.content
      ?? choice?.delta?.content
      ?? item.delta?.text
      ?? item.content?.map(p => p.text).join('')
      ?? candidate?.content?.parts
        .filter(p => !p.thought)
        .map(p => p.text)
        .join('')
      ?? ''

    if (text.length > 100000) {
      throw new Error('limit')
    }

    // Avoid copying the entire growing reply into a port message for each token.
    if (
      text.length > publishedLength
      && Date.now() - lastProgress >= PROGRESS_INTERVAL_MS
    ) {
      progress(text)
      lastProgress = Date.now()
      publishedLength = text.length
    }

    return item.type === 'message_stop' || candidate?.finishReason === 'STOP'
  }

  if (
    response.headers
      .get('content-type')
      ?.toLowerCase()
      .includes('text/event-stream')
  ) {
    for await (const line of readEventLines(response)) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : ''

      if (data && (data === '[DONE]' || consume(data))) {
        break
      }
    }
  } else {
    consume(await readResponseText(response))
  }

  if (publishedLength !== text.length) {
    progress(text)
  }

  await report?.(tokens)
  const results = parseCandidates(text)

  if (!results.length) {
    throw new Error('empty')
  }

  return results
}

/**
 * All request destinations and sensitive options are read from extension storage.
 * @param provider - Saved connection selected by ID.
 * @param data - Validated action and model.
 * @param signal - Port cancellation.
 * @param progress - Streaming text callback.
 */
async function request(
  provider: Provider,
  data: RequestData,
  signal: AbortSignal,
  progress: (value: string) => void,
) {
  if (!(await browser.permissions.contains(getPermissions(provider)))) {
    throw new Error('permission')
  }

  const key = `aiSecret:${provider.id}`
  const area =
    provider.storage === 'local'
      ? browser.storage.local
      : browser.storage.session
  const stored = (await area.get(key))[key] as
    | { url: string; key: string; headers: string; params: string }
    | undefined

  const secret =
    stored
    ?? (provider.storage === 'none'
      ? { key: '', headers: '', params: '', url: provider.url }
      : undefined)

  if (
    secret?.url !== provider.url
    || (!secret.key && provider.storage !== 'none')
  ) {
    throw new Error('key')
  }

  const isGemini = provider.protocol === 'Gemini'
  const isClaude = provider.protocol === 'Anthropic'
  const shouldListModels =
    data.action === AI_ACTIONS.models || data.action === AI_ACTIONS.probe
  const { stream } = provider
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent'
  const path = shouldListModels
    ? 'models'
    : provider.path
      || (isGemini
        ? `models/${encodeURIComponent(data.model)}:${action}`
        : isClaude
          ? 'messages'
          : 'chat/completions')
  const base = getEndpoint(provider.url)
  const url = new URL(
    `${base.href.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`,
  )

  if (url.origin !== base.origin || url.username || url.password) {
    throw new Error('address')
  }

  const headers = new Headers(JSON.parse(secret.headers || '{}'))

  headers.set('Content-Type', 'application/json')

  if (isClaude) {
    headers.set('anthropic-version', '2023-06-01')
  }

  if (secret.key) {
    if (isClaude) {
      headers.set('x-api-key', secret.key)
    } else if (isGemini) {
      headers.set('x-goog-api-key', secret.key)
    } else if (provider.protocol === 'Azure OpenAI') {
      headers.set('api-key', secret.key)
    } else {
      headers.set('Authorization', `Bearer ${secret.key}`)
    }
  }

  const temperature =
    provider.temperature === '' ? undefined : Number(provider.temperature)
  const tokens = Number(provider.tokens) || undefined
  const extra = JSON.parse(secret.params || '{}')
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const localQwen =
    isLoopback
    && provider.protocol === 'OpenAI'
    && /^qwen3(?:[:.-]|$)/i.test(data.model)
  // Include final usage metadata for endpoints known to support this stream option.
  const streamOptions =
    stream
    && (localQwen
      || ['api.openai.com', 'api.deepseek.com'].includes(url.hostname))
      ? { include_usage: true }
      : undefined
  const body = isGemini
    ? {
        ...extra,
        generationConfig: {
          temperature,
          maxOutputTokens: tokens,
          ...extra.generationConfig,
        },
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: data.prompt }] }],
      }
    : {
        temperature,
        max_tokens: tokens ?? (isClaude ? 512 : undefined),
        stream_options: streamOptions,
        // Keep Qwen's reasoning from consuming the entire short reply budget.
        // Explicit provider parameters below can opt back into reasoning.
        reasoning_effort: localQwen ? 'none' : undefined,
        ...extra,
        model: data.model,
        stream,
        system: isClaude ? SYSTEM_PROMPT : undefined,
        messages: [
          ...(isClaude ? [] : [{ role: 'system', content: SYSTEM_PROMPT }]),
          { role: 'user', content: data.prompt },
        ],
      }
  const controller = new AbortController()
  const cancel = () => controller.abort()

  signal.throwIfAborted()
  signal.addEventListener('abort', cancel)
  const timer = setTimeout(cancel, provider.timeout * 1000)

  try {
    const response = await fetch(url, {
      headers,
      method: shouldListModels ? 'GET' : 'POST',
      body: shouldListModels ? undefined : JSON.stringify(body),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: controller.signal,
    })

    // Some compatible servers implement chat completions but no model catalog.
    if (data.action === AI_ACTIONS.probe && response.ok) {
      return []
    }

    // Some compatible endpoints support generation but omit model discovery.
    if (shouldListModels && [404, 405, 501].includes(response.status)) {
      throw new Error('catalogUnavailable')
    }

    if (!response.ok) {
      const errors: Record<number, string> = {
        401: 'key',
        403: isLoopback ? 'localDenied' : 'key',
        402: 'balance',
        404: 'model',
        429: 'rate',
        400: 'params',
      }

      // Translate known provider codes without disclosing response contents.
      const body = await readResponseText(response)
      let reason

      try {
        reason = JSON.parse(body)
      } catch {
        // Non-JSON providers still report errors through their HTTP status.
      }

      const code = reason?.error?.code ?? reason?.error?.type

      if (
        [
          'insufficient_quota',
          'insufficient_balance',
          'billing_hard_limit_reached',
        ].includes(code)
      ) {
        throw new Error('balance')
      }

      if (['model_not_found', 'invalid_model'].includes(code)) {
        throw new Error('model')
      }

      throw new Error(errors[response.status] ?? 'network')
    }

    if (shouldListModels) {
      const result = JSON.parse(await readResponseText(response))
      const models = v.parse(
        v.array(
          v.object({
            id: v.optional(v.string()),
            name: v.optional(v.string()),
          }),
        ),
        result.data ?? result.models,
      )

      return models
        .map(m => m.id ?? m.name?.replace(/^models\//, ''))
        .filter(Boolean)
    }

    const results = await readOutput(response, progress, tokens =>
      recordUsage(provider.id, data.model, tokens),
    )

    return results.slice(0, data.count)
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('timeout', { cause: error })
    }

    if (error instanceof SyntaxError || error instanceof v.ValiError) {
      throw new Error('empty', { cause: error })
    }

    if (
      error instanceof TypeError
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    ) {
      throw new Error('localOffline', { cause: error })
    }

    throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    controller.abort()
  }
}

/**
 * Use one short-lived connection per operation so closing a composer aborts fetch.
 */
export function registerAiService() {
  browser.runtime.onConnect?.addListener(port => {
    if (port.name !== AI_PORT_NAME) {
      return
    }

    const sender = port.sender
    const options = browser.runtime.getURL('/options.html')
    const trusted =
      sender?.id === browser.runtime.id
      && [options, `${options}?privacy=1`].includes(
        sender.url?.split('#')[0] || '',
      )

    if (
      !sender
      || (!trusted && !isAllowedSender(sender, browser.runtime.id, options))
    ) {
      return port.disconnect()
    }

    const controller = new AbortController()
    const { signal } = controller

    port.onDisconnect.addListener(() => controller.abort())
    const send = (value: unknown) => {
      if (!signal.aborted) {
        port.postMessage(value)
      }
    }

    let hasStarted = false

    port.onMessage.addListener(async raw => {
      if (hasStarted) {
        return
      }

      hasStarted = true

      try {
        const data = v.parse(RequestSchema, raw)

        if (
          data.action === AI_ACTIONS.settings
          || data.action === AI_ACTIONS.privacy
        ) {
          await browser.tabs.create({
            url:
              options
              + (data.action === AI_ACTIONS.privacy ? '?privacy=1#ai' : '#ai'),
          })
          send({ result: [] })

          return
        }

        const settings: Settings = (
          await browser.storage.local.get('aiSettings')
        )['aiSettings'] as Settings
        const provider = settings.providers.find(p => p.id === data.provider)

        if (
          !provider
          || (!trusted
            && (!settings.enabled
              || data.action !== AI_ACTIONS.generate
              || !getModels(settings.providers).some(
                m => m.provider.id === data.provider && m.id === data.model,
              )))
        ) {
          throw new Error('model')
        }

        if (data.destination !== provider.url) {
          throw new Error('address')
        }

        if (!trusted && settings.confirmEach && !data.confirmed) {
          throw new Error('permission')
        }

        if (!trusted && !settings.confirmEach) {
          const consentKey = `aiConsent:${provider.id}`

          if (
            (await browser.storage.local.get(consentKey))[consentKey]
            !== provider.url
          ) {
            throw new Error('permission')
          }
        }

        const models = [data.model]

        if (data.action === AI_ACTIONS.generate && provider.retry) {
          models.push(data.model)
        }

        if (
          data.action === AI_ACTIONS.generate
          && provider.backup
          && provider.backup !== data.model
          && provider.models.some(m => !m.hidden && m.id === provider.backup)
        ) {
          models.push(provider.backup)
        }

        for (const [index, model] of models.entries()) {
          try {
            const result = await request(
              provider,
              { ...data, model },
              signal,
              partial => send({ partial }),
            )

            send({ result, model })

            return
          } catch (error) {
            if (
              signal.aborted
              || index === models.length - 1
              || (error instanceof Error
                && [
                  'key',
                  'permission',
                  'address',
                  'balance',
                  'localDenied',
                  'responseTooLarge',
                ].includes(error.message))
            ) {
              throw error
            }
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : ''

        send({
          error: [
            'key',
            'permission',
            'balance',
            'catalogUnavailable',
            'model',
            'params',
            'network',
            'address',
            'rate',
            'timeout',
            'localOffline',
            'localDenied',
            'empty',
            'limit',
            'responseTooLarge',
          ].includes(message)
            ? message
            : 'network',
        })
      }
    })
  })
}
