import { createApp, h, shallowReactive, watch, watchEffect } from 'vue'
import { i18n } from '#i18n'
import { DEFAULT_DOWNLOAD_BUTTON_POSITION } from '~/features/preferences/constants/download'
import {
  downloadButtonPositionSetting,
  toolbarButtonSetting,
} from '~/features/preferences/utils/downloadPreferences'
import { postBarSetting } from '~/features/preferences/utils/postBarPreferences'
import {
  normalizeDownloadButtonPosition,
  normalizeUseNewUi,
} from '~/features/preferences/utils/preferences'
import { normalizePostBarPreferences } from '~/schemas/preference/postBar'
import { stopExtensionListener } from '~/utils/extension/context'
import { logger } from '~/utils/logger'
import { isPostId } from '~/utils/video/identity'
import {
  isQuotedContent,
  POST_MENU_SELECTOR,
  resolveArticlePostId,
} from './articleMedia'
import InlineDownloadButton from './InlineDownloadButton.vue'
import { createDisposableShadowRootUi } from './shadowUi'
import ToolbarDownloadButton from './ToolbarDownloadButton.vue'
import type { ContentScriptContext } from '#imports'
import type { EditorController } from '~/features/ai'
import type { DownloadButtonPosition } from '~/features/preferences'
import type { createPageMedia } from './pageMedia'
import type { observeReader } from './reader'
import type { observeReading } from './reading'
import type { observeShareMenu } from './shareMenu'

const log = logger.withTag('content')

/**
 * Default post bar host exposed for custom styles.
 */
const BUTTON_HOST = 'x-toolkit-download-button'

/**
 * Only the outer timeline article owns the control, even when nested articles
 * resolve to the same photo and action row.
 *
 * @param article - Timeline element being scanned or awaiting a mount.
 * @param hostName - Shadow element reserved for this placement.
 * @returns Whether the article has room for a new download control.
 */
function canMountButton(article: Element, hostName: string) {
  return (
    !article.parentElement?.closest('article')
    && !article.querySelector(hostName)
  )
}

/**
 * Keep the 32px header target centered within the native button’s margin box.
 *
 * @param anchor - Grok or More button or its wrapper in the horizontal header row.
 * @returns Shadow host declarations shared by both header icons.
 */
function getHeaderIconStyle(anchor: Element) {
  const style = getComputedStyle(anchor)
  const gap = anchor.parentElement
    ? Number(
        getComputedStyle(anchor.parentElement).columnGap?.replace(/px$/, ''),
      )
    : 0

  // The classic timeline uses a 20px button. The redesigned header fits
  // a 32px button into 16px with negative margins. Ignore hidden anchors.
  const height = anchor.getBoundingClientRect().height
  const outerHeight =
    height
    + (Number(style.marginBlockStart.replace(/px$/, '')) || 0)
    + (Number(style.marginBlockEnd.replace(/px$/, '')) || 0)
  const margin =
    height > 0 ? Math.max(-8, Math.min(0, (outerHeight - 32) / 2)) : 0

  // Classic header buttons extend their hit areas 8px beyond the icon.
  const spacing = Math.max(0, (height > 0 && height < 32 ? 8 : 4) - (gap || 0))

  return `--xtk-header-target: 32px; align-self: center !important; margin-block: ${margin}px !important; margin-inline-end: ${spacing}px !important;`
}

/**
 * Keep each control attached to its original article, post and native anchor.
 *
 * @param ctx - WXT context that owns the injected controls and their cleanup.
 * @param pageMedia - Page snapshot and article lookup operations used during scans.
 * @param open - Opens the download panel for the selected post.
 * @param actions - Shared post handlers and account-specific availability.
 * @param actions.sharing - Verified clipboard and card actions.
 * @param actions.assistant - AI availability and preview launcher.
 * @param actions.reading - Current account's read status controls.
 * @param reader - Reader eligibility and guarded activation for this page.
 * @param postOverlays - Portal inside the floating UI above the timeline.
 */
