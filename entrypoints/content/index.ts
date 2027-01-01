import '~/assets/tailwind.css'
import { createDeferred } from '@ntnyq/utils'
import * as v from 'valibot'
import { createApp, effectScope, h, shallowRef, watch, watchEffect } from 'vue'
import { i18n } from '#i18n'
import { browser, defineContentScript } from '#imports'
import { MEDIA_CAPTURE_CHANNEL, X_MATCHES } from '~/constants/video'
import {
  AD_CHANNEL,
  AD_STATS_KEY,
} from '~/features/ad-stats/constants/counters'
import { AD_MESSAGES } from '~/features/ad-stats/constants/messages'
import { AdTimelineSchema } from '~/features/ad-stats/utils/signals'
import { observeEditors } from '~/features/ai/utils/editor'
import { observeProfile } from '~/features/archive/utils/sources/pageBridge'
import { extractProfileHandleFromUrl } from '~/features/archive/utils/sources/pageCapture'
import { BOOKMARK_LIBRARY_PATH } from '~/features/bookmarks/constants'
import { observeBookmarks } from '~/features/bookmarks/utils/bridge'
import { findGraphqlViewer } from '~/features/browsing-history/utils/viewer'
import { readTimelineIdentity } from '~/features/browsing/utils/duplicates'
import { observeCircle } from '~/features/interaction-circle/utils/pageBridge'
import { findCircleSource } from '~/features/interaction-circle/utils/route'
import { NOTE_MESSAGES } from '~/features/notes/constants'
import { NoteFrameRequestSchema } from '~/features/notes/utils/frame'
import {
  useCleanupPreferences,
  useReadingPreferences,
} from '~/features/preferences'
import { RELATIONSHIP_MESSAGES } from '~/features/relationships/constants/messages'
import { ScrollPreferencesSchema } from '~/features/relationships/schemas/syncPreferences'
import { observeRelationships } from '~/features/relationships/services/sync'
import { ContinuationSchema } from '~/features/relationships/utils/continuation'
import { observeFollowing } from '~/features/relationships/utils/followingBridge'
import { UnfollowRequestSchema } from '~/features/relationships/utils/unfollow'
import { observeUnfollow } from '~/features/relationships/utils/unfollowBridge'
import {
  CHECK_ACTIONS,
  CHECK_REASONS,
  REPLY_SORTS,
} from '~/features/visibility/constants/automatic'
import {
  AUTO_FRAGMENT,
  MAX_RESULTS,
  VISIBILITY_MESSAGES,
} from '~/features/visibility/constants/checks'
import { CheckSchema, getCheck } from '~/features/visibility/utils/checks'
import {
  advancePage,
  AdvanceSchema,
  hasAccountSuggestion,
  includeRenderedPosts,
} from '~/features/visibility/utils/controls'
import {
  createLocalCache,
  getInitialTarget,
  LocalRequestSchema,
} from '~/features/visibility/utils/local'
import { readTimeline } from '~/features/visibility/utils/observe'
import { createReplyScrollTracker } from '~/features/visibility/utils/scroll'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { PollSchema } from '~/schemas/bookmarks/model'
import { ContentRequestSchema } from '~/schemas/media/capture'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { stopExtensionListener } from '~/utils/extension/context'
import { isOptionsUrl } from '~/utils/extension/sender'
import { watchLanguage } from '~/utils/language'
import { readField } from '~/utils/video/entities'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import App from './App.vue'
import { observeArticleControls } from './articleControls'
import { resolveArticlePostId } from './articleMedia'
import { observeBrowsingHistory } from './browsingHistory'
import { createInterfaceCleanup } from './cleanup'
import { captureFocusedPost } from './commandPost'
import { observeDuplicates, observeTimelineIdentities } from './duplicates'
import { PUBLIC_RESULT_KEYS } from './embeddedPosts'
import { createPageNotes } from './notes'
import { createPageMedia } from './pageMedia'
import { observePlayerControls } from './playerControls'
import { createReaderCache, observeReader } from './reader'
import { observeReading } from './reading'
import { observeReplies } from './replies'
import { createDisposableShadowRootUi } from './shadowUi'
import { observeShareMenu, readShareLinks } from './shareMenu'
import type { ContentScriptContext } from '#imports'
import type { ReadingMode } from '~/features/ai/constants/modes'
import type { Viewer } from '~/schemas/shared/viewer'

