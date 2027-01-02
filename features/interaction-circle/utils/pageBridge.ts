import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { CircleCaptureSignalSchema } from '~/schemas/interaction-circle/messages'
import { CIRCLE_MESSAGES } from '~/schemas/interaction-circle/messageTypes'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { isRecord } from '~/utils/isRecord'
import type { ContentScriptContext } from '#imports'

/**
 * Buffer only validated pages until the background polls this exact document.
 * @param ctx - Lifetime of the isolated script in a temporary tab.
 */
export function observeCircle(ctx: ContentScriptContext) {
  const marker = location.hash
  const queue: v.InferOutput<typeof CircleCaptureSignalSchema>[] = []
  let ownerId: string | undefined
  let hasChanged = false
  // Only a live scan can claim this isolated document. A new document at the
  // same URL starts unclaimed, even if every persistent release write failed.
  let claimed = false
  // Keep the nonce in the isolated world. Neither the route nor a page message
  // can transfer the authorization to a new document.
  const documentId = crypto.randomUUID()
  const navigation = performance.getEntriesByType('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined
  const initialUrl = location.href
  // The user may have activated the tab before this script began observing it.
  let detached = !document.hidden

  // History navigation can reuse the isolated world and its document ID.
  // Revoke the claim even if the original address is restored before polling.
  ctx.addEventListener(window, 'wxt:locationchange', event => {
    if (event.newUrl.href !== initialUrl) {
      detached = true
    }
  })

  // Never resume automation after the user has taken over this tab.
  ctx.addEventListener(document, 'visibilitychange', () => {
    if (!document.hidden) {
      detached = true
    }
  })

  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (
      event.source !== window
      || event.origin !== location.origin
      || location.hash !== marker
    ) {
      return
    }

    const data = event.data

    if (
      isRecord(data)
      && data['channel'] === MEDIA_CAPTURE_CHANNEL
      && data['type'] === CAPTURE_MESSAGES.viewer
      && v.is(ViewerSchema, data['viewer'])
    ) {
      const id = data['viewer'].viewerId

      if (ownerId && ownerId !== id) {
        hasChanged = true
      }

      ownerId = id

      return
    }

    if (!isRecord(data) || data['marker'] !== marker) {
      return
    }

    const signal = v.safeParse(CircleCaptureSignalSchema, data)

    if (!signal.success || queue.length >= 10) {
      queue.splice(0, queue.length, { marker, error: 'invalid' })

      return
    }

    const id = signal.output.viewer?.viewerId

    if (id && ownerId && id !== ownerId) {
      hasChanged = true
    }

    ownerId ??= id
    queue.push(signal.output)
  })
  const poll: Parameters<typeof browser.runtime.onMessage.addListener>[0] = (
    message: unknown,
    sender,
    reply,
  ) => {
    if (
      sender.id !== browser.runtime.id
      || !isRecord(message)
      || message['type'] !== CIRCLE_MESSAGES.poll
      || message['marker'] !== marker
      || location.hash !== marker
    ) {
      return
    }

    if (detached || !document.hidden || message['url'] !== location.href) {
      reply({ marker, error: 'detached' })

      return
    }

    if (message['identify'] === true) {
      reply(!navigation || navigation.type === 'navigate' ? documentId : false)

      return
    }

    if (
      message['documentId'] !== undefined
      && message['documentId'] !== documentId
    ) {
      reply({ marker, error: 'detached' })

      return
    }

    if (
      message['claim'] === true
      && message['documentId'] === documentId
      && (!navigation || navigation.type === 'navigate')
    ) {
      claimed = true
    }

    if (!claimed) {
      reply({ marker, error: 'detached' })

      return
    }

    if (message['verify'] === true) {
      reply(documentId)

      return
    }

    if (hasChanged || (ownerId && ownerId !== message['ownerId'])) {
      reply({ marker, error: 'accountChanged' })

      return
    }

    window.postMessage({ circlePulse: marker }, location.origin)

    if (message['scroll'] && document.documentElement) {
      // Re-enter the last rendered row when the virtual list stops extending.
      const bottom = Math.max(
        0,
        document.documentElement.scrollHeight - innerHeight,
      )
      const step = Math.max(1200, innerHeight * 2.5)

      window.scrollTo(
        0,
        message['retry'] && scrollY >= bottom - 2
          ? Math.max(0, bottom - step * 1.5)
          : Math.min(bottom, scrollY + step),
      )
      document.dispatchEvent(new Event('scroll', { bubbles: true }))
    }

    reply(queue.shift() ?? { marker })
  }

  browser.runtime.onMessage.addListener(poll)
  ctx.onInvalidated(() => browser.runtime.onMessage.removeListener(poll))
}