export async function observeArticleControls(
  ctx: ContentScriptContext,
  pageMedia: Pick<
    ReturnType<typeof createPageMedia>,
    'snapshot' | 'observe' | 'scan' | 'resolveArticleEntryId'
  >,
  open: (postId?: string) => void,
  actions: {
    sharing: ReturnType<typeof observeShareMenu>
    assistant: EditorController
    reading?: ReturnType<typeof observeReading>
  },
  reader?: ReturnType<typeof observeReader>,
  postOverlays?: HTMLElement | null,
) {
  const { sharing, assistant, reading } = actions
  // X stacks the text row over the last 4px of the button. Raise only the
  // adjacent header while it contains an extension icon beside the native buttons.
  const articleStyle = document.createElement('style')

  // X places the reply sort menu directly below the action wrapper. Match its
  // structure so late renders and sort changes work in every display language.
  articleStyle.textContent = `
    article div:has(:is(${BUTTON_HOST}, x-toolkit-download-icon)):has([data-testid="caret"]):has(+ div [data-testid="tweetText"]) { z-index: 1 !important; }
    article div:has(+ div button[aria-haspopup="menu"]) > [role="group"] + ${BUTTON_HOST} {
      --xtk-reply-sort-spacer-display: block;
    }
  `
  document.head.append(articleStyle)
  ctx.onInvalidated(() => articleStyle.remove())

  // A feature may be the only enabled action on a text post.
  const stopAvailability = watch(
    [assistant.enabled, () => reading?.readByArticle.size],
    () => pageMedia.scan(),
  )

  ctx.onInvalidated(stopAvailability)
  let layout = normalizePostBarPreferences({})
  let isToolbarButtonEnabled = false
  let downloadButtonPosition: DownloadButtonPosition =
    DEFAULT_DOWNLOAD_BUTTON_POSITION
  let uiVersion = 0

  /**
   * Replaces controls after a layout change and invalidates pending mounts.
   */
  function remountControls() {
    uiVersion++

    pageMedia.scan()
  }

  let hasLayoutChanged = false
  const stopLayoutWatcher = postBarSetting.watch(value => {
    hasLayoutChanged = true
    const previous = layout

    layout = normalizePostBarPreferences(value)

    if (!ctx.isInvalid) {
      if (previous.toolboxOnly !== layout.toolboxOnly) {
        remountControls()

        return
      }

      pageMedia.scan()
    }
  })

  ctx.onInvalidated(() => stopExtensionListener(stopLayoutWatcher))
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
    postBarSetting
      .getValue()
      .then(value => {
        if (!hasLayoutChanged) {
          layout = normalizePostBarPreferences(value)
        }
      })
      .catch(error => log.warn('Could not read the post layout', error)),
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
    for (const action of article.querySelectorAll(
      '[data-testid="reply"], [data-testid="retweet"], [data-testid="like"], [data-engagement-action="reply"], [data-engagement-action="retweet"], [data-engagement-action="like"]',
    )) {
      const row = action.closest('[role="group"]')

      // A quoted post or a group wrapping the entire article cannot host this bar.
      if (
        row
        && row !== article
        && row.closest('article') === article
        && !isQuotedContent(action)
      ) {
        return row
      }
    }
  }

  /**
   * Look through the menu wrappers for an adjacent Grok control. The timeline
   * can also show Grok in the footer, so never search the whole post for it.
   *
   * @param menu - First horizontal insertion point beside More.
   * @param article - Boundary of the owning post.
   * @returns The visible Grok slot in the same row, or the original menu slot.
   */
  function findGrokAnchor(menu: Element, article: Element) {
    const selector = 'button:is([data-testid="grok"], [aria-label*="Grok" i])'

    for (
      let slot: Element | null = menu;
      slot && slot !== article;
      slot = slot.parentElement
    ) {
      let sibling = slot.previousElementSibling

      // An existing icon can sit between a newly mounted Grok button and More.
      while (sibling?.matches(`${BUTTON_HOST}, x-toolkit-download-icon`)) {
        sibling = sibling.previousElementSibling
      }

      if (!sibling) {
        continue
      }

      const grok = sibling.matches(selector)
        ? sibling
        : sibling.querySelector(selector)

      if (
        !grok
        || grok.closest('article') !== article
        || isQuotedContent(grok)
      ) {
        break
      }

      const row = slot.parentElement
      const style = row && getComputedStyle(row)
      const rect = grok.getBoundingClientRect()
      const target = menu.getBoundingClientRect()

      if (
        style?.flexDirection === 'row'
        && (style.display === 'flex' || style.display === 'inline-flex')
        && rect.width > 0
        && rect.height > 0
        && rect.top < target.bottom
        && rect.bottom > target.top
      ) {
        return sibling
      }

      break
    }

    return menu
  }

  /**
   * Finds a sibling slot before the owning post's native header controls.
   * Walk past column wrappers so the injected icon shares a horizontal row.
   *
   * @param article - Post whose own menu should anchor the control.
   */
  function findHeaderAnchor(article: Element) {
    for (const menu of article.querySelectorAll(POST_MENU_SELECTOR)) {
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
          return findGrokAnchor(anchor, article)
        }

        anchor = parent
      }
    }
  }

  // In standalone mode a post may need both an icon and a reader bar.
  observePlacement(false)
  observePlacement(true)

  /**
   * Track independent anchors and pending mounts for each placement.
   *
   * @param standalone - Whether this slot belongs to the optional download icon.
   */
  function observePlacement(standalone: boolean) {
    const hostName = standalone ? 'x-toolkit-download-icon' : BUTTON_HOST
    const controlByArticle = new Map<
      Element,
      {
        /**
         * Post identifier currently associated with an article control.
         */
        id: string
        /**
         * Layout generation captured before the async mount.
         */
        version: number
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
    const eligible = shallowReactive(
      new Map<
        Element,
        { id: string; download: boolean; readerId?: string; outerId?: string }
      >(),
    )
    const pendingArticles = new Set<Element>()

    /**
     * Reserve the full bar for a verified action row. Prefer the post menu
     * for a single toolkit icon and keep the standalone download position independent.
     *
     * @param article - Post element to search for the preferred anchor.
     */
    function resolveButtonPlacement(article: Element): {
      anchor: Element
      append: 'before' | 'after' | 'last'
    } {
      const actionRow = findActionRow(article)
      const useIcon = standalone || layout.toolboxOnly || !actionRow

      if (standalone ? downloadButtonPosition === 'postHeader' : useIcon) {
        const headerAnchor = findHeaderAnchor(article)

        if (headerAnchor) {
          return {
            anchor: headerAnchor,
            append: 'before',
          }
        }
      }

      return {
        anchor: actionRow ?? article,
        append: useIcon ? 'last' : 'after',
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
        const useIcon = placement.append !== 'after'
        const button = await createDisposableShadowRootUi(ctx, {
          name: hostName,
          position: 'inline',
          ...placement,
          isolateEvents: ['click', 'dblclick', 'keydown', 'keyup', 'keypress'],
          // WXT resets the host with `all: initial !important`; keep the icon a fixed flex item.
          css: useIcon
            ? `:host { display: inline-flex !important; align-items: center !important; flex-shrink: 0 !important;${placement.append === 'before' ? getHeaderIconStyle(placement.anchor) : ''} } body { background: transparent; }`
            : ':host { display: block !important; min-width: 0 !important; } body { background: transparent; }',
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
                const post = pageMedia.snapshot.value.posts.find(
                  item => item.id === postId,
                )
                const onOpen = () => open(post?.id)

                if (standalone) {
                  return h(ToolbarDownloadButton, { post, onOpen })
                }

                const state = eligible.get(article)
                const readerId = state?.readerId
                const outerId = state?.outerId

                return h(InlineDownloadButton, {
                  toolboxOnly: useIcon,
                  postOverlays,
                  post,
                  onOpen,
                  canDownload: !!state?.download,
                  shareCard: outerId
                    ? (event: MouseEvent) =>
                        sharing.openCard(article, outerId, event)
                    : undefined,
                  shareLink: outerId
                    ? (event, format) =>
                        sharing.shareLink(article, outerId, event, format)
                    : undefined,
                  openAssistant:
                    outerId && assistant.enabled.value
                      ? (event, mode) =>
                          assistant.openAssistant(article, outerId, mode, event)
                      : undefined,
                  isRead: reading?.readByArticle.get(article),
                  toggleRead:
                    outerId && reading
                      ? (event: MouseEvent) =>
                          reading.toggleRead(article, outerId, event)
                      : undefined,
                  read: readerId
                    ? (event: MouseEvent) =>
                        reader?.openPost(article, readerId, event)
                    : undefined,
                })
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
        const currentPlacement = resolveButtonPlacement(article)

        needsRescan =
          !ctx.isInvalid
          && article.isConnected
          && (currentPlacement.anchor !== placement.anchor
            || currentPlacement.append !== placement.append
            || pageMedia.resolveArticleEntryId(article) !== postId)

        if (
          ctx.isInvalid
          || eligible.get(article)?.id !== postId
          || version !== uiVersion
          || !article.isConnected
          || needsRescan
          // Another instance may have inserted its host while WXT loaded the styles.
          || !canMountButton(article, hostName)
        ) {
          removeButton()

          return
        }

        button.mount()
        controlByArticle.set(article, {
          id: postId,
          version,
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
      const mounted = new Set(articles)

      for (const article of eligible.keys()) {
        if (!mounted.has(article)) {
          eligible.delete(article)
        }
      }

      for (const article of articles) {
        const readerId =
          !standalone && layout.reader
            ? reader?.readable.get(article)
            : undefined
        const checkMedia =
          !!layout.download && standalone === isToolbarButtonEnabled
        const checkOuter =
          !standalone
          && (layout.shareCard
            || layout.copyLink
            || (assistant.enabled.value && (layout.translate || layout.summary))
            || (layout.readStatus && reading?.readByArticle.has(article)))
        const id =
          (readerId || checkMedia || checkOuter)
          && pageMedia.resolveArticleEntryId(article)

        if (!id || article.parentElement?.closest('article')) {
          eligible.delete(article)
          continue
        }

        // Replay controls may use a broadcast ID. Post actions always belong to the outer post.
        const outerId = checkOuter
          ? isPostId(id)
            ? id
            : resolveArticlePostId(
                article,
                pageMedia.snapshot.value.currentPostId,
              )
          : undefined
        const download =
          checkMedia
          && (pageMedia.snapshot.value.posts.some(post => post.id === id)
            || [
              ...article.querySelectorAll('video, [data-testid="videoPlayer"]'),
            ].some(player => !isQuotedContent(player)))
        const previous = eligible.get(article)

        if (!download && !readerId && !outerId) {
          eligible.delete(article)
        } else if (
          previous?.id !== id
          || previous.outerId !== outerId
          || previous.readerId !== readerId
          || previous.download !== download
        ) {
          eligible.set(article, { id, readerId, outerId, download })
        }
      }

      for (const [article, control] of controlByArticle) {
        if (
          eligible.get(article)?.id !== control.id
          || control.version !== uiVersion
          || !article.isConnected
          || control.anchor !== resolveButtonPlacement(article).anchor
          || article.querySelector(hostName) !== control.host
        ) {
          control.remove()
          controlByArticle.delete(article)
        }
      }

      for (const [article, { id }] of eligible) {
        if (
          !controlByArticle.has(article)
          && canMountButton(article, hostName)
        ) {
          mountButton(article, id)
        }
      }
    })
    ctx.onInvalidated(() => {
      // Each UI removes itself through its own invalidation callback.
      controlByArticle.clear()
    })
  }
}
