import css from './panel.css?inline'
import { createApp, shallowRef } from 'vue'
import { browser } from '#imports'
import {
  closePostMenu,
  findMenuArticle,
  findPostBody,
  POST_BODY_SELECTOR,
  resolveArticlePostId,
} from '~/entrypoints/content/articleMedia'
import { readText } from '~/entrypoints/content/reader'
import { stopExtensionListener } from '~/utils/extension/context'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import Assistant from './Assistant.vue'
import { label } from './client'
import { isTextArea, readDraft } from './draft'
import { getModels, resolveSettings } from './model'
import type { ContentScriptContext } from '#imports'
import type { ReaderPost } from '~/features/reader/posts'
import type { Post, Settings } from './model'

export { readDraft } from './draft'

/**
 * Only public X composers use these editor IDs.
 */
export const EDITORS =
  '[data-composer] [data-compose-post-id] textarea[aria-autocomplete="list"],[contenteditable="true"][data-testid^="tweetTextarea_"],[data-testid^="tweetTextarea_"] [contenteditable="true"]'

/**
 * Resolve the actual toolbar, without crossing into a different editor.
 * @param editor - Native compose element.
 */
export function findToolbar(editor: HTMLElement) {
  if (isTextArea(editor)) {
    const composer = editor.closest('[data-composer]')
    const row = editor.closest('[data-compose-post-id]')
    const list =
      row?.querySelector('[data-truncated-list]')
      ?? composer?.querySelector('[data-truncated-list]')

    // Leave the native overflow list in charge of hiding its own actions.
    return (
      list?.parentElement
      ?? composer?.querySelector<HTMLElement>(
        '[data-testid="toolBar"],[data-testid="toolbar"]',
      )
    )
  }

  for (
    let el = editor.parentElement;
    el && el !== document.body;
    el = el.parentElement
  ) {
    if (el.querySelectorAll(EDITORS).length !== 1) {
      break
    }

    const toolbar = el.querySelector<HTMLElement>(
      '[data-testid="toolBar"],[data-testid="toolbar"]',
    )

    if (toolbar) {
      return toolbar
    }

    const submit = el.querySelector(
      '[data-testid="tweetButtonInline"],[data-testid="tweetButton"]',
    )

    if (submit?.parentElement) {
      return submit.parentElement
    }
  }

  return editor.parentElement?.parentElement
}

/**
 * The document's lang describes the UI and is unrelated to untagged posts.
 * @param body - Post container or the span directly inside it.
 */
function readPostLanguage(body?: Element | null) {
  return (
    body?.getAttribute('lang')
    || (body?.parentElement?.matches('div[dir]')
      && body.parentElement.getAttribute('lang'))
    || ''
  )
}

/**
 * Extract only visible article prose. X places a stylesheet alongside the
 * article body and uses a title and excerpt instead on timeline cards.
 * @param root - Direct post or its isolated reply dialog.
 */
function readArticleText(root: Element | null) {
  if (!root) {
    return ''
  }

  const parts = [
    ...root.querySelectorAll<HTMLElement>(
      '[data-article-part="title"], [data-article-part="body"], [data-testid="twitterArticleReadView"], [data-testid="articleBody"], .font-article[dir].line-clamp-3, .font-article[dir].line-clamp-2',
    ),
  ].filter(
    part =>
      !part.closest(
        '[data-slot="embedded-tweet-frame"],[data-testid="quoteTweet"]',
      ) && part.closest('article') === root.closest('article'),
  )

  return parts
    .filter(
      part => !parts.some(other => other !== part && other.contains(part)),
    )
    .map(part => {
      // Hidden nodes can expose CSS through innerText. Ignore those until visible.
      if (
        part.querySelector('style,script')
        && !part.getClientRects?.().length
      ) {
        return ''
      }

      // eslint-disable-next-line unicorn/prefer-dom-node-text-content -- Preserve paragraph breaks and omit hidden styles.
      return part.innerText ?? readText(part)
    })
    .join('\n\n')
    .trim()
}

/**
 * Recover conversation membership when X supplies only reply parent IDs.
 * @param posts - Public posts captured on this page.
 * @param id - Direct post, already included separately in the preview.
 * @returns Related posts in chronological order, before applying task-specific limits.
 */
