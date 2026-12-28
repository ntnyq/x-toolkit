import * as v from 'valibot'
import { shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { MAX_CACHED_POSTS, MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import {
  changeHistory,
  requestHistory,
} from '~/features/browsing-history/utils/client'
import { getSource } from '~/features/browsing-history/utils/viewer'
import { ReaderPositionSchema } from '~/features/browsing/model'
import {
  buildThread,
  indexReplies,
  mergeReaderPost,
  ReaderPostSchema,
  readReaderPost,
} from '~/features/reader/posts'
import {
  closePostMenu,
  findMenuArticle,
  findPostBody,
  isPostTruncated,
  isQuotedContent,
  resolveArticlePostId,
} from './articleMedia'
import { isTimelineArticle } from './browsingHistory'
import type { ContentScriptContext } from '#imports'
import type { useReadingPreferences } from '~/features/preferences/composables/useReadingPreferences'
import type { ReaderPost } from '~/features/reader/posts'
import type { createPageMedia } from './pageMedia'

/**
 * Accept only bounded reader batches from the current page.
 */
const batch = v.object({
  channel: v.literal(MEDIA_CAPTURE_CHANNEL),
  type: v.literal('reader-posts'),
  items: v.pipe(v.array(ReaderPostSchema), v.maxLength(25)),
})

/**
 * Subscribe before X hydrates the document and discard bodies when disabled.
 * @param ctx - Content script lifetime.
 * @param settings - Shared reading preferences.
 * @returns Page-only post cache and embedded response handler.
 */
export function createReaderCache(
  ctx: ContentScriptContext,
  settings: ReturnType<typeof useReadingPreferences>,
) {
  const posts = new Map<string, ReaderPost>()
  const revision = shallowRef(0)
  const assistantEnabled = shallowRef(false)
  const enabled = () =>
    settings.preferences.value.reader || assistantEnabled.value

  function add(items: ReaderPost[]) {
    for (const post of items) {
      const old = posts.get(post.id)

      posts.delete(post.id)
      posts.set(post.id, old ? mergeReaderPost(old, post) : post)

      // Allow room for replies alongside the visible timeline.
      if (posts.size > MAX_CACHED_POSTS * 2) {
        posts.delete(posts.keys().next().value!)
      }
    }

    if (items.length) {
      revision.value++
    }
  }

  // The bridge starts disabled. Send one final update on unsubscribe.
  let subscribed = false

  function publish() {
    const prefs = settings.preferences.value
    const active =
      !ctx.isInvalid && (enabled() || prefs.duplicates || prefs.replies)

    if (!active && !subscribed) {
      return
    }

    subscribed = active
    window.postMessage(
      {
        channel: MEDIA_CAPTURE_CHANNEL,
        type: 'reader-enabled',
        enabled: !ctx.isInvalid && enabled(),
        duplicates: !ctx.isInvalid && settings.preferences.value.duplicates,
        replies: !ctx.isInvalid && settings.preferences.value.replies,
      },
      location.origin,
    )
  }

  ctx.onInvalidated(() => {
    posts.clear()

    publish()
  })
  watch(
    [
      settings.isReady,
      enabled,
      () => settings.preferences.value.duplicates,
      () => settings.preferences.value.replies,
    ],
    () => {
      if (!enabled()) {
        posts.clear()
      }

      publish()
    },
  )
  ctx.addEventListener(window, 'message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin) {
      return
    }

    if (
      event.data?.channel === MEDIA_CAPTURE_CHANNEL
      && event.data?.type === 'capture-ready'
    ) {
      publish()
    }

    if (!enabled() || event.data?.type !== 'reader-posts') {
      return
    }

    const parsed = v.safeParse(batch, event.data)

    if (parsed.success) {
      add(parsed.output.items)
    }
  })

  function capture(tweet: Record<string, unknown>) {
    if (enabled() || !settings.isReady.value) {
      const post = readReaderPost(tweet)

      if (post) {
        add([post])
      }
    }
  }

  return {
    posts,
    assistantEnabled,
    revision,
    capture,
  }
}

/**
 * Read only outer text, retaining emoji and explicit breaks.
 * @param node - Visible text element or descendant.
 * @returns Plain text for safe rendering.
 */
export function readText(node: Node): string {
  if (node.nodeType === 3) {
    return node.textContent ?? ''
  }

  if (node.nodeName === 'IMG') {
    return (node as HTMLImageElement).alt
  }

  if (node.nodeName === 'BR') {
    return '\n'
  }

  return [...node.childNodes].map(readText).join('')
}

/**
 * Reconcile the reader with virtualized articles, navigation and account changes.
 * @param ctx - Content script lifetime.
 * @param page - Shared article and media cache.
 * @param cache - Validated reader posts.
 * @param settings - Live settings shared with options.
 * @param getViewer - Verified account or undefined for temporary positions.
 * @returns Dialog data and actions for the shadow application.
 */
