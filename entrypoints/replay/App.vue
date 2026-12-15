<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Label } from '~/components/ui/label'
import { useTheme } from '~/composables/useTheme'
import { useDownloadPreferences } from '~/features/preferences/composables/useDownloadPreferences'
import { QUALITY_OPTIONS } from '~/features/preferences/constants'
import { normalizeQuality } from '~/features/preferences/utils/preferences'
import {
  BroadcastReplayResponseSchema,
  HlsVideoResponseSchema,
} from '~/schemas/replay/response'
import { useReplayDownload } from './useReplayDownload'
import type { HlsSource } from '~/schemas/replay/video'
import type {
  ReplayQualityPreference,
  ReplayRendition,
} from '~/utils/replay/playlist'

/**
 * Extension accent variables applied to the replay page.
 */
const { themeStyle } = useTheme()
/**
 * Saved quality and filename settings loaded before the replay can be downloaded.
 */
const { preferences, isReady, preferenceError } = useDownloadPreferences()

const source = shallowRef<HlsSource>()
/**
 * Quality chosen for this replay; falls back to the saved quality until changed.
 */
const selectedQuality = shallowRef<ReplayQualityPreference>()
/**
 * Whether the page is waiting for its captured replay source.
 */
const isLoading = shallowRef(true)
const sourceError = shallowRef('')

const postLink = computed(() => {
  const item = source.value

  if (!item) {
    return
  }

  if ('post' in item) {
    return {
      href: `https://x.com/i/broadcasts/${item.post.broadcastId}`,
      label: item.post.text || item.post.broadcastId,
    }
  }

  return {
    href: `https://x.com/i/status/${item.postId}`,
    label: `${item.author ? `@${item.author}` : item.postId} · ${i18n.t('video.number', [item.mediaIndex])}`,
  }
})
/**
 * Host of the captured playlist, used to request optional origin access.
 */
const replayHost = computed(() =>
  source.value ? new URL(source.value.playlist).hostname : '',
)
/**
 * Effective quality for the next download, including a page-local override if set.
 */
const quality = computed(
  () => selectedQuality.value ?? preferences.value.quality,
)

const {
  isRunning,
  progress,
  activeRendition,
  renditionRetry,
  errorMessage,
  cancel,
  startReplayDownload,
  retry,
} = useReplayDownload({
  getSource: () => source.value,
  quality,
  getPreferences: () => (isReady.value ? preferences.value : undefined),
})

/**
 * Localized status text with segment counts during fetching.
 */
const progressLabel = computed(() => {
  const state = progress.value

  if (state?.phase === 'fetching') {
    return i18n.t('replay.fetching', [state.completed, state.total])
  }

  return state ? i18n.t(`replay.${state.phase}`) : ''
})

const isVideo = location.hash.startsWith('#video/')
const title = i18n.t(isVideo ? 'video.downloadHls' : 'replay.title')

/**
 * Additional resolution caps offered for replay downloads.
 */
const LOWER_RESOLUTIONS = ['480p', '360p']

/**
 * Formats a replay rendition for display.
 *
 * @param rendition - Advertised media rendition.
 * @param rendition.width - Frame width in pixels, or zero when unknown.
 * @param rendition.height - Frame height in pixels, or zero when unknown.
 * @param rendition.bitrate - Advertised bandwidth in bits per second.
 * @returns A bitrate label in kilobits per second, prefixed by dimensions when known.
 */
function formatRendition({ width, height, bitrate }: ReplayRendition) {
  const rate = i18n.t('replay.bitrate', [Math.round(bitrate / 1000)])

  return width && height ? `${width} × ${height} · ${rate}` : rate
}

/**
 * The background resolves the source from this task tab’s URL.
 */
