import { convertToBytes, isUndefined, retry, STORAGE_UNITS } from '@ntnyq/utils'
import { ReplayFormatError, ReplayLimitError } from '~/utils/replay/errors'
import { decodeReplayPlaylist } from '~/utils/replay/playlist'
import { startIdleTimeout } from './idleTimeout'
import { ReplayFetchError } from './replayErrors'

/**
 * Maximum response body size in bytes for an HLS playlist.
 */
const MAX_PLAYLIST_BYTES = STORAGE_UNITS.MB

/**
 * Maximum response body size in bytes for one initialization or media segment.
 */
const MAX_SEGMENT_BYTES = convertToBytes(16, 'MB')

/**
 * Maximum idle time in milliseconds per request attempt.
 * The timer resets on a 200 response with a body and after each body chunk.
 */
const REQUEST_IDLE_TIMEOUT_MS = 20_000

/**
 * HTTP response statuses eligible for a retry within the request attempt limit.
 */
const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504])

async function fetchOnce(url: string, maxBytes: number, signal: AbortSignal) {
  const idleTimeout = startIdleTimeout(signal, REQUEST_IDLE_TIMEOUT_MS)

  try {
    const response = await fetch(url, {
      signal: idleTimeout.signal,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    })

    if (response.status !== 200 || !response.body) {
      throw new ReplayFetchError(response.status)
    }

    idleTimeout.reset()

    if (Number(response.headers.get('content-length')) > maxBytes) {
      throw new ReplayLimitError()
    }

    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let receivedBytes = 0

    while (true) {
      const { value, done } = await reader.read()

      if (done) {
        break
      }

      idleTimeout.reset()
      receivedBytes += value.byteLength

      if (receivedBytes > maxBytes) {
        throw new ReplayLimitError()
      }

      chunks.push(value)
    }

    const bytes = new Uint8Array(receivedBytes)
    let offset = 0

    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }

    return bytes
  } catch (error) {
    if (
      error instanceof ReplayLimitError
      || error instanceof ReplayFetchError
    ) {
      throw error
    }

    throw new ReplayFetchError(undefined, { cause: error })
  } finally {
    idleTimeout.dispose()
  }
}

/**
 * Streams a validated replay URL within a byte limit, retrying transient failures.
 *
 * @param url - Playlist or media URL already validated by capture or playlist parsing.
 * @param maxBytes - Maximum number of response bytes to accept.
 * @param signal - Signal used to cancel the request and any retries.
 * @returns The complete response body.
 * @throws {ReplayFetchError} When the request fails or returns an unusable response.
 * @throws {ReplayLimitError} When the declared or received body exceeds the limit.
 */
async function fetchBytes(url: string, maxBytes: number, signal: AbortSignal) {
  return retry(() => fetchOnce(url, maxBytes, signal), {
    signal,
    maxAttempts: 3,
    shouldRetry(error) {
      return (
        error instanceof ReplayFetchError
        && (isUndefined(error.status)
          || RETRYABLE_HTTP_STATUSES.has(error.status))
      )
    },
  })
}

/**
 * Fetches and validates an initialization segment or media segment.
 *
 * @param url - Media URL resolved and validated by the playlist parser.
 * @param options - Request cancellation, validation, and retry settings.
 * @param options.signal - Signal used to cancel the request and any retries.
 * @param options.validate - Validator for the expected media format.
 * @param options.retryMalformed - Whether a format error triggers one additional fetch.
 * @returns The validated media bytes.
 * @throws {ReplayFormatError} When validation fails after any allowed retry.
 */
export async function fetchReplayResource(
  url: string,
  {
    signal,
    validate,
    retryMalformed = true,
  }: {
    signal: AbortSignal
    validate: (bytes: Uint8Array) => void
    retryMalformed?: boolean
  },
) {
  return retry(
    async () => {
      const bytes = await fetchBytes(url, MAX_SEGMENT_BYTES, signal)

      validate(bytes)

      return bytes
    },
    {
      signal,
      maxAttempts: retryMalformed ? 2 : 1,
      shouldRetry: error => error instanceof ReplayFormatError,
    },
  )
}

/**
 * Fetches an HLS playlist within the playlist byte limit and decodes its UTF-8 text.
 *
 * @param url - Playlist URL validated by capture or master playlist parsing.
 * @param signal - Signal used to cancel the request and any retries.
 * @returns The decoded playlist text.
 * @throws {ReplayFormatError} When the playlist text is invalid UTF-8.
 */
export async function fetchReplayPlaylist(url: string, signal: AbortSignal) {
  return decodeReplayPlaylist(await fetchBytes(url, MAX_PLAYLIST_BYTES, signal))
}
