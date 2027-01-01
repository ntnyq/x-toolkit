/* eslint-disable unicorn/no-this-outside-of-class -- Preserve native fetch/XHR receivers. */
import { safeParse } from '@ntnyq/utils'
import { extractProfileHandleFromUrl } from '~/features/archive/utils/sources/pageCapture'
import { isCaptureUrl, shouldParseJson } from './capturePolicy'
import type { readRequestFlags } from '~/features/ad-stats/utils/diagnostics'
import type { observeContinuation } from '~/features/relationships/utils/continuation'

/**
 * Bookkeeping associated with a successfully opened page XMLHttpRequest.
 */
interface XhrRequestState {
  /**
   * URL associated with one successful open call.
   */
  url: string
  /**
   * Releases the response observers installed by send.
   */
  cleanup?: () => void
}
/**
 * Snapshot request metadata at send time while retaining live account checks on delivery.
 */
interface CaptureTransportOptions {
  /**
   * Dedicated timeline operation allowed by the capture policy.
   */
  circle: Parameters<typeof isCaptureUrl>[1]
  /**
   * One-time continuation for a verified following scan.
   */
  resumeFollowing: ReturnType<typeof observeContinuation>
  /**
   * Enable network failure reporting in a dedicated unfollow tab.
   */
  observeUnfollowRequests: boolean
  /**
   * Allocate an order shared with reply expansion events.
   */
  nextSequence: () => number
  /**
   * Return the account known before the response arrives.
   */
  getViewerId: () => string | undefined
  /**
   * Collect only supported diagnostic flags.
   */
  requestFlags: (
    url: string,
    body: unknown,
  ) => ReturnType<typeof readRequestFlags> | undefined
  /**
   * Forward transport interruptions to the active relationship scan.
   */
  reportFollowingInterruption: (
    url: string,
    sequence: number,
    status?: number,
  ) => void
  /**
   * Report HTTP errors to the relevant collection tab.
   */
  reportHttpError: (url: string, status: number) => void
  /**
   * Dispatch an eligible response with its original request context.
   */
  publishCapturedMedia: (
    url: string,
    payload: unknown,
    sequence: number,
    at: number,
    viewerId?: string,
    route?: string,
    flags?: ReturnType<typeof readRequestFlags>,
  ) => void
}
/**
 * Install page-world observers without consuming the page's own response body.
 * @param options - Request metadata readers and response handlers.
 */
