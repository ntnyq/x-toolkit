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
 * @returns Link formats and the optional card snapshot until dismissal.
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

        const source = card
          ? createCardSource(
              article,
              links.clean.split('/').at(-1)!,
              posts,
              page.findReaderMedia,
            )
          : undefined

        closePostMenu(button)
        reset()
        trigger.focus({ preventScroll: true })
        selected.value = source ? { ...links, card: source } : links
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

  return selected
}
