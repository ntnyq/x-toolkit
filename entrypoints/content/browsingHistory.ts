import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_KINDS } from '~/constants/media'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { requestHistory } from '~/features/browsing-history/utils/client'
import { formatDay } from '~/features/browsing-history/utils/filters'
import { getSource, readViewer } from '~/features/browsing-history/utils/viewer'
import { isVisible } from '~/features/browsing-history/utils/visibility'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { BrowsingHistoryPreferencesSchema } from '~/schemas/browsing-history/model'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { extractPostIdFromUrl, normalizeMediaId } from '~/utils/video/identity'
import { isQuotedContent, resolveArticlePostId } from './articleMedia'
import { listenForHistoryMessages } from './historyMessages'
import { observeManualPlayback } from './manualPlayback'
import type { ContentScriptContext } from '#imports'
import type {
  BrowsingHistoryPreferences,
  Observation,
} from '~/schemas/browsing-history/model'
import type { Viewer } from '~/schemas/shared/viewer'
import type { MediaPost } from '~/types/video'
import type { createPageMedia } from './pageMedia'

/**
 * Pending or already credited exposure for the current incarnation of a virtualized row.
 */
type Exposure = {
  /**
   * Post currently represented by the row, which can be reused by the timeline.
   */
  postId: string
  /**
   * Timer for the minimum continuous foreground exposure.
   */
  timer?: number
  /**
   * Original visit time, last serialized metadata and outstanding write for this row.
   */
  recorded?: { at: number; media: string; pending: Promise<unknown> }
  /**
   * A qualifying manual play has already been credited for this row.
   */
  played?: boolean
}

/**
 * Excludes promoted cards, private conversations, hidden content and embedded quotes.
 * @param article - Outer candidate before applying timeline filters.
 * @returns Whether the article is eligible for filtering and exposure checks.
 */
export function isTimelineArticle(article: Element) {
  return (
    article.isConnected
    && !article.closest(
      '[hidden],[aria-hidden="true"],[data-testid="DMDrawer"],[data-testid="conversation"],[data-testid="placementTracking"],[data-testid="promotedIndicator"]',
    )
    && !article.querySelector(
      '[data-testid="promotedIndicator"],[data-testid="ad"]',
    )
    && !isQuotedContent(article)
    && !article.parentElement?.closest('article')
    && getComputedStyle(article).visibility === 'visible'
  )
}

/**
 * Suspend exposure while the reader covers the timeline or a filter hides the body.
 * @param article - Candidate for a visit or read mark.
 * @returns Whether the user can see the post body.
 */
export function canRecord(article: Element) {
  return (
    !globalThis.document?.documentElement?.hasAttribute?.('data-xtk-reading')
    && (article as HTMLElement).dataset?.['xtkRead'] !== 'collapse'
    && canTrackReading(article)
  )
}

/**
 * Keep read controls mounted while the reader or a read placeholder hides the body.
 * @param article - Outer timeline row.
 * @returns Whether higher priority filters permit read controls.
 */
export function canTrackReading(article: Element) {
  const state = (article as HTMLElement).dataset?.['xtkDuplicate']

  return (
    !(article as HTMLElement).dataset?.['xtkReply']
    && state !== 'pending'
    && state !== 'collapsed'
    && isTimelineArticle(article)
  )
}

/**
 * Coordinates foreground exposure and the single-use history-to-download handoff.
 *
 * @param ctx - Content script lifetime and document listeners.
 * @param page - Current media snapshot and article subscription.
 * @param open - Opens the selected post with verified media exclusions.
 * @param getEmbeddedViewer - Initial account used until a live viewer message arrives.
 * @param listeners - Account updates shared with the command palette.
 * @param listeners.onViewer - Live navigation identity, independent of history opt-in.
 * @param listeners.onHistoryViewer - Account with enabled history, including paused recording.
 * @returns Current viewer lookup shared with the player lifecycle when available.
 */