export function observeCaptureTransport(options: CaptureTransportOptions) {
  const {
    circle,
    resumeFollowing,
    observeUnfollowRequests,
    nextSequence,
    getViewerId,
    requestFlags,
    reportFollowingInterruption,
    reportHttpError,
    publishCapturedMedia,
  } = options
  const xhrRequests = new WeakMap<XMLHttpRequest, XhrRequestState>()
  const originalFetch = window.fetch

  /**
   * Observes eligible JSON responses without replacing the native fetch promise.
   *
   * @param args - Native request and options, with a one-time cursor handoff on resumed sync tabs.
   * @returns The original fetch promise, including its native rejection behavior.
   * @throws When the native fetch invocation throws synchronously.
   */
  window.fetch = function (...args) {
    const input = args[0]
    const originalUrl = input instanceof Request ? input.url : String(input)
    const next = resumeFollowing?.(
      args[1]?.method ?? (input instanceof Request ? input.method : 'GET'),
      originalUrl,
    )

    if (next) {
      args[0] = input instanceof Request ? new Request(next, input) : next
    }

    const promise = Reflect.apply(originalFetch, this, args)
    const url = next ?? originalUrl

    if (isCaptureUrl(url, circle)) {
      const sequence = nextSequence()
      const at = Date.now()
      const viewerId = getViewerId()
      const route = extractProfileHandleFromUrl(location.href)

      const flags = requestFlags(url, args[1]?.body)

      // Observe native rejections separately from JSON decoding and validation.
      if (resumeFollowing || observeUnfollowRequests) {
        promise.catch(() => reportFollowingInterruption(url, sequence))
      }

      promise
        .then(async response => {
          const responseUrl = response.url || url

          reportHttpError(url, response.status)
          reportFollowingInterruption(url, sequence, response.status)

          if (
            !response.ok
            || !isCaptureUrl(responseUrl, circle)
            || !shouldParseJson(
              responseUrl,
              response.headers.get('content-type'),
            )
          ) {
            return
          }

          publishCapturedMedia(
            responseUrl,
            await response.clone().json(),
            sequence,
            at,
            viewerId,
            route,
            flags,
          )
        })
        .catch(() => {
          // Best-effort capture must never alter the page's requests.
        })
    }

    return promise
  }

  const originalOpen = XMLHttpRequest.prototype.open
  const originalSend = XMLHttpRequest.prototype.send

  /**
   * Apply a verified sync continuation before recording the native XHR URL.
   *
   * @param method - HTTP method passed to the native open operation.
   * @param url - Request URL retained for response eligibility checks.
   * @param rest - Remaining native open arguments forwarded without modification.
   * @throws When the native open operation rejects its arguments or current state.
   */
  XMLHttpRequest.prototype.open = function (
    method,
    url,
    ...rest: [
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ]
  ) {
    url = resumeFollowing?.(method, String(url)) ?? url
    const previous = xhrRequests.get(this)
    const request: XhrRequestState = { url: String(url) }

    // Native open can synchronously dispatch readystatechange, whose handler
    // may call send before open returns.
    xhrRequests.set(this, request)

    try {
      const result = Reflect.apply(originalOpen, this, [method, url, ...rest])

      previous?.cleanup?.()

      return result
    } catch (error) {
      request.cleanup?.()

      if (xhrRequests.get(this) === request) {
        if (previous) {
          xhrRequests.set(this, previous)
        } else {
          xhrRequests.delete(this)
        }
      }

      throw error
    }
  }
  /**
   * Observes an eligible XHR response after load without changing native sending.
   *
   * @param args - Native send arguments, including the optional request body.
   * @throws When the native send operation fails for the current request state.
   */
  XMLHttpRequest.prototype.send = function (...args) {
    const request = xhrRequests.get(this)

    if (!request || !isCaptureUrl(request.url, circle) || request.cleanup) {
      // A second send may throw while the original request is still pending.
      // Preserve that request's observer and the native exception.
      return Reflect.apply(originalSend, this, args)
    }

    const url = request.url
    const sequence = nextSequence()
    const at = Date.now()
    const viewerId = getViewerId()
    const flags = requestFlags(url, args[0])
    const route = extractProfileHandleFromUrl(location.href)
    const onNetworkError = () => reportFollowingInterruption(url, sequence)
    const cleanup = () => {
      this.removeEventListener('load', onLoad)
      this.removeEventListener('loadend', cleanup)

      if (resumeFollowing || observeUnfollowRequests) {
        this.removeEventListener('error', onNetworkError)
        this.removeEventListener('timeout', onNetworkError)
      }

      if (request.cleanup === cleanup) {
        request.cleanup = undefined
      }
    }

    /**
     * Publishes only the response belonging to this observed request.
     */
    function onLoad(this: XMLHttpRequest) {
      cleanup()

      if (xhrRequests.get(this) !== request) {
        return
      }

      try {
        const responseUrl = this.responseURL || url

        reportHttpError(url, this.status)
        reportFollowingInterruption(url, sequence, this.status)

        if (
          this.status < 200
          || this.status >= 300
          || !isCaptureUrl(responseUrl, circle)
        ) {
          return
        }

        if (this.responseType === 'json') {
          publishCapturedMedia(
            responseUrl,
            this.response,
            sequence,
            at,
            viewerId,
            route,
            flags,
          )
        } else if (
          (!this.responseType || this.responseType === 'text')
          && shouldParseJson(
            responseUrl,
            this.getResponseHeader('content-type'),
          )
        ) {
          const result = safeParse(this.responseText)

          if (result.success) {
            publishCapturedMedia(
              responseUrl,
              result.value,
              sequence,
              at,
              viewerId,
              route,
              flags,
            )
          }
        }
      } catch {
        // Non-JSON and unsupported responses are intentionally ignored.
      }
    }

    request.cleanup = cleanup
    this.addEventListener('load', onLoad, { once: true })
    this.addEventListener('loadend', cleanup, { once: true })

    if (resumeFollowing || observeUnfollowRequests) {
      this.addEventListener('error', onNetworkError, { once: true })
      this.addEventListener('timeout', onNetworkError, { once: true })
    }

    try {
      return Reflect.apply(originalSend, this, args)
    } catch (error) {
      cleanup()

      throw error
    }
  }
}
