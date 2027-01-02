<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import TaskCard from '~/components/shared/TaskCard.vue'
import { Button } from '~/components/ui/button'
import { Label } from '~/components/ui/label'
import { Progress } from '~/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { DOWNLOAD_PHASES } from '~/features/downloads/constants'
import { QUALITY_OPTIONS, useDownloadPreferences } from '~/features/preferences'
import { REPLAY_MESSAGES } from '~/schemas/replay/messageTypes'
import {
  BroadcastReplayResponseSchema,
  HlsVideoResponseSchema,
} from '~/schemas/replay/response'
import { getProgressPercent } from '~/utils/ui/progress'
import { useReplayDownload } from './useReplayDownload'
import type { HlsSource } from '~/schemas/replay/video'
import type {
  ReplayQualityPreference,
  ReplayRendition,
} from '~/utils/replay/playlist'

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
const quality = computed({
  get: () => selectedQuality.value ?? preferences.value.quality,
  set(value: ReplayQualityPreference) {
    selectedQuality.value = value
  },
})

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

  if (state?.phase === DOWNLOAD_PHASES.fetching) {
    return i18n.t('replay.fetching', [state.completed, state.total])
  }

  return state ? i18n.t(`replay.${state.phase}`) : ''
})

/**
 * Indicates a post video route rather than a broadcast replay route.
 */
const isVideo = computed(() => location.hash.startsWith('#video/'))
/**
 * Localized heading for the current download source.
 */
const title = computed(() =>
  i18n.t(isVideo.value ? 'video.downloadHls' : 'replay.title'),
)

/**
 * Additional resolution caps offered for replay downloads.
 */
const LOWER_RESOLUTIONS = ['480p', '360p'] as const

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
      type: isVideo.value
        ? REPLAY_MESSAGES.getHlsVideo
        : REPLAY_MESSAGES.getBroadcastReplay,
    })

    if (isVideo.value) {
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
        isVideo.value ? 'video.sourceUnavailable' : 'replay.playFirst',
      )
    }
  }
}

onMounted(() => {
  loadSource()
})
</script>

<template>
  <TaskCard :title>
    <template #description>
      <a
        v-if="postLink"
        :href="postLink.href"
        target="_blank"
        rel="noreferrer"
        class="block wrap-break-word text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        {{ postLink.label }}
      </a>
    </template>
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
        <Select
          v-model="quality"
          :disabled="isRunning"
        >
          <SelectTrigger id="replay-quality"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="option in QUALITY_OPTIONS"
              :key="option.value"
              :value="option.value"
            >
              {{ i18n.t(option.label) }}
            </SelectItem>
            <SelectItem
              v-for="resolution in LOWER_RESOLUTIONS"
              :key="resolution"
              :value="resolution"
            >
              {{ i18n.t('replay.preferResolution', [resolution]) }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Progress
        v-if="progress?.phase === DOWNLOAD_PHASES.fetching"
        :model-value="getProgressPercent(progress.completed, progress.total)"
        :aria-label="progressLabel"
      />
      <p
        v-if="activeRendition"
        class="text-sm text-muted-foreground"
      >
        {{ i18n.t('replay.actualQuality', [formatRendition(activeRendition)]) }}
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
      :class="sourceError ? 'text-muted-foreground' : 'text-destructive'"
      role="alert"
      class="text-sm/relaxed"
    >
      {{ sourceError || errorMessage || preferenceError }}
    </p>
    <template
      v-if="!isLoading"
      #actions
    >
      <template v-if="source">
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
      </template>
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
      >
        {{ i18n.t(isVideo ? 'common.refresh' : 'replay.checkAgain') }}
      </Button>
    </template>
  </TaskCard>
</template>