/**
 * Maintains the isolated content script's download surfaces and coordinates them with page capture and the background.
 */
export default defineContentScript({
  matches: X_MATCHES,
  runAt: 'document_start',
  cssInjectionMode: 'ui',
  /**
   * Mounts the floating panel and maintains inline controls for captured page media.
   * Message listeners and UI resources are tied to the content-script context lifetime.
   *
   * @param ctx - WXT context supplying invalidation and page event handling.
   * @returns A promise resolving after the panel and timeline observation are initialized.
   * @throws When the floating panel's shadow UI cannot be created.
   */
  async main(ctx) {
    if (findCircleSource(globalThis.location?.hash)) {
      observeCircle(ctx)

      return
    }

    const language = watchLanguage()

    ctx.onInvalidated(language.stop)

    const bookmarks = observeBookmarks(ctx)
    const following = observeFollowing(ctx)
    const unfollow = observeUnfollow(ctx)
    const archive = observeProfile(ctx)
    let viewer: ReturnType<typeof observeBrowsingHistory> | undefined
    const notes = browser.extension?.inIncognitoContext
      ? undefined
      : createPageNotes(ctx, () => viewer?.(), archive.getCurrentProfile)
    const automatic = globalThis.location?.hash === AUTO_FRAGMENT
    const target = getCheck(globalThis.location?.href)
    const initialTarget = getInitialTarget(globalThis.location?.href)
    let capturedInitial = false
    const localChecks = createLocalCache()
    const replyScroll = createReplyScrollTracker(saveReply)

    /**
     * Forward thread progress while the isolated script is still connected.
     *
     * @param check - Validated response or settled scroll observation.
     */
    function saveReply(check: v.InferOutput<typeof CheckSchema>) {
      const active = viewer?.()

      if (
        !automatic
        && check.kind === 'thread'
        && !ctx.isInvalid
        && (!active
          || !check.viewer
          || active.viewerId === check.viewer.viewerId)
      ) {
        browser.runtime
          .sendMessage({ type: VISIBILITY_MESSAGES.captureReply, check })
          .catch(() => undefined)
      }
    }

    ctx.addEventListener(window, 'scroll', replyScroll.onScroll, {
      passive: true,
    })
    // X can defer virtual list rendering while the document is hidden.
    ctx.addEventListener(document, 'visibilitychange', replyScroll.onScroll)
    ctx.onInvalidated(replyScroll.cancel)
    let observation: v.InferOutput<typeof CheckSchema> | undefined

    ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
      if (
        event.origin !== location.origin
        || event.source !== window
        || readField(event.data, 'type') !== VISIBILITY_MESSAGES.check
      ) {
        return
      }

      const parsed = v.safeParse(
        v.object({
          channel: v.literal(MEDIA_CAPTURE_CHANNEL),
          type: v.literal(VISIBILITY_MESSAGES.check),
          check: CheckSchema,
        }),
        event.data,
      )

      if (!parsed.success) {
        return
      }

      const next = parsed.output.check

      if (
        target
        && (next.kind !== target.kind || next.target !== target.target)
      ) {
        return
      }

      if (
        next.kind === 'thread'
        && observation?.kind === 'thread'
        && observation.target === next.target
        && observation.initial
        && observation.viewer?.viewerId === next.viewer?.viewerId
      ) {
        next.initial = observation.initial
      }

      replyScroll.update(next)
      saveReply(localChecks.save(next))

      if (target) {
        observation = next
      }
    })

    // Streamed results can disappear before the history observer mounts.
    // Retain only the public identity and share the existing script parser.
    let embeddedViewer: Viewer | undefined
    const scope = effectScope()
    const cleanup = createInterfaceCleanup(ctx, (matches, structure) => {
      browser.runtime
        .sendMessage({ type: AD_MESSAGES.recordHiddenAds, matches, structure })
        .catch(() => undefined)
    })
    const settings = scope.run(useCleanupPreferences)!

    ctx.onInvalidated(() => {
      scope.stop()
      cleanup.clear()
    })
    const readingSettings = scope.run(useReadingPreferences)!
    const captureRelationships = scope.run(() =>
      observeRelationships(ctx, readingSettings),
    )!
    const cache = scope.run(() => createReaderCache(ctx, readingSettings))!

    const assistant = observeEditors(
      ctx,
      cache.posts,
      () => viewer?.()?.handle,
      cache.assistantEnabled,
    )
    const { identities, add } = observeTimelineIdentities(ctx, refreshTimeline)

    scope.run(() => {
      watch(
        () =>
          readingSettings.isReady.value
          && !readingSettings.preferences.value.duplicates
          && !readingSettings.preferences.value.replies,
        disabled => {
          if (disabled) {
            identities.clear()
          }
        },
      )
    })
    const pageMedia = createPageMedia(
      ctx,
      payload => {
        embeddedViewer ??= findGraphqlViewer(payload)

        if (
          initialTarget?.kind === 'thread'
          && !capturedInitial
          && !observation
        ) {
          const page = readTimeline(payload, initialTarget)

          if (page?.parent) {
            capturedInitial = true
            const initial = {
              ...initialTarget,
              viewer: embeddedViewer,
              initial: { ids: page.ids.slice(0, MAX_RESULTS), complete: false },
            }

            saveReply(localChecks.save(initial))

            if (target) {
              observation = initial
            }
          }
        }

        captureRelationships(
          PUBLIC_RESULT_KEYS.map(key => readField(payload, 'data', key)),
          embeddedViewer,
        )
        bookmarks?.capture(payload)
        following?.capture(payload)
        archive.handleEmbeddedProfile(payload)
      },
      articles =>
        cleanup.scan(
          articles,
          settings.preferences.value,
          !!settings.reviewUntil.value,
          settings.isObserving.value,
        ),
      tweet => {
        notes?.captureTweet(tweet)
        cache.capture(tweet)

        if (
          !readingSettings.isReady.value
          || readingSettings.preferences.value.replies
        ) {
          const item = readTimelineIdentity(tweet, true)

          if (item) {
            add([item])
          }
        }
      },
    )

    const adClient = crypto.randomUUID()
    let subscribedToAds = false

    /**
     * Subscribe only while a timeline ad filter is active.
     */
    function subscribeAds() {
      const flags = settings.preferences.value
      const enabled =
        !ctx.isInvalid && flags.enabled && (flags.ads || flags.searchReplyAds)

      if (!enabled) {
        cleanup.index.clear()

        if (!subscribedToAds) {
          return
        }
      }

      subscribedToAds = enabled

      window.postMessage(
        {
          channel: AD_CHANNEL,
          type: AD_MESSAGES.adsEnabled,
          client: adClient,
          enabled,
        },
        location.origin,
      )
    }

    scope.run(() =>
      watch(settings.preferences, subscribeAds, { immediate: true }),
    )
    ctx.onInvalidated(subscribeAds)

    // Process only the bounded public ad bridge, never arbitrary page messages.
    ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
      if (
        event.source !== window
        || event.origin !== location.origin
        || !settings.preferences.value.enabled
      ) {
        return
      }

      if (
        v.is(
          v.object({
            channel: v.literal(MEDIA_CAPTURE_CHANNEL),
            type: v.literal(CAPTURE_MESSAGES.captureReady),
          }),
          event.data,
        )
      ) {
        subscribeAds()

        return
      }

      if (
        !subscribedToAds
        || !v.is(
          v.strictObject({ client: v.literal(adClient), report: v.unknown() }),
          event.data,
        )
      ) {
        return
      }

      const parsed = v.safeParse(AdTimelineSchema, event.data.report)

      if (!parsed.success) {
        return
      }

      cleanup.index.record(
        parsed.output,
        settings.preferences.value,
        !!settings.reviewUntil.value,
      )
      pageMedia.scheduleScan()
    })

    /**
     * @param changes - Local counter removal signals a user-requested reset.
     * @param area - Ignore session writes, including duplicate reset notifications.
     */
    function resetAdCounts(
      changes: Record<string, { newValue?: unknown }>,
      area: string,
    ) {
      if (
        area === 'local'
        && changes[AD_STATS_KEY]
        && changes[AD_STATS_KEY].newValue === undefined
      ) {
        cleanup.index.resetCounts()
      }
    }

    browser.storage.onChanged.addListener(resetAdCounts)
    ctx.onInvalidated(() =>
      stopExtensionListener(() =>
        browser.storage.onChanged.removeListener(resetAdCounts),
      ),
    )

    function refreshTimeline() {
      if (
        readingSettings.preferences.value.duplicates
        || readingSettings.preferences.value.replies
      ) {
        pageMedia.scheduleScan()
      }
    }

    /**
     * Navigation identity updated even when history recording is disabled.
     */
    const viewerId = shallowRef<string>()
    /**
     * Account for which the history observer confirmed an enabled preference.
     */
    const historyViewerId = shallowRef<string>()
    /**
     * Recording state from the same verified history scope as the viewer.
     */
    const historyPaused = shallowRef<boolean>()
    /**
     * Invalidate open command targets even when both routes lack a profile.
     */
    const pageUrl = shallowRef(globalThis.location?.href)
    const route = shallowRef(
      extractProfileHandleFromUrl(globalThis.location?.href),
    )
    const isOpen = shallowRef(false)
    /**
     * Reset the post filter and its verified download positions together.
     */
    const selection = shallowRef<{ postId: string; completed?: number[] }>()

    /**
     * Opens the floating panel and requests freshly captured media.
     *
     * @param postId - Optional post identifier used to focus the panel on an inline selection.
     * @param completed - Verified one-based media positions to leave unselected at first.
     */
    function open(postId?: string, completed?: number[]) {
      if (ctx.isInvalid) {
        return
      }

      selection.value = postId ? { postId, completed } : undefined
      isOpen.value = true
      pageMedia.requestCachedMedia()
    }

    /**
     * Responds to this extension's requests for page media or panel visibility changes.
     *
     * @param message - Untrusted runtime message to inspect.
     * @param sender - Browser-supplied identity of the sending extension context.
     * @param respond - Callback used to return a snapshot or acknowledge a panel toggle.
     */
    const onRuntimeMessage: Parameters<
      typeof browser.runtime.onMessage.addListener
    >[0] = (message: unknown, sender, respond) => {
      if (sender.id !== browser.runtime.id) {
        return
      }

      if (
        bookmarks
        && sender.url === browser.runtime.getURL(BOOKMARK_LIBRARY_PATH)
        && !sender.tab?.incognito
        && v.is(PollSchema, message)
      ) {
        respond(bookmarks.read(message, viewer?.()))

        return
      }

      if (!sender.tab && v.is(NoteFrameRequestSchema, message)) {
        respond(notes?.handleFrame(message) ?? null)

        return
      }

      // Chrome workers and Firefox background pages have different sender URLs.
      const isBackground =
        !sender.tab
        && (!sender.url
          || sender.url === browser.runtime.getURL('/background.js')
          || sender.url
            === new URL(
              '/_generated_background_page.html',
              browser.runtime.getURL('/background.js'),
            ).href)

      if (unfollow && isBackground && v.is(UnfollowRequestSchema, message)) {
        respond(unfollow(message, viewer?.()))

        return
      }

      if (
        following
        && (isBackground
          || isOptionsUrl(sender.url, browser.runtime.getURL('/options.html')))
        && v.is(
          v.variant('type', [
            v.strictObject({
              type: v.literal(RELATIONSHIP_MESSAGES.checkFollowing),
              path: v.string(),
            }),
            v.strictObject({
              type: v.literal(RELATIONSHIP_MESSAGES.readFollowing),
              path: v.string(),
              scroll: ScrollPreferencesSchema,
              continuation: v.optional(ContinuationSchema),
            }),
          ]),
          message,
        )
      ) {
        // Settings may verify a tab before switching to it. Only the worker drives pagination.
        if (
          !isBackground
          && message.type === RELATIONSHIP_MESSAGES.readFollowing
        ) {
          return
        }

        if (message.type === RELATIONSHIP_MESSAGES.checkFollowing) {
          respond(following.isCurrent(message.path))

          return
        }

        // A queued page can resolve the response before the next scroll deadline.
        following
          .read(message.path, viewer, message.scroll, message.continuation)
          .then(respond)
          .catch(() => respond(null))

        return true
      }

      if (
        automatic
        && (sender.url?.split('#')[0]
          === browser.runtime.getURL('/visibility.html')
          || isBackground)
        && v.is(AdvanceSchema, message)
      ) {
        const { action } = message
        const active = viewer?.()
        const mismatch =
          active
          && observation?.viewer
          && active.viewerId !== observation.viewer.viewerId
        const loaded =
          observation?.kind === 'thread'
          && (action === REPLY_SORTS.recency
            || action === REPLY_SORTS.relevance)
          && !!observation[action]

        const profile =
          action === CHECK_ACTIONS.profile || action === CHECK_ACTIONS.replies
            ? archive.getVisibility()
            : null
        const snapshot =
          profile && profile.author.toLowerCase() === message.author
            ? includeRenderedPosts(profile)
            : profile

        respond({
          status: mismatch
            ? CHECK_REASONS.interrupted
            : advancePage(message, loaded),
          scrollTop: window.scrollY,
          snapshot,
          check: mismatch
            ? undefined
            : action === CHECK_ACTIONS.suggest
                && observation?.kind === 'search'
                && hasAccountSuggestion(message.author)
              ? { ...observation, suggested: true }
              : observation,
        })

        return
      }

      if (
        v.is(LocalRequestSchema, message)
        && sender.url?.split('#')[0]
          === browser.runtime.getURL('/visibility.html')
      ) {
        respond(localChecks.read(message, viewer?.()?.viewerId))

        return
      }

      if (
        target
        && v.is(
          v.strictObject({ type: v.literal(VISIBILITY_MESSAGES.readCheck) }),
          message,
        )
        && sender.url?.split('#')[0]
          === browser.runtime.getURL('/visibility.html')
      ) {
        const active = viewer?.()
        const mismatch =
          active
          && observation?.viewer
          && active.viewerId !== observation.viewer.viewerId

        respond(mismatch ? null : (observation ?? null))

        return
      }

      if (
        v.is(
          v.strictObject({ type: v.literal(VISIBILITY_MESSAGES.get) }),
          message,
        )
        && sender.url?.split('#')[0]
          === browser.runtime.getURL('/visibility.html')
      ) {
        respond(archive.getVisibility())

        return
      }

      if (
        sender.url?.split('#')[0] === browser.runtime.getURL('/options.html')
        && v.is(
          v.strictObject({ type: v.literal(NOTE_MESSAGES.getNoteTarget) }),
          message,
        )
      ) {
        const account = viewer?.()
        const profile = archive.getCurrentProfile()

        respond(account && profile ? { ...account, ...profile } : null)

        return
      }

      if (
        !sender.tab
        && v.is(
          v.object({ type: v.literal(ARCHIVE_MESSAGES.getProfile) }),
          message,
        )
      ) {
        respond(archive.getCurrentProfile() ?? null)

        return
      }

      if (
        !sender.tab
        && v.is(
          v.object({ type: v.literal(ARCHIVE_MESSAGES.bindProfile) }),
          message,
        )
      ) {
        respond(archive.bindProfileScan(message))

        return
      }

      const request = v.safeParse(ContentRequestSchema, message)

      if (!request.success) {
        return
      }

      if (request.output.type === CAPTURE_MESSAGES.getPageVideos) {
        pageMedia.scan()
        pageMedia.requestCachedMedia()
        respond(pageMedia.snapshot.value)
      } else if (request.output.type === CAPTURE_MESSAGES.getCapturedHlsVideo) {
        if (!sender.tab) {
          respond(pageMedia.findVisibleHlsVideo(request.output) ?? null)
        }
      } else if (
        request.output.type === CAPTURE_MESSAGES.getCapturedBroadcastReplay
      ) {
        // Reserve playlist URLs for the background-to-content handoff.
        if (!sender.tab) {
          respond(
            pageMedia.findVisibleReplay(request.output.broadcastId) ?? null,
          )
        }
      } else if (request.output.type === CAPTURE_MESSAGES.togglePanel) {
        if (isOpen.value) {
          isOpen.value = false
        } else {
          open()
        }

        respond({ ok: true })
      }
    }

    browser.runtime.onMessage.addListener(onRuntimeMessage)
    ctx.onInvalidated(() =>
      stopExtensionListener(() =>
        browser.runtime.onMessage.removeListener(onRuntimeMessage),
      ),
    )

    await Promise.all([waitForBody(ctx), language.ready])

    if (ctx.isInvalid) {
      return
    }

    const sharing = observeShareMenu(ctx, pageMedia, cache.posts)
    const shareLinks = sharing.selected
    const reader = shallowRef<ReturnType<typeof observeReader>>()
    const replies = shallowRef<ReturnType<typeof observeReplies>>()
    const reading = shallowRef<ReturnType<typeof observeReading>>()

    /**
     * The palette takes focus, so keep the original target only while it is open.
     */
    let readFocusedPost: ReturnType<typeof captureFocusedPost>
    /**
     * Use the captured timeline row only while the palette owns focus.
     */
    let isPaletteOpen = false

    /**
     * Keep detail actions on the main article even when focus is inside a reply.
     * @returns The verified detail post or the original focused timeline post.
     */
    function getCurrentPost() {
      // Direct shortcuts run before a dialog takes focus. Once the palette is
      // open, only its original target may be used, even if X recycles a row.
      const focused = isPaletteOpen
        ? readFocusedPost?.()
        : captureFocusedPost(document.activeElement, cleanup.isHidden)?.()
      const id = focused?.id ?? extractPostIdFromUrl(location.href)

      if (
        !id
        || (!focused
          && !/^\/(?:\w+|i\/web)\/status(?:es)?\/\d+\/?$/.test(
            location.pathname,
          ))
      ) {
        return
      }

      const article =
        focused?.article
        ?? [...document.querySelectorAll('article')].find(
          node =>
            !node.parentElement?.closest('article')
            && !node.closest('[data-testid="DMDrawer"]')
            && resolveArticlePostId(node, id) === id,
        )

      if (!article) {
        return
      }

      const links = focused?.links ?? readShareLinks(article)

      if (!links || extractPostIdFromUrl(links.clean) !== id) {
        return
      }

      const text = reader.value?.findPost(article)?.text.trim()
      const status = reading.value?.readByArticle.get(article)
      const canRead = reader.value?.readable.get(article) === id
      const canUseAI = assistant.canRead() && !!text

      return {
        focused: !!focused,
        links,
        text,
        media: pageMedia.snapshot.value.posts.find(
          post => post.id === id && post.media.length,
        ),
        card: (event: Event) => sharing.openCard(article, id, event),
        reader: canRead
          ? (event: Event) => reader.value?.openPost(article, id, event)
          : undefined,
        assistant: canUseAI
          ? (event: Event, mode: ReadingMode) =>
              assistant.openAssistant(article, id, mode, event)
          : undefined,
        isRead: status,
        async toggleRead(event: Event) {
          const task = reading.value?.toggleRead(article, id, event)

          if (!task) {
            throw new Error('Read target unavailable')
          }

          await task

          if (reading.value?.hasError.value) {
            throw new Error('Could not change read status')
          }
        },
      }
    }

    // The modal temporarily sets aria-hidden on the page. Preserve reading
    // controls during background scans without pausing media or viewer checks.
    const readingPage: typeof pageMedia = {
      ...pageMedia,
      observe(callback) {
        return pageMedia.observe(articles => {
          if (!isPaletteOpen) {
            callback(articles)
          }
        })
      },
    }
    const ui = await createDisposableShadowRootUi(ctx, {
      name: 'x-toolkit',
      position: 'inline',
      anchor: document.body,
      isolateEvents: ['keydown', 'keyup', 'keypress', 'click'],
      /**
       * Mounts the floating panel application inside its localized shadow container.
       *
       * @param container - Element provided by the shadow UI for the Vue application.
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
           * Renders the floating panel with current capture, visibility, and selection state.
           *
           * @returns The panel virtual node with its event handlers.
           */
          render() {
            return h(App, {
              shareLinks: shareLinks.value,
              /**
               * Release captured links and card data when the dialog closes.
               */
              onCloseShare() {
                shareLinks.value = undefined
              },
              reader: reader.value,
              reading: reading.value,
              replies: replies.value,
              snapshot: pageMedia.snapshot.value,
              profile: route.value,
              getVisibility: archive.getVisibility,
              pageUrl: pageUrl.value,
              getViewerId: () => viewer?.()?.viewerId,
              viewerId: viewerId.value,
              historyViewerId: historyViewerId.value,
              historyPaused: historyPaused.value,
              getCurrentPost,
              getReplyAction: () => assistant.getReplyAction(),
              /**
               * Reconcile changes after the modal restores page accessibility.
               * @param active - Whether the palette owns focus.
               */
              onPaletteChange(active) {
                isPaletteOpen = active
                readFocusedPost = active
                  ? captureFocusedPost(document.activeElement, cleanup.isHidden)
                  : undefined

                if (!active) {
                  pageMedia.scheduleScan()
                }
              },
              cleanup: settings,
              isOpen: isOpen.value,
              selectedPostId: selection.value?.postId,
              completedMedia: selection.value?.completed,
              /**
               * Opens the floating panel without applying a post filter.
               */
              onOpen: () => open(),
              /**
               * Closes the floating panel while keeping its captured data available.
               */
              onClose() {
                isOpen.value = false
              },
              /**
               * Clears the inline-post selection so the panel displays all captured posts.
               */
              onShowAll() {
                selection.value = undefined
              },
              onRefresh: pageMedia.requestCachedMedia,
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

    if (ctx.isInvalid) {
      ui.remove()

      return
    }

    ui.mount()

    // X can remove the floating launcher while hydrating the document body.
    // Reattach the mounted host on the next shared scan to preserve panel state.
    pageMedia.observe(() => {
      if (!ctx.isInvalid && !ui.shadowHost.isConnected) {
        document.body.append(ui.shadowHost)
      }
    })

    scope.run(() => {
      watch(
        () => {
          const flags = settings.preferences.value

          return (
            readingSettings.preferences.value.reader
            || readingSettings.preferences.value.duplicates
            || readingSettings.preferences.value.replies
            || (flags.enabled
              && (flags.ads
                || flags.searchReplyAds
                || flags.promotedSuggestions
                || flags.recommendations
                || flags.liveCards
                || flags.sidebarLive
                || flags.sidebar))
          )
        },
        (enabled, previous) => {
          if (enabled || previous) {
            pageMedia.observeBody(enabled)
          }
        },
        { immediate: true },
      )
      watch([settings.preferences, settings.reviewUntil], () =>
        pageMedia.scan(),
      )
    })

    viewer = observeBrowsingHistory(
      ctx,
      pageMedia,
      open,
      () => embeddedViewer,
      {
        onViewer(id) {
          viewerId.value = id
        },
        onHistoryViewer(id, paused) {
          historyPaused.value = paused
          historyViewerId.value = id
        },
      },
    )

    reader.value = scope.run(() =>
      observeReader(
        ctx,
        readingPage,
        cache,
        readingSettings,
        () => viewer?.()?.viewerId,
      ),
    )

    if (viewer) {
      scope.run(() => notes?.mount(pageMedia))
      scope.run(() =>
        observeDuplicates(
          ctx,
          pageMedia,
          () => viewer()?.viewerId,
          identities,
          readingSettings.preferences,
        ),
      )
      replies.value = scope.run(() =>
        observeReplies(ctx, readingPage, viewer, identities, readingSettings),
      )
      reading.value = scope.run(() =>
        observeReading(
          ctx,
          readingPage,
          () => viewer()?.viewerId,
          readingSettings.preferences,
        ),
      )
    }

    observePlayerControls(
      ctx,
      pageMedia,
      open,
      () => viewer?.()?.viewerId,
      cleanup.isHidden,
    )
    // Portals outside timeline stacking contexts stay above adjacent posts.
    const postOverlays = ui.shadowHost.shadowRoot?.querySelector<HTMLElement>(
      '[data-post-overlays]',
    )

    await observeArticleControls(
      ctx,
      pageMedia,
      open,
      { sharing, assistant, reading: reading.value },
      reader.value,
      postOverlays,
    )

    if (ctx.isInvalid) {
      return
    }

    ctx.addEventListener(window, 'wxt:locationchange', event => {
      if (
        settings.preferences.value.enabled
        || readingSettings.preferences.value.reader
      ) {
        pageMedia.scan()
      }

      // Navigation API events precede the address bar update on same-document visits.
      pageUrl.value = event.newUrl.href
      route.value = extractProfileHandleFromUrl(event.newUrl.href)
      selection.value = undefined
    })
  },
})

/**
 * Waits for the document body while allowing context invalidation to release the wait.
 *
 * @param ctx - Content-script context controlling event registration and invalidation.
 * @returns A promise resolving when the body is available or the context is invalidated.
 */
async function waitForBody(ctx: ContentScriptContext) {
  if (document.body) {
    return
  }

  const ready = createDeferred<void>()

  ctx.addEventListener(document, 'DOMContentLoaded', () => ready.resolve(), {
    once: true,
  })
  ctx.onInvalidated(ready.resolve)

  return ready.promise
}