function getConversationPosts(
  posts: Map<string, ReaderPost>,
  id: string,
): Post[] {
  if (!id) {
    return []
  }

  // Cache paths for this snapshot only. Later captures may fill missing parents.
  const roots = new Map<string, string>()

  /**
   * Prefer explicit conversation IDs and stop at the first uncaptured parent.
   * @param start - Post whose reply chain should be followed.
   * @returns Common ancestor ID, or an empty string for cyclic data.
   */
  function resolveRoot(start: string) {
    const path = new Set<string>()
    let current = start

    while (!roots.has(current) && !path.has(current)) {
      path.add(current)
      const post = posts.get(current)

      if (post?.conversation || !post?.parent) {
        roots.set(current, post?.conversation ?? current)
        break
      }

      current = post.parent
    }

    const root = roots.get(current) ?? ''

    for (const key of path) {
      roots.set(key, root)
    }

    return root
  }

  const root = resolveRoot(id)
  const quote = posts.get(id)?.quote

  if (!root) {
    return []
  }

  return (
    [...posts.values()]
      .filter(
        post =>
          post.id !== id
          && post.id !== quote
          && post.text
          && resolveRoot(post.id) === root,
      )
      // Captures may arrive in reverse order. Compare decimal snowflakes without rounding.
      .sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id))
      .map(post => ({
        text: post.text,
        id: post.id,
        language: post.language || '',
      }))
  )
}

/**
 * Prefer the local dialog over the underlying timeline. Inline replies use
 * the permalink identity rather than an arbitrary preceding timeline item.
 * @param editor - Composer being activated.
 * @param posts - Public post cache for this page.
 * @param clicked - Direct reply target captured before opening a dialog.
 */
