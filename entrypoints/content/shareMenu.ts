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
import type { ContentScriptContext } from '#imports'
import type { ShareLinks } from '~/features/sharing/links'
import type { createPageMedia } from './pageMedia'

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
 * Wait for X to render its menu on the shared DOM scan. Keep one action for
 * the current trigger and discard it when X recycles the article or menu.
 * @param ctx - Content script event and cleanup lifetime.
 * @param page - Existing batched timeline observer.
 * @returns The selected post's formats while the dialog is open.
 */
export function observeShareMenu(
  ctx: ContentScriptContext,
  page: Pick<ReturnType<typeof createPageMedia>, 'observe'>,
) {
  const selected = shallowRef<ShareLinks>()
  let pending: (() => void) | undefined
  let item: HTMLButtonElement | undefined

  function reset() {
    pending = undefined
    item?.remove()
    item = undefined
  }

  /**
   * Keep the clipboard UI in the extension shadow root. The light DOM
   * action can only request the chooser for the original post.
   * @param menu - X menu owned by the selected trigger.
   * @param trigger - Focus target after the menu closes.
   * @param article - Article to recheck in case X recycled the row.
   * @param links - Formats derived when More was activated.
   */
  function mountItem(
    menu: Element,
    trigger: HTMLElement,
    article: Element,
    links: ShareLinks,
  ) {
    const button = document.createElement('button')

    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.setAttribute('aria-haspopup', 'dialog')
    button.textContent = i18n.t('sharing.title')
    button.style.cssText =
      'display:block;width:100%;border:0;padding:12px 16px;background:transparent;color:inherit;text-align:start;font:inherit;cursor:pointer'
    button.addEventListener('click', event => {
      event.stopPropagation()
      event.preventDefault()

      if (
        !event.isTrusted
        || item !== button
        || !button.isConnected
        || !trigger.isConnected
        || !article.contains(trigger)
        || readShareLinks(article)?.clean !== links.clean
      ) {
        return
      }

      closePostMenu(button)
      reset()
      trigger.focus({ preventScroll: true })
      selected.value = links
    })

    menu.append(button)
    item = button
  }

  ctx.addEventListener(
    document,
    'click',
    (event: MouseEvent) => {
      if (
        !event.isTrusted
        || !(event.target instanceof Element)
        || item?.contains(event.target)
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
        mountItem(menu, trigger, article, links)
      }

      // The redesigned menu can already be open on pointer down.
      if (trigger.getAttribute('aria-expanded') === 'true') {
        pending()
      }
    },
    { capture: true },
  )

  page.observe(() => {
    if (item && !item.isConnected) {
      reset()
    }

    pending?.()
  })
  ctx.addEventListener(window, 'wxt:locationchange', () => {
    reset()
    selected.value = undefined
  })
  ctx.onInvalidated(reset)

  return selected
}
