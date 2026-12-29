import { shallowRef } from 'vue'
import { i18n } from '#i18n'
import { buildShareLinks } from '~/features/sharing/links'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import {
  closePostMenu,
  findMenuArticle,
  POST_MENU_SELECTOR,
  resolveArticlePermalink,
} from './articleMedia'
import { createCardSource } from './postCard'
import type { ContentScriptContext } from '#imports'
import type { ReaderPost } from '~/features/reader/posts'
import type { ShareLinks } from '~/features/sharing/links'
import type { createPageMedia } from './pageMedia'
import type { CardSource } from './postCard'

/**
 * Resolve only the selected article's own permalink, including text-only posts.
 * @param article - Article containing the activated More button.
 * @returns Clipboard choices for a supported post.
 */
export function readShareLinks(article: Element) {
  const post = resolveArticlePermalink(
    article,
    extractPostIdFromUrl(location.href),
  )

  if (post) {
    const author = /^\/(\w+)\/status(?:es)?\//.exec(
      new URL(post.href).pathname,
    )?.[1]

    return buildShareLinks(post.id, author)
  }
}

/**
 * Wait for X to render its menu on the shared DOM scan. Keep both actions for
 * the current trigger and discard them when X recycles the article or menu.
 * @param ctx - Content script event and cleanup lifetime.
 * @param page - Existing batched timeline observer.
 * @param posts - Existing reader data when enabled.
 * @returns Shared selection and the post bar action for opening a card.
 */