export function readContext(
  editor: HTMLElement,
  posts: Map<string, ReaderPost>,
  clicked?: HTMLElement,
) {
  const dialog = editor.closest('[role="dialog"]')
  const composer = editor.closest('[data-composer]')
  const quotedArticle = editor
    .closest('[data-compose-post-id]')
    ?.querySelector<HTMLElement>('article')
  // X omits lang on very short posts. Embedded cards have their own article.
  const composerBody = 'div[dir].whitespace-pre-wrap'
  const replyDialog =
    !!dialog && !!composer && !!editor.closest('[data-compose-post-id]')
  const route = extractPostIdFromUrl(location.href)
  const media = /\/(?:photo|video)\/\d+/.test(location.pathname)
  const articles = [
    ...(dialog ?? document).querySelectorAll<HTMLElement>('article'),
  ].filter(
    a =>
      !a.closest(
        '[data-testid="quoteTweet"],[data-slot="embedded-tweet-frame"]',
      ) && a.closest('[role="dialog"]') === dialog,
  )
  const clickedId = clicked && resolveArticlePostId(clicked, route)
  // A direct /compose/post link has no preceding timeline click.
  const composePage = /^\/compose\/(?:post|tweet)\/?$/.test(location.pathname)
  const replyId =
    composePage || dialog
      ? new URL(location.href).searchParams.get('in_reply_to')
      : null
  const target =
    replyId && /^\d+$/.test(replyId)
      ? replyId
      : dialog
        ? clickedId || (media ? route : undefined)
        : route
  const matched =
    target && articles.find(a => resolveArticlePostId(a, route) === target)
  const article = quotedArticle
    ? undefined
    : editor.closest('article')
      || matched
      || (dialog
        ? (clickedId === target ? clicked : undefined)
          || (target || replyDialog ? undefined : articles.at(-1))
        : undefined)
  const quoteSelector =
    '[data-testid="quoteTweet"],[data-slot="embedded-tweet-frame"]'
  const quoteRoot =
    quotedArticle
    ?? (article || (articles.length ? null : dialog))?.querySelector(
      quoteSelector,
    )
    ?? (replyDialog && !article && !media
      ? articles.find(
          item => item !== article && !item.closest('[data-compose-post-id]'),
        )
      : null)
  const hasQuote = !article && !!quoteRoot && (!replyDialog || !!quotedArticle)
  const preview = dialog || (composePage ? composer : null)
  const body = quotedArticle
    ? undefined
    : article
      ? (findPostBody(article)
        ?? [
          ...article.querySelectorAll(
            'div[dir] > span[id$="-text"], div[dir].text-lead.whitespace-pre-wrap',
          ),
        ].find(
          b => b.closest('article') === article && !b.closest(quoteSelector),
        ))
      : [
          ...(preview?.querySelectorAll(
            composer
              ? `${POST_BODY_SELECTOR}, ${composerBody}`
              : POST_BODY_SELECTOR,
          ) ?? []),
        ].find(
          b =>
            !b.closest(quoteSelector)
            && !b.closest('article,[contenteditable="true"]')
            && !b.closest('[data-compose-post-id]'),
        )
  const quoteOnly = hasQuote && !body
  const id = quoteOnly
    ? ''
    : (article && resolveArticlePostId(article, route)) || target || ''
  const original = posts.get(id)
  // A media viewer may contain visible replies even when the target is absent.
  const root = article || (articles.length ? null : dialog)
  const prose = readArticleText(root)
  const language =
    original?.language
    // A translated DOM body can carry the interface language.
    || (!original?.text || !body || readText(body) === original.text
      ? readPostLanguage(body)
      : '')
    || root
      ?.querySelector(
        '[data-testid="twitterArticleReadView"],[data-testid="articleBody"],[data-article-part="body"]',
      )
      ?.getAttribute('lang')
    || ''
  const text = prose || original?.text || (body && readText(body)) || ''
  const chain: Post[] = [
    {
      text,
      language: /^(?:und|zxx|q\w\w)$/i.test(language) ? '' : language,
      id,
    },
  ]
  let parent = original?.parent

  const conversation = getConversationPosts(posts, id)
  const visible = new Set(
    parent || conversation.length
      ? [...document.querySelectorAll('article')]
          .filter(
            a =>
              !a.closest(
                '[hidden],[aria-hidden="true"],[data-testid="quoteTweet"],[data-slot="embedded-tweet-frame"]',
              ),
          )
          .map(a => resolveArticlePostId(a))
      : [],
  )

  if (parent) {
    while (
      parent
      && visible.has(parent)
      && chain.length < 3
      && !chain.some(item => item.id === parent)
    ) {
      const post = posts.get(parent)

      if (!post) {
        break
      }

      chain.push({ text: post.text, language: post.language || '', id: parent })
      parent = post.parent
    }
  }

  const quotedBody =
    quoteRoot?.querySelector(`${POST_BODY_SELECTOR}, ${composerBody}`)
    || root?.querySelector('[role="link"] [data-testid="tweetText"]')
  const quoted =
    (original?.quote && posts.get(original.quote)?.text)
    || (quotedBody && readText(quotedBody))
    || ''
  const composition = editor.matches('article')
    ? 'reading'
    : quoteOnly
      ? 'quote'
      : article || body || id
        ? 'reply'
        : 'post'

  if (quoteOnly) {
    const quoteId = quoteRoot && resolveArticlePostId(quoteRoot)
    const source = quoteId ? posts.get(quoteId) : undefined

    chain[0] = {
      text: source?.text || quoted,
      id: quoteId || '',
      language: source?.language || readPostLanguage(quotedBody) || '',
    }
  }

  return {
    chain,
    quoted: quoteOnly ? '' : quoted,
    // Keep the summary bounded while allowing explicit selection of older visible replies.
    thread: conversation.slice(-40),
    custom: [
      ...chain,
      ...conversation.filter(
        post =>
          visible.has(post.id) && !chain.some(item => item.id === post.id),
      ),
    ],
    composition,
  }
}
/**
 * Keep the browser editing transaction and React input events intact.
 * @param editor - Still-connected native editor.
 * @param value - Plain text to insert.
 * @param range - Optional user-selected fragment.
 */
export function replaceDraft(
  editor: HTMLElement,
  value: string,
  range?: Range | { start: number; end: number },
) {
  if (
    !editor.isConnected
    || !value
    || (range
      && 'commonAncestorContainer' in range
      && !editor.contains(range.commonAncestorContainer))
  ) {
    return false
  }

  try {
    editor.focus()

    if (isTextArea(editor)) {
      if (range && !('start' in range)) {
        return false
      }

      // Native insertText dispatches input for React and preserves browser undo.
      editor.setSelectionRange(
        range?.start ?? 0,
        range?.end ?? editor.value.length,
      )

      return document.execCommand('insertText', false, value)
    }

    if (range && 'start' in range) {
      return false
    }

    const selection = window.getSelection()
    const target = range ?? document.createRange()

    if (!range) {
      target.selectNodeContents(editor)
    }

    selection?.removeAllRanges()
    selection?.addRange(target)

    return (
      document.execCommand('insertText', false, value)
      && readDraft(editor).includes(value)
    )
  } catch {
    return false
  }
}
/**
 * Mount a separate closed shadow root for each live public composer.
 * @param ctx - Content script lifetime.
 * @param posts - Page-local original post cache.
 * @param getHandle - Active account identity already captured by the extension.
 * @param enabled - Shared reader subscription switch.
 * @returns Live availability and the guarded post preview launcher.
 */
