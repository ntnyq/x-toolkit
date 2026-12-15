<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Label } from '~/components/ui/label'
import { useTheme } from '~/composables/useTheme'
import { QUALITY_OPTIONS } from '~/features/preferences/constants'
import { normalizeQuality } from '~/features/preferences/preferences'
import { useDownloadPreferences } from '~/features/preferences/useDownloadPreferences'
import { BroadcastReplayResponseSchema } from '~/schemas/replay/response'
import { useReplayDownload } from './useReplayDownload'
import type { BroadcastReplay } from '~/utils/replay/broadcast'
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

/**
 * Validated broadcast and playlist restored for this replay tab.
 */
const replay = shallowRef<BroadcastReplay>()
/**
 * Quality chosen for this replay; falls back to the saved quality until changed.
 */
const selectedQuality = shallowRef<ReplayQualityPreference>()
/**
 * Whether the page is waiting for its captured replay source.
 */
const isLoading = shallowRef(true)
const sourceError = shallowRef('')

/**
 * Host of the captured playlist, used to request optional origin access.
 */
const replayHost = computed(() =>
  replay.value ? new URL(replay.value.playlist).hostname : '',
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
} = useReplayDownload(
  () => replay.value,
  quality,
  () => (isReady.value ? preferences.value : undefined),
)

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
 * Restores and validates the replay associated with this extension tab.
 */
async function loadReplay() {
  isLoading.value = true
  sourceError.value = ''

  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: 'get-broadcast-replay-v1',
    })

    const result = v.safeParse(BroadcastReplayResponseSchema, response)

    replay.value =
      result.success && result.output.ok ? result.output.replay : undefined
  } catch {
    // Reloading the source tab can restore capture.
  } finally {
    isLoading.value = false

    if (!replay.value) {
      sourceError.value = i18n.t('replay.sourceUnavailable')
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

onMounted(async () => {
  await loadReplay()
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
          {{ i18n.t('replay.title') }}
        </h1>
        <a
          v-if="replay"
          :href="`https://x.com/i/broadcasts/${replay.post.broadcastId}`"
          target="_blank"
          rel="noreferrer"
          class="block break-words text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {{ replay.post.text || replay.post.broadcastId }}
        </a>
      </header>
      <p
        v-if="isLoading"
        role="status"
        class="text-sm text-muted-foreground"
      >
        {{ i18n.t('replay.validating') }}
      </p>
      <template v-if="replay">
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
            {{ i18n.t('replay.download') }}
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
        @click="loadReplay"
        v-if="!isLoading && !replay"
        variant="outline"
      >
        {{ i18n.t('common.refresh') }}
      </Button>
    </section>
  </main>
</template>