export function observeShareMenu(
  ctx: ContentScriptContext,
  page: Pick<ReturnType<typeof createPageMedia>, 'observe'>
    & Partial<Pick<ReturnType<typeof createPageMedia>, 'findReaderMedia'>>,
  posts?: Map<string, ReaderPost>,
) {
  const selected = shallowRef<ShareLinks & { card?: CardSource }>()
  let pending: (() => void) | undefined
  const items = new Set<HTMLButtonElement>()

  function reset() {
    pending = undefined

    for (const item of items) {
      item.remove()
    }

    items.clear()
  }

  /**
   * Snapshot only after the user chooses a card, using the same source for both entry points.
   *
   * @param article - Owning post on the current timeline.
   * @param links - Verified links for that post.
   * @param id - Original ID from the bar, or the post selected in the native menu.
   */
  function selectCard(
    article: Element,
    links: ShareLinks,
    id = extractPostIdFromUrl(links.clean),
  ) {
    if (id) {
      selected.value = {
        ...links,
        card: createCardSource(article, id, posts, page.findReaderMedia),
      }
    }
  }

  /**
   * Recheck the permalink because X can reuse a post node between scans.
   *
   * @param article - Article owning the action bar.
   * @param id - Post identifier captured when the bar was rendered.
   * @param event - Native click from the bar or overflow menu.
   * @returns Links only while the article still owns the original post.
   */
  function getBarLinks(
    article: Element,
    id: string,
    event: Pick<MouseEvent, 'isTrusted'>,
  ) {
    if (
      !event.isTrusted
      || ctx.isInvalid
      || !article.isConnected
      || article.parentElement?.closest('article')
    ) {
      return
    }

    const links = readShareLinks(article)

    if (links && extractPostIdFromUrl(links.clean) === id) {
      return links
    }
  }

  /**
   * Keep both dialogs in the extension shadow root. The light DOM
   * action can only request the chooser for the original post.
   * @param menu - X menu owned by the selected trigger.
   * @param trigger - Focus target after the menu closes.
   * @param article - Article to recheck in case X recycled the row.
   * @param links - Formats derived when More was activated.
   */
  function mountItems(
    menu: Element,
    trigger: HTMLElement,
    article: Element,
    links: ShareLinks,
  ) {
    for (const card of [false, true]) {
      const button = document.createElement('button')

      button.type = 'button'
      button.setAttribute('role', 'menuitem')
      button.setAttribute('aria-haspopup', 'dialog')
      button.textContent = card
        ? i18n.t('postCard.title')
        : i18n.t('sharing.title')
      button.style.cssText =
        'display:block;width:100%;border:0;padding:12px 16px;background:transparent;color:inherit;text-align:start;font:inherit;cursor:pointer'
      button.addEventListener('click', event => {
        event.stopPropagation()
        event.preventDefault()

        if (
          !event.isTrusted
          || !items.has(button)
          || !button.isConnected
          || !trigger.isConnected
          || !article.contains(trigger)
          || readShareLinks(article)?.clean !== links.clean
        ) {
          return
        }

        if (card) {
          selectCard(article, links)
        } else {
          selected.value = links
        }

        closePostMenu(button)
        reset()
        trigger.focus({ preventScroll: true })
      })

      menu.append(button)
      items.add(button)
    }
  }

  ctx.addEventListener(
    document,
    'click',
    (event: MouseEvent) => {
      if (
        !event.isTrusted
        || !(event.target instanceof Element)
        || items.has(event.target as HTMLButtonElement)
      ) {
        return
      }

      reset()
      const trigger = event.target.closest<HTMLElement>(POST_MENU_SELECTOR)
      const article = trigger && findMenuArticle(trigger)

      if (!trigger || !article || article.parentElement?.closest('article')) {
        return
      }

      const links = readShareLinks(article)

      if (!links) {
        return
      }

      // Classic menus lack an explicit trigger ID. Only accept a newly opened
      // menu during the first second after a deliberate More click.
      const previous = new Set(document.querySelectorAll('[role="menu"]'))
      const expires = Date.now() + 1000

      pending = () => {
        if (
          !article.isConnected
          || !trigger.isConnected
          || Date.now() > expires
        ) {
          reset()

          return
        }

        const menu = [...document.querySelectorAll('[role="menu"]')].find(
          node => {
            const owner = node.getAttribute('aria-labelledby')

            return owner && trigger.id
              ? owner === trigger.id
              : !previous.has(node)
          },
        )

        if (!menu) {
          return
        }

        pending = undefined
        mountItems(menu, trigger, article, links)
      }

      // The redesigned menu can already be open on pointer down.
      if (trigger.getAttribute('aria-expanded') === 'true') {
        pending()
      }
    },
    { capture: true },
  )

  page.observe(() => {
    if ([...items].some(item => !item.isConnected)) {
      reset()
    }

    pending?.()
  })
  ctx.addEventListener(window, 'wxt:locationchange', event => {
    // The Navigation API also announces downloads from the local preview.
    if (event.newUrl?.protocol === 'blob:') {
      return
    }

    reset()
    selected.value = undefined
  })
  ctx.onInvalidated(reset)

  return {
    selected,
    /**
     * Open the card editor from a verified bar action.
     * @param article - Outer timeline article.
     * @param id - Post identity at render time.
     * @param event - Native user activation.
     */
    openCard(
      article: Element,
      id: string,
      event: Pick<MouseEvent, 'isTrusted'>,
    ) {
      const links = getBarLinks(article, id, event)

      if (links) {
        reset()
        selectCard(article, links, id)
      }
    },
    /**
     * Choose a format or copy immediately, falling back to the manual chooser.
     * @param article - Outer timeline article.
     * @param id - Post identity at render time.
     * @param event - Native user activation.
     * @param format - Omit to open the link chooser.
     * @returns Whether the direct clipboard write succeeded.
     */
    async shareLink(
      article: Element,
      id: string,
      event: Pick<MouseEvent, 'isTrusted'>,
      format?: keyof ShareLinks,
    ) {
      const links = getBarLinks(article, id, event)

      if (!links) {
        return false
      }

      reset()

      if (format) {
        try {
          await navigator.clipboard.writeText(links[format])

          return true
        } catch {
          if (!getBarLinks(article, id, event) || selected.value) {
            return false
          }
        }
      }

      selected.value = links

      return false
    },
  }
}