export function observeEditors(
  ctx: ContentScriptContext,
  posts: Map<string, ReaderPost>,
  getHandle: () => string | undefined,
  enabled: ReturnType<typeof shallowRef<boolean>>,
) {
  const mounted = new Map<HTMLElement, ReturnType<typeof mount>>()
  const settings = shallowRef<Settings>()
  // Thread entries share a single action row even when several fields exist.
  const activeEditors = new WeakMap<Element, HTMLElement>()
  let savedDefaults = ''
  let clicked: HTMLElement | undefined
  let menuTarget: HTMLElement | undefined
  let menuButton: HTMLButtonElement | undefined
  let reading:
    | { article: HTMLElement; id?: string; handle: string; dispose: () => void }
    | undefined
  let frame = 0
  let observer: MutationObserver | undefined

  function schedule() {
    if (!ctx.isInvalid && !frame && enabled.value) {
      frame = requestAnimationFrame(scan)
    }
  }

  function clear() {
    menuButton?.remove()
    menuTarget = undefined
    reading?.dispose()
    reading = undefined

    if (frame) {
      cancelAnimationFrame(frame)
    }

    frame = 0

    for (const entry of mounted.values()) {
      entry.dispose()
    }

    mounted.clear()
  }

  /**
   * Resolve the active account again when a post action is invoked.
   */
  function getActiveHandle() {
    return (
      getHandle()
      || document
        .querySelector('a[data-testid="AppTabBar_Profile_Link"]')
        ?.getAttribute('href')
        ?.slice(1)
      || ''
    ).toLowerCase()
  }

  /**
   * Exclude private conversations from both AI entry points.
   */
  function isPrivatePage() {
    return /^\/(?:i\/)?(?:chat|messages)(?:\/|$)/.test(location.pathname)
  }

  /**
   * Open the chosen preview only for the original, still connected public post.
   * @param article - Post owning the activated control.
   * @param id - Post identity captured during rendering.
   * @param mode - Initial task in the shared assistant.
   * @param event - Native activation.
   */
  function openAssistant(
    article: Element,
    id: string | undefined,
    mode: 'translate' | 'summary',
    event: Pick<Event, 'isTrusted'>,
  ) {
    const config = settings.value

    if (
      !event.isTrusted
      || ctx.isInvalid
      || !config?.enabled
      || isPrivatePage()
      || !(article instanceof HTMLElement)
      || !article.isConnected
      || article.closest('[data-testid="DMDrawer"]')
      || resolveArticlePostId(article, extractPostIdFromUrl(location.href))
        !== id
    ) {
      return
    }

    const handle = getActiveHandle()

    reading?.dispose()
    const host = document.createElement('x-toolkit-ai-reader')

    document.body.append(host)
    const { dispose } = mount(
      host,
      article,
      config,
      handle,
      undefined,
      () => {
        reading?.dispose()
        reading = undefined
      },
      mode,
    )

    reading = { article, id, handle, dispose }
  }

  // Keep read-only actions available even when the post cannot be replied to.
  function mountMenu() {
    const article = menuTarget
    const menu = document.querySelector('[role="menu"]')

    if (!article?.isConnected || !menu || menuButton?.isConnected) {
      return
    }

    const id = resolveArticlePostId(
      article,
      extractPostIdFromUrl(location.href),
    )
    const button = document.createElement('button')

    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.textContent = `✦ ${label('translate')} · ${label('summary')}`
    button.style.cssText =
      'display:block;width:100%;max-width:320px;padding:12px 16px;text-align:start;background:transparent;color:inherit;font:inherit;cursor:pointer;border:0'
    button.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      closePostMenu(button)

      openAssistant(article, id, 'translate', event)
    })
    menu.append(button)
    menuButton = button
    menuTarget = undefined
  }

  /**
   * Bind one assistant instance to a public composer or reading preview.
   * @param host - Extension-owned shadow host.
   * @param editor - Original editor or article.
   * @param config - Current AI configuration.
   * @param handle - Active account when mounted.
   * @param target - Original post associated with a reply dialog.
   * @param onClose - Dismissal callback for read-only previews.
   * @param initialMode - Reading task selected by the user.
   * @returns The instance lifecycle and reply commands for this host.
   */
  function mount(
    host: HTMLElement,
    editor: HTMLElement,
    config: Settings,
    handle: string,
    target?: HTMLElement,
    onClose?: () => void,
    initialMode?: 'translate' | 'summary',
  ) {
    const root = host.attachShadow({ mode: 'closed' })
    // Each closed root needs the extension theme and shadcn-vue utilities.
    const theme = document.createElement('link')

    theme.rel = 'stylesheet'
    theme.href = browser.runtime.getURL('/content-scripts/content.css')
    const style = document.createElement('style')

    style.textContent = css
    const container = document.createElement('div')

    root.append(theme, style, container)
    const app = createApp(Assistant, {
      editor,
      settings: config,
      handle,
      readOnly: !!onClose,
      initialMode,
      /**
       * Preserve the current editor only for its own successful preference update.
       * @param value - Expected configuration after applying the edited defaults.
       * @param revision - Version read with the editor's target account.
       * @returns Whether the background accepted the preferences.
       */
      async persistDefaults(value: Settings, revision: string) {
        savedDefaults = JSON.stringify(value)
        const preferences =
          value.accounts.find(item => item.account === handle)?.preferences
          ?? value.defaults
        const saved = await browser.runtime
          .sendMessage({
            type: 'save-ai-defaults',
            account: handle,
            preferences,
            revision,
          })
          .catch(() => false)

        if (saved !== true) {
          savedDefaults = ''
        }

        return saved === true
      },
      onClose,
      readContext: () => readContext(editor, posts, target),
    })

    // X can place a narrow reply toolbar inside a wide desktop window.
    const toolbar = host.parentElement
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        host.toggleAttribute('compact', entry.contentRect.width < 420)
      }
    })

    if (!onClose && toolbar) {
      observer.observe(toolbar)
    }

    const instance = app.mount(container)

    return {
      host,
      identity: handle,
      /**
       * Keep reply detection tied to the original dialog target.
       * @returns Whether this public composer is currently replying to a post.
       */
      isReply() {
        return (
          !onClose && readContext(editor, posts, target).composition === 'reply'
        )
      },
      /**
       * Open the component without exposing the closed shadow root to X.
       */
      openReply() {
        if (
          'openReply' in instance
          && typeof instance.openReply === 'function'
        ) {
          instance.openReply()
        }
      },
      /**
       * Release the observer, application and host together.
       */
      dispose() {
        observer.disconnect()
        app.unmount()
        host.remove()
      },
    }
  }

  function scan() {
    frame = 0
    const config = settings.value

    if (!config?.enabled) {
      return
    }

    const handle = getActiveHandle()
    const privatePage = isPrivatePage()

    if (
      reading
      && (privatePage
        || reading.handle !== handle
        || !reading.article.isConnected
        || resolveArticlePostId(
          reading.article,
          extractPostIdFromUrl(location.href),
        ) !== reading.id)
    ) {
      reading.dispose()
      reading = undefined
    }

    if (!privatePage && menuTarget) {
      mountMenu()
    }

    const editors = privatePage
      ? []
      : [...document.querySelectorAll<HTMLElement>(EDITORS)].filter(
          el =>
            !el.closest('[data-testid*="dmComposer"],[data-testid="DMDrawer"]'),
        )

    for (const [editor, entry] of mounted) {
      if (
        !editors.includes(editor)
        || !entry.host.isConnected
        || entry.identity !== handle
        || entry.host.parentElement !== findToolbar(editor)
      ) {
        entry.dispose()
        mounted.delete(editor)
      }
    }

    for (const editor of editors) {
      const composer = editor.closest('[data-composer]')

      if (composer) {
        const active = activeEditors.get(composer)

        if (
          !active
          || !editors.includes(active)
          || document.activeElement === editor
        ) {
          activeEditors.set(composer, editor)
        }
      }
    }

    for (const editor of editors) {
      const composer = editor.closest('[data-composer]')
      const display =
        composer && activeEditors.get(composer) !== editor
          ? 'none'
          : 'inline-flex'
      const existing = mounted.get(editor)

      if (existing) {
        if (existing.host.style.display !== display) {
          existing.host.style.display = display
        }

        continue
      }

      const toolbar = findToolbar(editor)

      if (!toolbar) {
        continue
      }

      const host = document.createElement('x-toolkit-ai')

      host.style.cssText = 'flex-shrink:0;align-self:center;'
      host.style.display = display
      toolbar.prepend(host)
      mounted.set(
        editor,
        mount(
          host,
          editor,
          config,
          handle,
          editor.closest('[role="dialog"]') ? clicked : undefined,
        ),
      )

      if (editor.closest('[role="dialog"]')) {
        clicked = undefined
      }
    }
  }

  function update(value?: Settings) {
    // Saving defaults from a live editor must preserve its undo and candidate history.
    const ownUpdate = savedDefaults && savedDefaults === JSON.stringify(value)

    savedDefaults = ''

    if (ownUpdate && value) {
      settings.value = resolveSettings(value)

      return
    }

    observer?.disconnect()
    clear()
    settings.value = value ? resolveSettings(value) : undefined
    enabled.value = !!value?.enabled

    if (enabled.value) {
      observer ??= new MutationObserver(schedule)
      observer.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [
          'contenteditable',
          'data-testid',
          'data-composer',
          'data-compose-post-id',
        ],
      })
      schedule()
    }
  }

  const change = (
    changes: Record<string, { newValue?: unknown }>,
    area: string,
  ) => {
    if (!ctx.isInvalid && area === 'local' && changes['aiSettings']) {
      update(changes['aiSettings'].newValue as Settings)
    }
  }

  browser.storage.onChanged.addListener(change)
  browser.storage.local
    .get('aiSettings')
    .then(data => {
      if (!ctx.isInvalid && !settings.value) {
        update(data['aiSettings'] as Settings)
      }
    })
    .catch(() => {})
  ctx.addEventListener(document, 'focusin', event => {
    if (
      enabled.value
      && event.target instanceof HTMLElement
      && event.target.matches(EDITORS)
    ) {
      const composer = event.target.closest('[data-composer]')

      if (composer) {
        activeEditors.set(composer, event.target)
        schedule()
      }
    }
  })
  ctx.addEventListener(
    document,
    'click',
    (event: MouseEvent) => {
      if (!enabled.value || !(event.target instanceof Element)) {
        return
      }

      menuTarget =
        (findMenuArticle(event.target) as HTMLElement | null) ?? undefined

      if (menuTarget) {
        schedule()
      }

      const button = event.target.closest(
        '[data-testid="reply"],[data-engagement-action="reply"]',
      )

      if (button) {
        clicked = button.closest('article') ?? undefined
      } else if (!event.target.closest('[role="dialog"]')) {
        clicked = undefined
      }
    },
    { capture: true },
  )
  ctx.addEventListener(window, 'wxt:locationchange', () => {
    clear()

    if (!location.pathname.includes('/compose/')) {
      clicked = undefined
    }

    schedule()
  })
  ctx.onInvalidated(() => {
    stopExtensionListener(() =>
      browser.storage.onChanged.removeListener(change),
    )
    observer?.disconnect()
    clear()
  })

  /**
   * Only offer commands with a usable model on public routes.
   * @returns Whether a reading session can select a model.
   */
  function canRead() {
    return (
      enabled.value
      && !isPrivatePage()
      && !!getModels(settings.value?.providers ?? []).length
    )
  }

  return {
    openAssistant,
    enabled,
    /**
     * Resolve a single visible public reply composer for the active account.
     * @returns A guarded action scoped to the same toolbar and editor.
     */
    getReplyAction() {
      if (!canRead()) {
        return
      }

      const entries = [...mounted].filter(
        ([editor, entry]) =>
          entry.identity === getActiveHandle()
          && entry.host.isConnected
          && entry.host.getClientRects().length
          && editor.getClientRects().length
          && entry.isReply(),
      )
      const selected = entries.length === 1 ? entries[0] : undefined

      if (selected) {
        const [editor, entry] = selected

        return () => {
          if (
            mounted.get(editor) === entry
            && entry.host.isConnected
            && editor.isConnected
            && entry.identity === getActiveHandle()
            && canRead()
            && entry.isReply()
          ) {
            entry.openReply()
          }
        }
      }
    },
    canRead,
  }
}