export function observeBrowsingHistory(
  ctx: ContentScriptContext,
  page: ReturnType<typeof createPageMedia>,
  open: (id: string, completed: number[]) => void,
  getEmbeddedViewer?: () => Viewer | undefined,
  listeners?: {
    onViewer: (id?: string) => void
    onHistoryViewer: (id?: string, paused?: boolean) => void
  },
) {
  if (browser.extension?.inIncognitoContext || window.top !== window.self) {
    return
  }

  let identity: Viewer | undefined
  const viewerRetries = new Set<() => void>()
  let retryTimer: number | undefined
  let prefs: BrowsingHistoryPreferences | undefined
  let binding = ''
  let generation = 0
  let route = location.href
  let articles: Element[] = []
  let observer: IntersectionObserver | undefined
  const exposures = new Map<Element, Exposure>()
  // Suppression survives a tab losing focus during a cleanup dialog. Leaving the viewport releases it.
  const suppressed = new Map<Element, string>()
  const playback = observeManualPlayback(ctx, article => {
    const state = exposures.get(article)

    if (
      !prefs?.playback
      || !state
      || state.played
      || !qualifies(article, state.postId)
    ) {
      return
    }

    const post = findPost(article)

    if (
      !post
      || post.media.some(item => item.kind === MEDIA_KINDS.animatedGif)
      || (!post.broadcastId
        && !post.relatedBroadcastId
        && !post.media.some(
          item => (item.kind ?? MEDIA_KINDS.video) === MEDIA_KINDS.video,
        ))
    ) {
      return
    }

    return () => record(article, state, 'play')
  })
  const viewer = () => readViewer(identity ?? getEmbeddedViewer?.())
  const foreground = () =>
    !ctx.isInvalid
    && document.visibilityState === 'visible'
    && document.hasFocus()
    && !!getSource(location.href)

  function reset(article: Element) {
    window.clearTimeout(exposures.get(article)?.timer)
    exposures.delete(article)

    playback.reset(article)
  }

  function stop() {
    observer?.disconnect()
    observer = undefined

    for (const article of exposures.keys()) {
      reset(article)
    }

    playback.clear()
  }

  function qualifies(article: Element, id: string) {
    return (
      foreground()
      && route === location.href
      && prefs?.enabled
      && !prefs.paused
      && viewer()?.viewerId === prefs.viewerId
      && canRecord(article)
      && resolveArticlePostId(article, page.snapshot.value.currentPostId) === id
      && isVisible(
        article.getBoundingClientRect(),
        innerHeight,
        innerWidth,
        extractPostIdFromUrl(location.href) === id,
      )
    )
  }

  function findPost(article: Element) {
    const id = page.resolveArticleEntryId(article)

    return page.snapshot.value.posts.find(item => item.id === id)
  }

  function getMedia(post?: MediaPost): Observation['media'] {
    if (post?.broadcastId || (post?.relatedBroadcastId && !post.media.length)) {
      return [{ kind: MEDIA_KINDS.replay }]
    }

    return (
      post?.media.map(item => ({
        kind: item.kind ?? MEDIA_KINDS.video,
        id: normalizeMediaId(item.id),
        durationMs: item.durationMs,
      })) ?? []
    )
  }

  function updateMedia(article: Element, state: Exposure) {
    const { recorded, postId } = state
    const source = getSource(location.href)

    if (!recorded || !prefs || !source) {
      return
    }

    const media = getMedia(findPost(article))
    const key = JSON.stringify(media)

    if (!media.length || recorded.media === key) {
      return
    }

    const { viewerId, revision } = prefs
    const event = { viewerId, revision, source, postId, media, at: recorded.at }

    // Serialize captures behind the initial write and skip superseded snapshots.
    recorded.media = key
    recorded.pending = recorded.pending
      .then(() => {
        if (
          state.recorded === recorded
          && recorded.media === key
          && exposures.get(article) === state
          && qualifies(article, postId)
        ) {
          return requestHistory(
            { type: HISTORY_MESSAGES.media, event },
            v.boolean(),
          )
        }
      })
      .catch(() => {
        if (recorded.media === key) {
          recorded.media = ''
        }
      })
  }

  function record(
    article: Element,
    state: Exposure,
    action: Observation['action'],
  ) {
    const source = getSource(location.href)

    if (
      !prefs
      || !source
      || !qualifies(article, state.postId)
      || exposures.get(article) !== state
    ) {
      return
    }

    const post = findPost(article)
    const text = prefs.excerpts
      ? [...article.querySelectorAll('[data-testid="tweetText"]')]
          .find(
            node =>
              !isQuotedContent(node) && node.closest('article') === article,
          )
          ?.textContent?.trim()
      : undefined
    const link = [
      ...article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'),
    ].find(
      node =>
        !isQuotedContent(node.parentElement)
        && extractPostIdFromUrl(node.href) === state.postId,
    )
    const author = link?.pathname.match(/^\/(\w+)\/status/)?.[1]
    const media = getMedia(post)
    const distance = (node: Element) => {
      const rect = node.getBoundingClientRect()

      return Math.abs(rect.top + rect.height / 2 - innerHeight / 2)
    }
    const center = ![...exposures].some(
      ([other, otherState]) =>
        other !== article
        && qualifies(other, otherState.postId)
        && distance(other) < distance(article),
    )
    // Limit by Unicode code point so a 280-character excerpt never splits a surrogate pair.
    const event: Observation = {
      viewerId: prefs.viewerId,
      revision: prefs.revision,
      postId: state.postId,
      author: author && author !== 'i' ? author : post?.author,
      source,
      media,
      center,
      action,
      at: Date.now(),
      excerpt: text ? Array.from(text).slice(0, 280).join('') : undefined,
    }

    if (action === 'play') {
      state.played = true
    }

    const pending = requestHistory(
      { type: HISTORY_MESSAGES.record, event },
      v.literal(true),
    ).catch(() => {
      // Retry a storage failure on a later foreground visit only.
      if (exposures.get(article) === state) {
        reset(article)
      }
    })

    state.recorded = { at: event.at, media: JSON.stringify(media), pending }
  }

  function check(article: Element, capture = false) {
    if (!observer || !articles.includes(article)) {
      return
    }

    if (
      !isVisible(article.getBoundingClientRect(), innerHeight, innerWidth, true)
    ) {
      if (foreground()) {
        suppressed.delete(article)
      }

      reset(article)

      return
    }

    const id = resolveArticlePostId(article, page.snapshot.value.currentPostId)

    if (suppressed.has(article)) {
      if (id === suppressed.get(article)) {
        return
      }

      suppressed.delete(article)
    }

    if (exposures.get(article)?.postId !== id) {
      reset(article)
    }

    if (!id || !qualifies(article, id)) {
      reset(article)

      return
    }

    const existing = exposures.get(article)

    if (existing) {
      if (capture) {
        updateMedia(article, existing)
      }

      return
    }

    const state: Exposure = { postId: id }

    exposures.set(article, state)

    if (extractPostIdFromUrl(location.href) === id) {
      record(article, state, 'open')
    } else {
      // The entire 1.5 second dwell must occur in the focused document.
      state.timer = window.setTimeout(
        () => record(article, state, 'view'),
        1500,
      )
    }
  }

  function refresh(capture = false) {
    if (!observer) {
      return
    }

    for (const node of articles) {
      check(node, capture)
    }
  }

  function sync(force = false) {
    const current = viewer()

    listeners?.onViewer(current?.viewerId)
    const key = current && getSource(location.href) ? current.viewerId : ''

    if (key && viewerRetries.size) {
      finishViewerRetries()
    }

    if (!force && binding === key) {
      return
    }

    const previous = binding

    if (previous !== key) {
      suppressed.clear()
    }

    binding = key
    const version = ++generation

    listeners?.onHistoryViewer()
    prefs = undefined
    const recorded =
      previous === key
        ? new Map([...exposures].filter(([, value]) => value.recorded))
        : new Map<Element, Exposure>()

    stop()

    if (!key) {
      return
    }

    requestHistory(
      { type: HISTORY_MESSAGES.scope, viewerId: key },
      v.nullable(BrowsingHistoryPreferencesSchema),
    )
      .then(value => {
        if (
          ctx.isInvalid
          || generation !== version
          || viewer()?.viewerId !== key
          || !value?.enabled
        ) {
          return
        }

        listeners?.onHistoryViewer(key, value.paused)

        if (value.paused) {
          return
        }

        prefs = value

        // Keep credited rows across preference changes without losing future playback.
        for (const [node, state] of recorded) {
          if (articles.includes(node) && !suppressed.has(node)) {
            exposures.set(node, state)
          }
        }

        observer = new IntersectionObserver(
          entries => {
            for (const entry of entries) {
              check(entry.target)
            }
          },
          { threshold: [0, 0.5, 1] },
        )

        for (const node of articles) {
          observer.observe(node)
        }

        refresh(true)
      })
      .catch(() => {
        if (version === generation) {
          binding = ''
        }
      })
  }

  function scan(nodes: Element[]) {
    if (route !== location.href) {
      route = location.href

      for (const article of exposures.keys()) {
        reset(article)
      }
    }

    const old = articles

    articles = nodes
    sync()

    if (!observer) {
      return
    }

    for (const node of old) {
      if (!nodes.includes(node)) {
        suppressed.delete(node)
        observer.unobserve(node)
        reset(node)
      }
    }

    for (const node of nodes) {
      if (!old.includes(node)) {
        observer.observe(node)
      }
    }

    refresh(true)
  }

  /**
   * Releases all pending tab queries after navigation hydration or timeout.
   */
  function finishViewerRetries() {
    window.clearTimeout(retryTimer)

    for (const done of viewerRetries) {
      done()
    }

    viewerRetries.clear()
  }

  listenForHistoryMessages(ctx, {
    viewer,
    retryViewer(done) {
      viewerRetries.add(done)

      if (viewerRetries.size === 1) {
        // Bound the wait for an unresponsive page when listing all open tabs.
        retryTimer = window.setTimeout(finishViewerRetries, 500)
        requestViewer()
      }
    },
    findPost,
    open,
    getArticles: () => articles.filter(canRecord),
    invalidate(range) {
      const today = formatDay()

      // Only removed rows from today need to leave the viewport before a revisit.
      if (
        range
        && (!range.from || range.from <= today)
        && (!range.to || range.to >= today)
      ) {
        for (const node of articles) {
          if (
            !isVisible(
              node.getBoundingClientRect(),
              innerHeight,
              innerWidth,
              true,
            )
          ) {
            continue
          }

          const id = resolveArticlePostId(
            node,
            page.snapshot.value.currentPostId,
          )

          if (id && (!range.postId || id === range.postId)) {
            suppressed.set(node, id)
          }
        }
      }

      sync(true)
    },
  })
  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== location.origin) {
      return
    }

    const result = v.safeParse(
      v.object({
        channel: v.literal(MEDIA_CAPTURE_CHANNEL),
        type: v.literal(CAPTURE_MESSAGES.viewer),
        viewer: ViewerSchema,
      }),
      event.data,
    )

    if (result.success) {
      const previous = identity?.viewerId

      identity = result.output.viewer

      if (previous !== identity.viewerId) {
        page.scan()
      }

      sync()
    }
  })
  ctx.addEventListener(window, 'focus', () => {
    requestViewer()
    sync()
    refresh()
  })
  ctx.addEventListener(window, 'blur', () => {
    for (const node of exposures.keys()) {
      reset(node)
    }
  })
  ctx.addEventListener(document, 'visibilitychange', () => refresh())
  ctx.addEventListener(window, 'wxt:locationchange', () => {
    stop()
    listeners?.onHistoryViewer()
    binding = ''
    route = location.href
    suppressed.clear()
    requestViewer()
    page.scan()
  })
  // Intersection ratios are relative to the post, so tall posts also need scroll checks.
  let frame = 0

  ctx.addEventListener(
    window,
    'scroll',
    () => {
      if (observer && !frame) {
        frame = requestAnimationFrame(() => {
          frame = 0
          refresh()
        })
      }
    },
    { passive: true },
  )
  ctx.addEventListener(window, 'resize', () => refresh())

  function requestViewer() {
    window.postMessage(
      { channel: MEDIA_CAPTURE_CHANNEL, type: CAPTURE_MESSAGES.requestViewer },
      location.origin,
    )
  }

  const unsubscribe = page.observe(scan)

  requestViewer()
  ctx.addEventListener(window, 'load', requestViewer)
  ctx.onInvalidated(() => {
    generation++
    finishViewerRetries()
    stop()
    unsubscribe()

    if (frame) {
      cancelAnimationFrame(frame)
    }
  })

  return viewer
}
