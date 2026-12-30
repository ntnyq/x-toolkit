import { createApp, effectScope, h, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { RESUME_MODES } from '~/constants/display'
import { getSource } from '~/features/browsing-history/utils/viewer'
import { PlayerTools, ResumeNotice } from '~/features/player'
import { findPosterId, findVideoIndex } from '~/features/player/utils/native'
import { bindPlayback } from '~/features/player/utils/playback'
import { bindProgress, findProgressId } from '~/features/player/utils/progress'
import { usePlayerPreferences } from '~/features/preferences'
import { logger } from '~/utils/logger'
import { isXGifPreview } from '~/utils/video/variants'
import { isQuotedContent } from './articleMedia'
import { createDisposableShadowRootUi } from './shadowUi'
import type { ContentScriptContext } from '#imports'
import type { createPageMedia } from './pageMedia'

/**
 * Shares the capture scan and a single visibility observer across player sessions.
 * @param ctx - Extension lifetime.
 * @param page - Live capture and timeline subscription.
 * @param open - Existing media selection and duplicate confirmation flow.
 * @param getViewer - Account currently associated with the timeline.
 * @param isHidden - Excludes only players hidden by the active cleanup rules.
 */
export function observePlayerControls(
  ctx: ContentScriptContext,
  page: ReturnType<typeof createPageMedia>,
  open: (id: string) => void,
  getViewer: () => string | undefined,
  isHidden: (element: Element) => boolean,
) {
  const scope = effectScope()

  ctx.onInvalidated(() => scope.stop())
  scope.run(() => {
    const settings = usePlayerPreferences()
    const active = shallowRef<HTMLVideoElement>()

    watch(
      () => settings.isReady.value && settings.preferences.value.enabled,
      (enabled, _, cleanup) => {
        if (!enabled) {
          return
        }

        const sessions = new Map<HTMLVideoElement, ReturnType<typeof mount>>()
        // At threshold zero, edge contact and partial visibility share a bucket.
        // A positive threshold lets a returning video cancel the pause timer.
        const observer = new IntersectionObserver(
          entries => {
            for (const entry of entries) {
              if (entry.target instanceof HTMLVideoElement) {
                sessions
                  .get(entry.target)
                  ?.playback.setOutside(
                    !entry.isIntersecting || entry.intersectionRatio === 0,
                  )
              }
            }
          },
          { threshold: Number.EPSILON },
        )

        /**
         * Bind automation immediately while the isolated toolbar loads.
         * @param video - Current source element.
         * @param player - Native controls and toolbar anchor.
         * @param key - Identity used to detect virtualized row reuse.
         * @param postId - Verified owning post, when available.
         * @param viewerId - Signed-in viewer.
         * @param mediaId - Stable progress key for ordinary videos.
         */
        function mount(
          video: HTMLVideoElement,
          player: HTMLElement,
          key: string,
          postId?: string,
          viewerId?: string,
          mediaId?: string,
        ) {
          const playback = bindPlayback({
            video,
            player,
            preferences: () => settings.preferences.value,
            volume: () => settings.volume.value,
            remember: settings.remember,
          })
          const controller = new AbortController()
          const { signal } = controller
          const progress =
            viewerId && postId && mediaId
              ? bindProgress(
                  video,
                  player,
                  {
                    viewerId,
                    postId,
                    id: mediaId,
                    mode: settings.preferences.value.resume,
                  },
                  signal,
                )
              : undefined
          let remove: (() => void) | undefined
          let host: HTMLElement | undefined

          observer.observe(video)
          video.addEventListener(
            'emptied',
            () => {
              sessions.get(video)?.dispose()
              page.scan()
            },
            { signal },
          )
          video.addEventListener('loadedmetadata', page.scan, { signal })
          createDisposableShadowRootUi(ctx, {
            name: 'x-toolkit-player',
            position: 'inline',
            anchor: player,
            isolateEvents: [
              'click',
              'dblclick',
              'keydown',
              'keyup',
              'keypress',
              'pointerdown',
            ],
            css: ':host {position:absolute !important;inset:0 !important;pointer-events:none !important;z-index:5 !important} body{background:transparent}',
            /**
             * Keep the launcher in the native fullscreen subtree.
             * @param container - WXT shadow mount target.
             */
            onMount(container) {
              const app = createApp({
                render() {
                  container.lang = i18n.t('extension.language')
                  const post = postId
                    ? page.snapshot.value.posts.find(item => item.id === postId)
                    : undefined

                  return [
                    progress ? h(ResumeNotice, { progress }) : null,
                    h(PlayerTools, {
                      video,
                      player,
                      playback,
                      post,
                      index: findVideoIndex(video, post),
                      preferences: settings.preferences.value,
                      expanded: active.value === video,
                      signal,
                      onToggle(value: boolean) {
                        active.value = value ? video : undefined
                      },
                      onDownload() {
                        if (postId) {
                          open(postId)
                        }
                      },
                    }),
                  ]
                },
              })

              app.mount(container)

              return app
            },
            onRemove: app => app?.unmount(),
          })
            .then(ui => {
              // Source replacement may finish before the CSS and shadow root load.
              if (signal.aborted || ctx.isInvalid) {
                ui.remove()

                return
              }

              host = ui.shadowHost
              remove = () => ui.remove()
              ui.mount()
            })
            .catch(error =>
              logger.withTag('content').warn('Player tools unavailable', error),
            )

          return {
            key,
            player,
            playback,
            attach() {
              if (host && !host.isConnected) {
                player.append(host)
              }
            },
            dispose() {
              if (active.value === video) {
                active.value = undefined
              }

              sessions.delete(video)
              controller.abort()
              playback.dispose()
              observer.unobserve(video)
              remove?.()
            },
          }
        }

        /**
         * Retire disconnected or recycled bindings before attaching replacements.
         */
        function scan() {
          for (const [video, session] of sessions) {
            if (!video.isConnected || !session.player.contains(video)) {
              session.dispose()
            }
          }

          const viewer = getViewer()

          for (const video of document.querySelectorAll('video')) {
            const player =
              video.closest<HTMLElement>('[data-testid="videoPlayer"]')
              ?? video.parentElement
            const article = video.closest('article')
            const old = sessions.get(video)
            const src = video.src || video.currentSrc

            if (
              !player
              || isHidden(video)
              || (!article && !video.closest('[data-testid="videoPlayer"]'))
              || isXGifPreview(src, video.poster)
              || video.poster.includes('/tweet_video_thumb/')
            ) {
              old?.dispose()
              continue
            }

            const id =
              article && !isQuotedContent(video)
                ? page.resolveArticleEntryId(article)
                : undefined
            const mode = settings.preferences.value.resume
            const mediaId =
              viewer
              && id
              && mode !== RESUME_MODES.off
              && getSource(location.href)
                ? findProgressId(
                    video,
                    page.snapshot.value.posts.find(item => item.id === id),
                  )
                : undefined
            const key = JSON.stringify([
              mode,
              mediaId,
              location.href,
              viewer,
              id,
              src,
              // Responsive poster changes keep the same playback session.
              findPosterId(video.poster) ?? video.poster,
            ])

            if (old?.key === key && old.player === player) {
              old.attach()
              continue
            }

            old?.dispose()
            sessions.set(video, mount(video, player, key, id, viewer, mediaId))
          }
        }

        const unsubscribe = page.observe(scan)
        const stopResume = watch(() => settings.preferences.value.resume, scan)
        const stop = watch(
          () => settings.preferences.value.pauseOffscreen,
          () => {
            for (const session of sessions.values()) {
              session.playback.evaluate()
            }
          },
        )

        cleanup(() => {
          unsubscribe()
          stopResume()
          stop()
          observer.disconnect()

          for (const session of sessions.values()) {
            session.dispose()
          }
        })
      },
      { immediate: true },
    )
  })
}
