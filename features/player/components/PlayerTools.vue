<script lang="ts" setup>
import {
  Camera,
  PictureInPicture2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from '@lucide/vue'
import { useTimeoutFn } from '@vueuse/core'
import { i18n } from '#i18n'
import { browser } from '#imports'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { Label } from '~/components/ui/label'
import { Slider } from '~/components/ui/slider'
import { Switch } from '~/components/ui/switch'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import { usePageTheme } from '~/entrypoints/content/usePageTheme'
import { createImageDownloadRequest } from '~/features/downloads'
import { useQuickDownload } from '~/features/media-selection'
import { useDownloadPreferences } from '~/features/preferences'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { PLAYER_RATES } from '~/schemas/preference/player'
import { playerActions } from '../utils/commands'
import { saveFrame } from '../utils/frame'
import { findPictureInPictureButton, isPlaybackSurface } from '../utils/native'
import { findNextRate, findPlayerKey, findSeekTarget } from '../utils/playback'
import type { PlayerPreferences } from '~/schemas/preference/player'
import type { MediaPost } from '~/types/video'
import type { bindPlayback } from '../utils/playback'

/**
 * Inputs scoped to the lifetime of a single video source.
 */
const props = defineProps<{
  /**
   * Media element that owns keyboard focus.
   */
  video: HTMLVideoElement
  /**
   * Native player including its controls.
   */
  player: HTMLElement
  /**
   * User adjustments shared with automatic playback handling.
   */
  playback: ReturnType<typeof bindPlayback>
  /**
   * Verified post, absent for quotes.
   */
  post?: MediaPost
  /**
   * Matched one-based gallery position.
   */
  index?: number
  /**
   * Live settings for shortcuts and the launcher.
   */
  preferences: PlayerPreferences
  /**
   * Only one player may own the open panel.
   */
  expanded: boolean
  /**
   * Cancels asynchronous feedback on recycling.
   */
  signal: AbortSignal
}>()

/**
 * Requests handled by the shared page controller.
 */
const emit = defineEmits<{
  /**
   * Changes the active panel.
   */
  toggle: [open: boolean]
  /**
   * Opens the existing post selection flow.
   */
  download: []
}>()

/**
 * Page brightness and extension accent follow the floating panel.
 */
const pageTheme = usePageTheme()
/**
 * Accent variables inherited by the top-layer popover.
 */
const { themeStyle } = useTheme()
/**
 * Replace the previous dismissal deadline on successive shortcuts.
 */
const { start } = useTimeoutFn(dismissFeedback, 1800, { immediate: false })

/**
 * Download preferences shared across all visible player entries.
 */
const { preferences: downloadPreferences, isReady } = useDownloadPreferences()
/**
 * Reuse validated requests without renumbering a mixed gallery.
 */
const {
  quickRequests,
  submit,
  duplicateRequests,
  message,
  requestError,
  isPending,
} = useQuickDownload({
  getPost: () => props.post,
  getQuality: () => downloadPreferences.value.quality,
})

/**
 * Keyboard return target when the panel closes.
 */
const launcherRef = useTemplateRef('launcherRef')
/**
 * Top-layer element escapes the native player's clipping boundary.
 */
const panelRef = useTemplateRef('panelRef')

// Keep tooltips in the player's top layer and inside its shadow root.
provideOverlayTarget(panelRef)

/**
 * Pointer or keyboard presence in the native controls.
 */
const isVisible = shallowRef(props.player.matches(':hover,:focus-within'))
/**
 * Short-lived, non-interactive result shown over the current video.
 */
const feedback = shallowRef('')

/**
 * Values displayed while the panel is open.
 */
const state = shallowRef(readState())

/**
 * Localized player messages.
 */
const { t } = i18n
/**
 * Stable DOM node for this binding, replaced by remounting on source changes.
 */
const media = props.video

/**
 * Delivers feedback only to the originating media.
 * @param text - Translated result or current value.
 */
function notify(text: string) {
  if (props.signal.aborted) {
    return
  }

  feedback.value = text
  start()
}

/**
 * Snapshot updated by media events, without polling playback time.
 */
function readState() {
  return {
    volume: Math.round(props.video.volume * 100),
    muted: props.video.muted,
    rate: props.video.playbackRate,
    loop: props.video.loop,
    vod: Number.isFinite(props.video.duration),
    pip: document.pictureInPictureElement === props.video,
    canPip:
      Boolean(findPictureInPictureButton(props.video))
      || (document.pictureInPictureEnabled
        && !props.video.disablePictureInPicture
        && props.video.readyState >= 1
        && props.video.videoWidth > 0
        && typeof props.video.requestPictureInPicture === 'function'),
  }
}

/**
 * Refresh native changes, including browser-initiated PiP exit.
 */
function refresh() {
  state.value = readState()
}

/**
 * End the status announcement after the last adjustment.
 */
function dismissFeedback() {
  feedback.value = ''
}

/**
 * Prefer the space beside the media and switch to a single column below it.
 */
function position() {
  const box = panelRef.value

  if (!box) {
    return
  }

  const rect = media.getBoundingClientRect()
  // Keep an eight-pixel gutter between the card, the video and viewport edges.
  const gap = 8
  const maxLeft = innerWidth - box.offsetWidth - gap
  const maxTop = innerHeight - box.offsetHeight - gap
  let left = rect.left
  let top = rect.top

  if (rect.right + gap <= maxLeft) {
    left = rect.right + gap
  } else if (rect.left >= box.offsetWidth + 2 * gap) {
    left = rect.left - box.offsetWidth - gap
  } else if (
    rect.bottom + gap > maxTop
    && rect.top >= box.offsetHeight + 2 * gap
  ) {
    top = rect.top - box.offsetHeight - gap
  } else {
    top = rect.bottom + gap
  }

  box.style.left = `${Math.max(gap, Math.min(left, maxLeft))}px`
  box.style.top = `${Math.max(gap, Math.min(top, maxTop))}px`
}

/**
 * Return keyboard focus to the originating launcher.
 */
function close() {
  emit('toggle', false)
  launcherRef.value?.focus()
}

/**
 * Explicit volume adjustments alone update persistent preferences.
 * @param percent - Slider position in percent, omitted for mute toggles.
 */
function adjust(percent?: number) {
  if (percent === undefined) {
    media.muted = !media.muted
  } else {
    media.volume = Math.min(100, Math.max(0, percent)) / 100
  }

  props.playback.remember()
  refresh()
  notify(`${media.muted ? `${t('player.mute')} ` : ''}${state.value.volume}%`)
}

/**
 * Temporary rate for the current source.
 * @param rate - Selected preset.
 */
function setRate(rate: number) {
  props.playback.setRate(rate)
  refresh()
  notify(`${rate}×`)
}

/**
 * Preserve the existing chooser for HLS, permission issues and duplicates.
 * @param posterOnly - Request the cover of the same verified gallery item.
 */
async function download(posterOnly = false) {
  if (!props.index || isPending.value) {
    return
  }

  const request =
    posterOnly && props.post
      ? createImageDownloadRequest(props.post, props.index)
      : quickRequests.value.find(item => item.mediaIndex === props.index)

  if (
    !request
    || !isReady.value
    || request.type === DOWNLOAD_MESSAGES.downloadHls
  ) {
    emit('download')

    return
  }

  await submit(request)

  if (props.signal.aborted) {
    return
  }

  if (duplicateRequests.value.length || requestError.value) {
    emit('download')
  }

  notify(requestError.value || message.value)
}

/**
 * Keep gesture-sensitive browser APIs on the original event stack.
 * @param action - Button or keyboard operation.
 * @param event - Trusted keyboard or pointer activation.
 */
async function execute(
  action: 'p' | 's' | 'd' | ' ' | 'settings',
  event: Event,
) {
  if (!event.isTrusted || props.signal.aborted) {
    return
  }

  try {
    if (action === 'p') {
      if (document.pictureInPictureElement === media) {
        await document.exitPictureInPicture()
        notify(t('player.exitPip'))
      } else {
        const nativeButton = findPictureInPictureButton(media)

        if (
          nativeButton
          && (media.disablePictureInPicture
            || !document.pictureInPictureEnabled
            || typeof media.requestPictureInPicture !== 'function')
        ) {
          nativeButton.click()

          return
        }

        await media.requestPictureInPicture()
        notify(t('player.pip'))
      }
    } else if (action === 's') {
      const id = props.post
        ? [props.post.author, props.post.id, props.index]
            .filter(Boolean)
            .join('_')
        : 'video'

      notify(t(await saveFrame(media, id, props.signal)))
    } else if (action === 'd') {
      if (props.expanded) {
        close()
      }

      await download()
    } else if (action === 'settings') {
      const result = await browser.runtime.sendMessage({
        type: PREFERENCE_MESSAGES.openSettings,
        section: 'player',
      })

      if (!result?.ok) {
        notify(t('errors.actionFailed'))
      }
    } else if (media.paused) {
      props.playback.unmute()
      await media.play()
      notify(t('common.resume'))
    } else {
      media.pause()
      notify(t('common.pause'))
    }
  } catch {
    notify(t('errors.actionFailed'))
  }
}

// Share the toolbar's gesture handlers and duplicate checks with the palette.
playerActions.set(media, () => {
  const current = readState()
  const rate = current.vod
    ? (findNextRate(current.rate, 'increase') ?? PLAYER_RATES[0])
    : undefined
  const index = props.index
  const isAvailable = !!index && !isPending.value && isReady.value

  return {
    floating: current.pip,
    pip:
      current.pip || current.canPip ? event => execute('p', event) : undefined,
    frame:
      media.readyState >= 2
      && media.videoWidth
      && media.videoHeight
      && !media.mediaKeys
        ? event => execute('s', event)
        : undefined,
    video: isAvailable ? event => execute('d', event) : undefined,
    postId: props.post?.id,
    poster:
      isAvailable && props.post && createImageDownloadRequest(props.post, index)
        ? () => download(true)
        : undefined,
    rate,
    currentRate: state.value.rate,
    /**
     * Reuse the temporary rate control without changing saved defaults.
     */
    changeRate() {
      if (rate) {
        setRate(rate)
      }
    },
  }
})
onScopeDispose(() => playerActions.delete(media))

/**
 * Handle available actions after manual playback attribution on the same event.
 * @param event - Focused video keydown.
 */
function onKeyDown(event: KeyboardEvent) {
  const key = findPlayerKey(event, media)

  if (!key) {
    return
  }

  const current = readState()

  if (key === 'arrowleft' || key === 'arrowright') {
    const target = findSeekTarget(media, key === 'arrowleft' ? -5 : 5)

    if (target === undefined) {
      return
    }

    media.currentTime = target
    notify(
      `${Math.floor(target / 60)}:${String(Math.floor(target % 60)).padStart(
        2,
        '0',
      )}`,
    )
  } else if (key === 'arrowup' || key === 'arrowdown') {
    adjust(current.volume + (key === 'arrowup' ? 5 : -5))
  } else if (key === 'm') {
    adjust()
  } else if (key === '[' || key === ']') {
    const rate = findNextRate(
      media.playbackRate,
      key === ']' ? 'increase' : 'decrease',
    )

    if (!current.vod || !rate) {
      return
    }

    setRate(rate)
  } else if (
    key === ' '
    || key === 's'
    || (key === 'p' && (current.canPip || current.pip))
    || (key === 'd' && props.index)
  ) {
    execute(key, event)
  } else {
    return
  }

  event.preventDefault()
  event.stopImmediatePropagation()
}

/**
 * Update the local loop switch synchronously since loop has no media event.
 * @param enabled - Temporary repeat choice.
 */
function setLoop(enabled: boolean) {
  props.playback.loop(enabled)
  refresh()
}

for (const name of [
  'loadedmetadata',
  'durationchange',
  'resize',
  'volumechange',
  'ratechange',
  'enterpictureinpicture',
  'leavepictureinpicture',
]) {
  media.addEventListener(name, refresh, { signal: props.signal })
}

for (const name of [
  'pointerenter',
  'focusin',
  'touchstart',
  'pointerleave',
  'focusout',
]) {
  props.player.addEventListener(
    name,
    () => {
      isVisible.value = name !== 'pointerleave' && name !== 'focusout'
    },
    { signal: props.signal },
  )
}

props.player.addEventListener(
  'click',
  event => {
    if (
      event.isTrusted
      && event.target instanceof Element
      && isPlaybackSurface(event.target, media)
      && props.player.querySelectorAll('video').length === 1
      && props.preferences.keyboardShortcuts
    ) {
      media.focus({ preventScroll: true })
    }
  },
  { capture: true, signal: props.signal },
)
watch(
  () => props.preferences.keyboardShortcuts,
  (enabled, _, cleanup) => {
    if (!enabled) {
      return
    }

    const previous = media.getAttribute('tabindex')

    media.tabIndex = 0
    // X consumes keys during document capture. Listen earlier only while this
    // video owns focus, and release the listener before another target receives keys.
    const focus = () => window.addEventListener('keydown', onKeyDown, true)
    const blur = () => window.removeEventListener('keydown', onKeyDown, true)

    media.addEventListener('focus', focus)
    media.addEventListener('blur', blur)

    if (document.activeElement === media) {
      focus()
    }

    cleanup(() => {
      blur()
      media.removeEventListener('focus', focus)
      media.removeEventListener('blur', blur)

      if (previous === null) {
        media.toggleAttribute('tabindex', false)
      } else {
        media.setAttribute('tabindex', previous)
      }
    })
  },
  { immediate: true },
)

watch(
  () => props.expanded,
  (expanded, _, cleanup) => {
    const box = panelRef.value

    if (!expanded || !box) {
      return
    }

    props.playback.prepareVolume()
    refresh()

    if (typeof box.showPopover === 'function') {
      box.showPopover()
    } else {
      box.removeAttribute('popover')
    }

    position()
    box.focus({ preventScroll: true })
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }

    // Intersection ratios stay constant as a fully visible player moves during scrolling.
    const reposition = () => position()

    window.addEventListener('scroll', reposition, options)
    window.addEventListener('resize', reposition, options)
    document.addEventListener(
      'fullscreenchange',
      () => {
        if (
          typeof box.showPopover === 'function'
          && !box.matches(':popover-open')
        ) {
          box.showPopover()
        }

        position()
      },
      options,
    )
    document.addEventListener(
      'pointerdown',
      event => {
        if (!event.composedPath().includes(box.getRootNode())) {
          emit('toggle', false)
        }
      },
      options,
    )
    cleanup(() => controller.abort())
  },
  { flush: 'post' },
)
watch(
  () => props.preferences.showToolsButton,
  show => {
    if (!show && props.expanded) {
      emit('toggle', false)
    }
  },
)
</script>

