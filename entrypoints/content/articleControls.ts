import { createApp, h, watchEffect } from 'vue'
import { i18n } from '#i18n'
import { DEFAULT_DOWNLOAD_BUTTON_POSITION } from '~/features/preferences/constants'
import {
  downloadButtonPositionSetting,
  toolbarButtonSetting,
} from '~/features/preferences/utils/downloadPreferences'
import {
  normalizeDownloadButtonPosition,
  normalizeUseNewUi,
} from '~/features/preferences/utils/preferences'
import { stopExtensionListener } from '~/utils/extension/context'
import { logger } from '~/utils/logger'
import { isQuotedContent } from './articleMedia'
import InlineDownloadButton from './InlineDownloadButton.vue'
import { createDisposableShadowRootUi } from './shadowUi'
import ToolbarDownloadButton from './ToolbarDownloadButton.vue'
import type { ContentScriptContext } from '#imports'
import type { DownloadButtonPosition } from '~/features/preferences/types'
import type { createPageMedia } from './pageMedia'

const log = logger.withTag('content')

/**
 * Shadow host shared by the inline and toolbar download controls.
 */
const BUTTON_HOST = 'x-toolkit-download-button'

/**
 * Only the outer timeline article owns the control, even when nested articles
 * resolve to the same photo and action row.
 *
 * @param article - Timeline element being scanned or awaiting a mount.
 * @returns Whether the article has room for a new download control.
 */
function canMountButton(article: Element) {
  return (
    !article.parentElement?.closest('article')
    && !article.querySelector(BUTTON_HOST)
  )
}

/**
 * Keep each control attached to its original article, post and native anchor.
 *
 * @param ctx - WXT context that owns the injected controls and their cleanup.
 * @param pageMedia - Page snapshot and article lookup operations used during scans.
 * @param open - Opens the download panel for the selected post.
 */
