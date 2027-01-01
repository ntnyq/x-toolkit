import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_KINDS } from '~/constants/media'
import { getSource } from '~/features/browsing-history/utils/viewer'
import {
  HISTORY_RESULTS,
  HISTORY_WAITING,
} from '~/schemas/browsing-history/changes'
import { TabRequestSchema } from '~/schemas/browsing-history/messages'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { stopExtensionListener } from '~/utils/extension/context'
import { extractPostIdFromUrl, normalizeMediaId } from '~/utils/video/identity'
import { resolveArticlePostId } from './articleMedia'
import type { ContentScriptContext } from '#imports'
import type { VisitRange } from '~/schemas/browsing-history/model'
import type { Viewer } from '~/schemas/shared/viewer'
import type { MediaPost } from '~/types/video'

/**
 * Live content state used to validate background requests against the current document.
 */
interface HistoryMessageOptions {
  /**
   * Resolves the currently signed-in viewer from the navigation.
   */
  viewer: () => Viewer | undefined
  /**
   * Requests a fresh page identity and wakes the caller on success or timeout.
   */
  retryViewer: (done: () => void) => void
  /**
   * Discards pending timers and suppresses deleted visits until they leave the viewport.
   */
  invalidate: (range?: VisitRange) => void
  /**
   * Returns only visible candidates eligible for a history handoff.
   */
  getArticles: () => Element[]
  /**
   * Resolves ordinary media or a linked broadcast for the article.
   */
  findPost: (article: Element) => MediaPost | undefined
  /**
   * Opens the panel with verified one-based media exclusions.
   */
  open: (id: string, completed: number[]) => void
}

/**
 * Handles trusted history commands until the current content script is invalidated.
 *
 * @param ctx - Lifetime of the isolated content script.
 * @param options - Accessors and actions bound to the active document.
 */
export function listenForHistoryMessages(
  ctx: ContentScriptContext,
  options: HistoryMessageOptions,
) {
  const { viewer, invalidate, getArticles, findPost, open } = options
  const onMessage: Parameters<
    typeof browser.runtime.onMessage.addListener
  >[0] = (message: unknown, sender, respond) => {
    if (sender.id !== browser.runtime.id || sender.tab) {
      return
    }

    const parsed = v.safeParse(TabRequestSchema, message)

    if (!parsed.success) {
      return
    }

    const current = viewer()
    const source = getSource(location.href)
    const postId = extractPostIdFromUrl(location.href)
    const request = parsed.output

    if (request.type === HISTORY_MESSAGES.viewer) {
      if (!current && source) {
        const url = location.href

        options.retryViewer(() => {
          const updated = !ctx.isInvalid && url === location.href && viewer()

          respond(updated ? { ...updated, source, postId } : null)
        })

        // Keep the runtime reply channel open for the page-world round trip.
        return true
      }

      respond(current && source ? { ...current, source, postId } : null)

      return
    }

    if (request.type === HISTORY_MESSAGES.invalidate) {
      if (current?.viewerId === request.viewerId) {
        invalidate(request.range)
      }

      respond(true)

      return
    }

    if (!current) {
      respond(HISTORY_WAITING)

      return
    }

    if (
      request.viewerId !== current.viewerId
      || !source
      || request.expires < Date.now()
    ) {
      respond(HISTORY_RESULTS.cancel)

      return
    }

    const article = getArticles().find(
      node => resolveArticlePostId(node, postId) === request.postId,
    )

    if (request.type === HISTORY_MESSAGES.scroll) {
      article?.scrollIntoView({ block: 'center', behavior: 'instant' })
      respond(!!article)

      return
    }

    if (postId !== request.postId) {
      respond(HISTORY_RESULTS.cancel)

      return
    }

    const post = article && findPost(article)

    if (
      !post
      || (!post.broadcastId
        && !post.media.some(item => !item.unavailableReason))
    ) {
      respond(article ? HISTORY_RESULTS.pending : HISTORY_RESULTS.absent)

      return
    }

    // A fresh capture may have reordered the media since the visit.
    const completed = request.completed.flatMap(index => {
      const prior = request.media[index - 1]
      const position = post.media.findIndex(
        fresh =>
          !!prior?.id
          && prior.kind === (fresh.kind ?? MEDIA_KINDS.video)
          && normalizeMediaId(fresh.id) === prior.id,
      )

      return position === -1 ? [] : [position + 1]
    })

    open(post.id, completed)
    respond(true)
  }

  browser.runtime.onMessage.addListener(onMessage)
  ctx.onInvalidated(() =>
    stopExtensionListener(() =>
      browser.runtime.onMessage.removeListener(onMessage),
    ),
  )
}