export function observeReader(
  ctx: ContentScriptContext,
  page: ReturnType<typeof createPageMedia>,
  cache: ReturnType<typeof createReaderCache>,
  settings: ReturnType<typeof useReadingPreferences>,
  getViewer: () => string | undefined,
) {
  const { posts, revision } = cache
  const buttons = new Map<Element, HTMLButtonElement>()
  const temporary = new Map<
    string,
    v.InferOutput<typeof ReaderPositionSchema>
  >()
  const selected = shallowRef<ReaderPost>()
  const canExpand = shallowRef(false)
  const rows = shallowRef<ReturnType<typeof buildThread>>([])
  let account = getViewer()
  let route = location.href
  let menuTarget: Element | null = null
  let menuButton: HTMLButtonElement | undefined
  let replies = indexReplies(posts)
  let indexed = -1
  let entry = ''
  let branch = ''

  function close() {
    selected.value = undefined
    rows.value = []
    // Resume exposure checks after Vue has removed the modal.
    queueMicrotask(page.scan)
  }

  function update() {
    const item = selected.value

    if (item) {
      const latest = posts.get(item.id)
      const best =
        latest && latest !== item ? mergeReaderPost(item, latest) : item

      rows.value = buildThread(best, posts, replies)
    }
  }

  function choose(post: ReaderPost) {
    branch = post.id
    selected.value = post
    update()
  }

  function findPost(node: Element) {
    const id = resolveArticlePostId(node, page.snapshot.value.currentPostId)

    if (!id) {
      return
    }

    const saved = posts.get(id)

    const truncated = !saved?.note && isPostTruncated(node)

    if (saved?.text && !saved.partial && !truncated) {
      return saved
    }

    const body = findPostBody(node)
    const text = body ? readText(body) : ''

    if (saved && saved.text.length >= text.length) {
      return truncated ? { ...saved, partial: true } : saved
    }

    if (!text && !page.findReaderMedia(id).length) {
      return
    }

    const time = [...node.querySelectorAll('time')].find(
      el => !isQuotedContent(el),
    )
    const author = time
      ?.closest<HTMLAnchorElement>('a[href]')
      ?.pathname.split('/')[1]

    return {
      ...saved,
      id,
      text,
      author: saved?.author ?? author,
      date: saved?.date ?? time?.dateTime,
      note: false,
      tags: [],
      partial: truncated || text.endsWith('…'),
    } satisfies ReaderPost
  }

  function createButton(node: Element, id: string, menu = false) {
    const button = document.createElement('button')

    button.type = 'button'
    button.title = i18n.t('reader.title')
    button.setAttribute('aria-label', button.title)
    button.style.cssText =
      'display:flex;align-items:center;justify-content:center;background:none;color:inherit;border:0;cursor:pointer;padding:6px;font:500 14px system-ui'

    if (menu) {
      button.setAttribute('role', 'menuitem')
      button.textContent = button.title
      button.style.padding = '12px 16px'
    } else {
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')

      icon.setAttribute('width', '19')
      icon.setAttribute('height', '19')
      icon.setAttribute('viewBox', '0 0 24 24')
      const path = document.createElementNS(icon.namespaceURI, 'path')

      path.setAttribute(
        'd',
        'M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20',
      )
      path.setAttribute('fill', 'none')
      path.setAttribute('stroke', 'currentColor')
      path.setAttribute('stroke-width', '1.8')
      icon.append(path)
      button.append(icon)
    }

    button.dataset['xtkReader'] = id
    button.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()

      if (
        !event.isTrusted
        || !node.isConnected
        || !settings.preferences.value.reader
      ) {
        return
      }

      const post = findPost(node)

      if (post?.id !== id) {
        return
      }

      if (menu) {
        closePostMenu(button)
      }

      entry = id
      choose(post)
      page.scan()
    })

    return button
  }

  function clear() {
    for (const button of buttons.values()) {
      button.remove()
    }

    buttons.clear()
    menuTarget = null
    menuButton?.remove()
    selected.value = undefined
    rows.value = []
  }

  // Restrict assisted loading to an existing, visible conversation control.
  // Never click post actions, quoted content, links or unrelated recommendations.
  function findExpansion() {
    const current = page.snapshot.value.currentPostId

    if (
      !selected.value
      || !current
      || getSource(location.href) !== 'detail'
      || !rows.value.some(
        row => row.post.id === current || row.post.conversation === current,
      )
    ) {
      return
    }

    const column = document.querySelector('[data-testid="primaryColumn"]')
    const controls = column?.querySelectorAll<HTMLElement>(
      '[data-testid="cellInnerDiv"] :is(button,[role="button"])',
    )

    return [...(controls ?? [])].find(
      control =>
        !control.closest(
          'article,a,[hidden],[aria-hidden="true"],[aria-disabled="true"],:disabled',
        )
        && control.getClientRects().length > 0
        && /^(?:Show (?:more )?replies|显示更多回复|显示回复|顯示更多回覆|顯示回覆|返信をさらに表示|返信を表示|답글 더 보기|답글 보기)$/i.test(
          control.textContent.trim(),
        ),
    )
  }

  function scan(nodes: Element[]) {
    const viewer = getViewer()

    if (account !== viewer || route !== location.href) {
      clear()

      if (account !== viewer) {
        entry = ''
        temporary.clear()

        if (account) {
          posts.clear()
        }

        indexed = -1
        account = viewer
      }

      route = location.href
    }

    if (!getSource(route)) {
      return
    }

    if (indexed !== revision.value) {
      replies = indexReplies(posts)
      indexed = revision.value
      update()
    }

    canExpand.value = !!findExpansion()

    const mounted = new Set(nodes)

    for (const [node, button] of buttons) {
      if (
        !mounted.has(node)
        || !button.isConnected
        || !isTimelineArticle(node)
        || resolveArticlePostId(node, page.snapshot.value.currentPostId)
          !== button.dataset['xtkReader']
      ) {
        button.remove()
        buttons.delete(node)
      }
    }

    for (const node of nodes) {
      if (!isTimelineArticle(node)) {
        continue
      }

      const post = findPost(node)

      if (!post) {
        buttons.get(node)?.remove()
        buttons.delete(node)
        continue
      }

      const row = node
        .querySelector(
          '[data-testid="reply"],[data-testid="like"],[data-engagement-action="reply"],[data-engagement-action="like"]',
        )
        ?.closest('[role="group"]')
      const eligible =
        post.note
        || post.partial
        || (post.text.length > 500 && Array.from(post.text).length > 500)
        || replies.has(post.id)
        || replies.get(post.parent ?? '')?.some(child => child.id === post.id)

      if (row && eligible && !buttons.has(node)) {
        const button = createButton(node, post.id)

        row.append(button)
        buttons.set(node, button)
      } else if (!eligible) {
        buttons.get(node)?.remove()
        buttons.delete(node)
      }

      if (menuTarget === node) {
        const menu = document.querySelector('[role="menu"]')

        if (menu && !menuButton?.isConnected) {
          menuButton = createButton(node, post.id, true)
          menu.append(menuButton)
          menuTarget = null
        }
      }
    }
  }

  ctx.addEventListener(
    document,
    'click',
    (event: MouseEvent) => {
      if (
        settings.preferences.value.reader
        && event.isTrusted
        && event.target instanceof Element
      ) {
        menuTarget = findMenuArticle(event.target)
      }
    },
    { capture: true },
  )
  watch(
    () => settings.preferences.value.reader,
    (enabled, _, cleanup) => {
      if (!enabled) {
        return
      }

      const stop = page.observe(scan)

      cleanup(() => {
        stop()
        clear()
        entry = ''
        temporary.clear()
        replies.clear()
        indexed = -1
      })
    },
    { immediate: true },
  )
  watch(revision, () => {
    if (settings.preferences.value.reader) {
      page.scheduleScan()
    }
  })

  async function restore() {
    if (!settings.preferences.value.layout.remember) {
      return 0
    }

    const initial = selected.value
    const fallback = temporary.get(entry)
    const position = account
      ? await requestHistory(
          {
            type: 'visits-activity',
            viewerId: account,
            operation: { action: 'position', id: entry },
          },
          v.nullable(ReaderPositionSchema),
        ).catch(() => fallback)
      : fallback

    if (!position || !initial || selected.value !== initial) {
      return 0
    }

    if (position.branch !== initial.id) {
      const saved = posts.get(position.branch)

      // Never follow a stale bookmark into a disconnected conversation.
      if (
        !saved
        || buildThread(saved, posts, replies)[0]?.post.id
          !== rows.value[0]?.post.id
      ) {
        return 0
      }

      choose(saved)
    }

    return position.ratio
  }

  function save(ratio: number) {
    if (
      !settings.preferences.value.reader
      || !settings.preferences.value.layout.remember
      || account !== getViewer()
      || !entry
    ) {
      return
    }

    temporary.set(entry, { branch, ratio })

    if (temporary.size > MAX_CACHED_POSTS * 2) {
      temporary.delete(temporary.keys().next().value!)
    }

    if (account) {
      changeHistory({
        type: 'visits-activity',
        viewerId: account,
        operation: { action: 'bookmark', id: entry, branch, ratio },
      }).catch(() => {})
    }
  }

  return {
    rows,
    selected,
    settings,
    choose,
    close,
    restore,
    save,
    canExpand,
    expand() {
      const button = findExpansion()

      canExpand.value = false
      button?.click()
    },
    media: page.findReaderMedia,
    refresh() {
      page.scan()
      update()
    },
  }
}