export async function observeArticleControls(
  ctx: ContentScriptContext,
  pageMedia: Pick<
    ReturnType<typeof createPageMedia>,
    'snapshot' | 'observe' | 'scan' | 'resolveArticleEntryId'
  >,
  open: (postId?: string) => void,
) {
  const controlByArticle = new Map<
    Element,
    {
      /**
       * Post identifier currently associated with an article control.
       */
      id: string
      /**
       * Native element used as the control's placement anchor.
       */
      anchor: Element
      /**
       * Exact shadow host inserted by this content script.
       */
      host: Element
      /**
       * Unmounts the inline control and releases its shadow-UI resources.
       */
      remove: () => void
    }
  >()
  // Consult the latest scan even when shadow styles finish loading asynchronously.
  let eligible = new Set<Element>()
  const pendingArticles = new Set<Element>()
  let isToolbarButtonEnabled = false
  let downloadButtonPosition: DownloadButtonPosition =
    DEFAULT_DOWNLOAD_BUTTON_POSITION
  let uiVersion = 0

  /**
   * Replaces controls after a layout change and invalidates pending mounts.
   */
  function remountControls() {
    uiVersion++

    for (const control of controlByArticle.values()) {
      control.remove()
    }

    controlByArticle.clear()
    pageMedia.scan()
  }

  let hasToolbarSettingChanged = false
  let hasPositionChanged = false
  const stopToolbarWatcher = toolbarButtonSetting.watch(value => {
    hasToolbarSettingChanged = true
    const nextToolbarButtonEnabled = normalizeUseNewUi(value)

    if (nextToolbarButtonEnabled === isToolbarButtonEnabled || ctx.isInvalid) {
      return
    }

    isToolbarButtonEnabled = nextToolbarButtonEnabled
    remountControls()
  })
  const stopPositionWatcher = downloadButtonPositionSetting.watch(value => {
    hasPositionChanged = true
    const nextPosition = normalizeDownloadButtonPosition(value)

    if (nextPosition === downloadButtonPosition || ctx.isInvalid) {
      return
    }

    downloadButtonPosition = nextPosition

    if (isToolbarButtonEnabled) {
      remountControls()
    }
  })

  ctx.onInvalidated(() => stopExtensionListener(stopToolbarWatcher))
  ctx.onInvalidated(() => stopExtensionListener(stopPositionWatcher))

  await Promise.all([
    toolbarButtonSetting
      .getValue()
      .then(value => {
        if (!hasToolbarSettingChanged) {
          isToolbarButtonEnabled = normalizeUseNewUi(value)
        }
      })
      .catch(error => {
        log.warn('Could not read the post UI setting', error)
      }),
    downloadButtonPositionSetting
      .getValue()
      .then(value => {
        if (!hasPositionChanged) {
          downloadButtonPosition = normalizeDownloadButtonPosition(value)
        }
      })
      .catch(error => {
        log.warn('Could not read the download button position', error)
      }),
  ])

  if (ctx.isInvalid) {
    return
  }

  /**
   * Finds the native post action row used as the download control's anchor.
   *
   * @param article - Post element containing the native action buttons.
   */
  function findActionRow(article: Element) {
    return article
      .querySelector(
        '[data-testid="reply"], [data-testid="retweet"], [data-testid="like"], [data-engagement-action="reply"], [data-engagement-action="retweet"], [data-engagement-action="like"]',
      )
      ?.closest('[role="group"]')
  }

  /**
   * Finds a sibling slot immediately before the owning post's More control.
   * Walk past column wrappers so the injected icon shares a horizontal row.
   *
   * @param article - Post whose own menu should anchor the control.
   */
  function findHeaderAnchor(article: Element) {
    for (const menu of article.querySelectorAll(
      '[data-testid="caret"], [data-slot="xds-menu-trigger"]:has(use[href="#icon-more-dots-hor"])',
    )) {
      if (menu.closest('article') !== article || isQuotedContent(menu)) {
        continue
      }

      let anchor = menu.closest('button, [role="button"]') ?? menu

      while (anchor.parentElement && anchor.parentElement !== article) {
        const parent = anchor.parentElement
        const style = getComputedStyle(parent)

        if (
          (style.display === 'flex' || style.display === 'inline-flex')
          && style.flexDirection === 'row'
        ) {
          return anchor
        }

        anchor = parent
      }
    }
  }

  /**
   * Resolves the selected placement, falling back while a header is unavailable.
   *
   * @param article - Post element to search for the preferred anchor.
   */
  function resolveButtonPlacement(article: Element): {
    anchor: Element
    append: 'before' | 'after' | 'last'
  } {
    if (isToolbarButtonEnabled && downloadButtonPosition === 'postHeader') {
      const headerAnchor = findHeaderAnchor(article)

      if (headerAnchor) {
        return {
          anchor: headerAnchor,
          append: 'before',
        }
      }
    }

    const actionRow = findActionRow(article)

    return {
      anchor: actionRow ?? article,
      append: actionRow && !isToolbarButtonEnabled ? 'after' : 'last',
    }
  }

  /**
   * Creates at most one pending inline control for an article and verifies it before mounting.
   * Detached or repurposed articles discard the control; failures are logged and cleaned up.
   *
   * @param article - Timeline article that should receive the download control.
   * @param postId - Post identifier associated with the article when mounting begins.
   * @returns A promise resolving after the mount attempt and pending-state cleanup.
   */
  async function mountButton(article: Element, postId: string) {
    if (pendingArticles.has(article)) {
      return
    }

    pendingArticles.add(article)
    const version = uiVersion
    let removeButton: (() => void) | undefined
    let needsRescan = false

    try {
      const placement = resolveButtonPlacement(article)
      const button = await createDisposableShadowRootUi(ctx, {
        name: BUTTON_HOST,
        position: 'inline',
        ...placement,
        isolateEvents: ['click', 'dblclick', 'keydown', 'keyup', 'keypress'],
        // WXT resets the host with `all: initial !important`; keep the icon a fixed flex item.
        css: isToolbarButtonEnabled
          ? `:host { display: inline-flex !important; align-items: center !important; flex-shrink: 0 !important;${placement.append === 'before' ? ' margin-inline-end: 8px !important;' : ''} } body { background: transparent; }`
          : undefined,
        /**
         * Mounts an inline download button inside its localized shadow container.
         *
         * @param container - Element provided by the shadow UI beside the post actions.
         * @returns The mounted Vue application for later teardown.
         */
        onMount(container) {
          const app = createApp({
            /**
             * Keeps the shadow container's language in sync with the extension.
             */
            setup() {
              watchEffect(() => {
                container.lang = i18n.t('extension.language')
              })
            },
            /**
             * Renders the inline button using the latest captured data for its post.
             *
             * @returns The inline-button virtual node with its panel-opening handler.
             */
            render() {
              return h(
                isToolbarButtonEnabled
                  ? ToolbarDownloadButton
                  : InlineDownloadButton,
                {
                  post: pageMedia.snapshot.value.posts.find(
                    post => post.id === postId,
                  ),
                  /**
                   * Opens the panel for this post when captured data exists, or shows all media otherwise.
                   */
                  onOpen() {
                    return open(
                      pageMedia.snapshot.value.posts.some(
                        post => post.id === postId,
                      )
                        ? postId
                        : undefined,
                    )
                  },
                },
              )
            },
          })

          app.mount(container)

          return app
        },
        /**
         * Unmounts the Vue application when its shadow UI is removed.
         *
         * @param app - Mounted application, if mounting completed successfully.
         */
        onRemove: app => app?.unmount(),
      })

      removeButton = () => button.remove()
      needsRescan =
        !ctx.isInvalid
        && article.isConnected
        && (resolveButtonPlacement(article).anchor !== placement.anchor
          || pageMedia.resolveArticleEntryId(article) !== postId)

      if (
        ctx.isInvalid
        || !eligible.has(article)
        || version !== uiVersion
        || !article.isConnected
        || needsRescan
        // Another instance may have inserted its host while WXT loaded the styles.
        || !canMountButton(article)
      ) {
        removeButton()

        return
      }

      button.mount()
      controlByArticle.set(article, {
        id: postId,
        anchor: placement.anchor,
        host: button.shadowHost,
        remove: removeButton,
      })
    } catch (error) {
      removeButton?.()
      log.warn('Could not mount an inline button', error)
    } finally {
      pendingArticles.delete(article)

      if ((version !== uiVersion || needsRescan) && !ctx.isInvalid) {
        pageMedia.scan()
      }
    }
  }

  pageMedia.observe(articles => {
    eligible = new Set(articles)

    for (const [article, control] of controlByArticle) {
      if (
        !eligible.has(article)
        || !article.isConnected
        || article.parentElement?.closest('article')
        || pageMedia.resolveArticleEntryId(article) !== control.id
        || control.anchor !== resolveButtonPlacement(article).anchor
        || article.querySelector(BUTTON_HOST) !== control.host
      ) {
        control.remove()
        controlByArticle.delete(article)
      }
    }

    for (const article of articles) {
      if (controlByArticle.has(article) || !canMountButton(article)) {
        continue
      }

      const postId = pageMedia.resolveArticleEntryId(article)

      if (!postId) {
        continue
      }

      if (
        pageMedia.snapshot.value.posts.some(post => post.id === postId)
        || [
          ...article.querySelectorAll('video, [data-testid="videoPlayer"]'),
        ].some(player => !isQuotedContent(player))
      ) {
        mountButton(article, postId)
      }
    }
  })
  ctx.onInvalidated(() => {
    // Each UI removes itself through its own invalidation callback.
    controlByArticle.clear()
  })
}