async function loadSource() {
  isLoading.value = true
  sourceError.value = ''

  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: isVideo ? 'get-hls-video-v1' : 'get-broadcast-replay-v1',
    })

    if (isVideo) {
      const result = v.safeParse(HlsVideoResponseSchema, response)

      source.value =
        result.success && result.output.ok ? result.output.video : undefined
    } else {
      const result = v.safeParse(BroadcastReplayResponseSchema, response)

      source.value =
        result.success && result.output.ok ? result.output.replay : undefined
    }
  } catch {
    // Reloading the source tab can restore capture.
  } finally {
    isLoading.value = false

    if (!source.value) {
      sourceError.value = i18n.t(
        isVideo ? 'video.sourceUnavailable' : 'replay.sourceUnavailable',
      )
    }
  }
}

/**
 * Updates the quality override and clears any retry tied to the former quality.
 *
 * @param event - Change event from the replay quality selector.
 */
function selectQuality(event: Event) {
  if (event.target instanceof HTMLSelectElement) {
    const value = event.target.value

    selectedQuality.value =
      value === '480p' || value === '360p' ? value : normalizeQuality(value)
  }
}

onMounted(() => {
  document.title = `${title} · ${i18n.t('extension.name')}`

  return loadSource()
})
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background px-4 py-8 text-foreground font-sans sm:py-14"
  >
    <section
      class="mx-auto max-w-lg space-y-5 rounded-xl border border-border bg-card p-5 sm:p-7"
    >
      <header class="space-y-2">
        <h1 class="text-xl font-semibold">
          {{ title }}
        </h1>
        <a
          v-if="postLink"
          :href="postLink.href"
          target="_blank"
          rel="noreferrer"
          class="block break-words text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {{ postLink.label }}
        </a>
      </header>
      <p
        v-if="isLoading"
        role="status"
        class="text-sm text-muted-foreground"
      >
        {{ i18n.t('replay.validating') }}
      </p>
      <template v-if="source">
        <p class="text-sm text-muted-foreground">
          {{ i18n.t('replay.instructions', [replayHost]) }}
        </p>
        <div class="grid gap-2">
          <Label for="replay-quality">{{ i18n.t('replay.quality') }}</Label>
          <select
            @change="selectQuality"
            :value="quality"
            :disabled="isRunning"
            id="replay-quality"
            class="min-h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            <option
              v-for="option in QUALITY_OPTIONS"
              :key="option.value"
              :value="option.value"
            >
              {{ i18n.t(option.label) }}
            </option>
            <option
              v-for="resolution in LOWER_RESOLUTIONS"
              :key="resolution"
              :value="resolution"
            >
              {{ i18n.t('replay.preferResolution', [resolution]) }}
            </option>
          </select>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button
            @click="startReplayDownload"
            :disabled="isRunning || !isReady"
          >
            <UiIcon name="download" />
            {{ i18n.t(isVideo ? 'download.video' : 'replay.download') }}
          </Button>
          <Button
            @click="cancel"
            v-if="isRunning"
            variant="outline"
          >
            {{ i18n.t('common.cancel') }}
          </Button>
        </div>
        <progress
          v-if="progress?.phase === 'fetching'"
          :value="progress.completed"
          :max="progress.total"
          :aria-label="progressLabel"
          class="h-2 w-full accent-primary"
        />
        <p
          v-if="activeRendition"
          class="text-sm text-muted-foreground"
        >
          {{
            i18n.t('replay.actualQuality', [formatRendition(activeRendition)])
          }}
        </p>
        <p
          v-if="progressLabel"
          role="status"
          class="text-sm text-muted-foreground"
        >
          {{ progressLabel }}
        </p>
      </template>
      <p
        v-if="sourceError || errorMessage || preferenceError"
        role="alert"
        class="text-sm text-destructive"
      >
        {{ sourceError || errorMessage || preferenceError }}
      </p>
      <Button
        @click="retry"
        v-if="renditionRetry"
        variant="outline"
      >
        {{
          i18n.t('replay.tryRendition', [
            formatRendition(renditionRetry.rendition),
          ])
        }}
      </Button>
      <Button
        @click="loadSource"
        v-if="!isLoading && !source"
        variant="outline"
      >
        {{ i18n.t('common.refresh') }}
      </Button>
    </section>
  </main>
</template>