<template>
  <div
    :style="themeStyle"
    :data-xtk-theme="pageTheme"
    class="font-sans text-sm text-foreground"
  >
    <Button
      @click.stop.prevent="emit('toggle', !expanded)"
      v-if="preferences.showToolsButton"
      ref="launcherRef"
      :aria-label="t('player.tools')"
      :title="t('player.tools')"
      :aria-expanded="expanded"
      :class="
        isVisible || expanded
          ? 'pointer-events-auto'
          : 'pointer-events-none opacity-0'
      "
      size="icon"
      type="button"
      class="absolute top-3 right-3 grid size-9 place-items-center rounded-full bg-black/75 text-white hover:bg-black/90 shadow-sm transition-opacity focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-2"
    >
      <SlidersHorizontal class="size-5" />
    </Button>
    <div
      @keydown.esc.stop.prevent="close"
      v-if="expanded"
      ref="panelRef"
      :aria-label="t('player.tools')"
      popover="manual"
      role="dialog"
      tabindex="-1"
      class="pointer-events-auto fixed inset-auto m-0 max-h-[calc(100dvh-16px)] w-80 max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border bg-background p-4 text-foreground shadow-xl outline-none"
    >
      <header class="flex items-center justify-between">
        <strong>{{ t('player.tools') }}</strong>
        <div>
          <HintTooltip :text="t('common.settings')"
            ><Button
              @click="execute('settings', $event)"
              :aria-label="t('common.settings')"
              variant="ghost"
              size="icon-sm"
              ><UiIcon name="settings" /></Button></HintTooltip
          ><HintTooltip :text="t('player.close')"
            ><Button
              @click="close"
              :aria-label="t('player.close')"
              variant="ghost"
              size="icon-sm"
              ><UiIcon name="close" /></Button
          ></HintTooltip>
        </div>
      </header>
      <div class="my-3 flex items-center gap-3">
        <HintTooltip :text="t(state.muted ? 'player.unmute' : 'player.mute')"
          ><Button
            @click="adjust()"
            :aria-label="t(state.muted ? 'player.unmute' : 'player.mute')"
            variant="secondary"
            size="icon-sm"
            ><component :is="state.muted ? VolumeX : Volume2" /></Button
        ></HintTooltip>
        <Slider
          @update:model-value="$event?.length && adjust($event[0])"
          :aria-label="t('player.volume')"
          :model-value="[state.volume]"
        /><span class="w-12 text-right tabular-nums">{{ state.volume }}%</span>
      </div>
      <fieldset :disabled="!state.vod">
        <legend class="mb-2">{{ t('player.rate') }}</legend>
        <div class="grid grid-cols-4 gap-1">
          <Button
            @click="setRate(rate)"
            v-for="rate in PLAYER_RATES"
            :key="rate"
            :variant="rate === state.rate ? 'default' : 'outline'"
            :aria-pressed="rate === state.rate"
            size="sm"
            >{{ rate }}×</Button
          >
        </div>
      </fieldset>
      <Label class="my-4 flex justify-between"
        >{{ t('player.loop')
        }}<Switch
          @update:model-value="setLoop"
          :disabled="!state.vod"
          :model-value="state.loop"
      /></Label>
      <div class="grid gap-2 border-t pt-3">
        <Button
          @click="execute('p', $event)"
          :disabled="!state.canPip && !state.pip"
          variant="secondary"
          ><PictureInPicture2 />{{
            t(state.pip ? 'player.exitPip' : 'player.pip')
          }}</Button
        >
        <p
          v-if="!state.canPip && !state.pip"
          class="text-xs text-muted-foreground"
        >
          {{ t('player.nativePip') }}
        </p>
        <HintTooltip
          :text="
            t(
              preferences.keyboardShortcuts
                ? 'player.captureHint'
                : 'player.frame',
            )
          "
          ><Button
            @click="execute('s', $event)"
            variant="secondary"
            ><Camera />{{ t('player.capture') }}</Button
          ></HintTooltip
        >
        <HintTooltip
          :text="
            t(
              preferences.keyboardShortcuts
                ? 'player.downloadHint'
                : 'player.download',
            )
          "
          ><Button
            @click="execute('d', $event)"
            :disabled="!index || isPending"
            ><UiIcon name="download" />{{ t('download.label') }}</Button
          ></HintTooltip
        >
      </div>
    </div>
    <div
      aria-live="polite"
      class="absolute inset-0 grid place-items-center"
    >
      <span
        v-if="feedback"
        class="rounded-lg bg-black/80 px-3 py-2 text-white"
        >{{ feedback }}</span
      >
    </div>
  </div>
</template>
