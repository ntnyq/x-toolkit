<script lang="ts" setup>
import { useMediaQuery } from '@vueuse/core'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import HelpDisclosure from '~/components/shared/HelpDisclosure.vue'
import { Field } from '~/components/ui/field'
import { Label } from '~/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import { logger } from '~/utils/logger'
import { useDownloadPreferences } from '../composables/useDownloadPreferences'
import {
  DOWNLOAD_BUTTON_POSITION_OPTIONS,
  MAX_CONCURRENCY,
  MIXED_MEDIA_PRIORITY_OPTIONS,
  QUALITY_OPTIONS,
} from '../constants/download'
import {
  concurrencySetting,
  downloadButtonPositionSetting,
  gifDownloadFormatSetting,
  mixedMediaPrioritySetting,
  qualitySetting,
  saveAsSetting,
  toolbarButtonSetting,
} from '../utils/downloadPreferences'
import {
  normalizeDownloadButtonPosition,
  normalizeGifDownloadFormat,
  normalizeMixedMediaPriority,
  normalizeQuality,
} from '../utils/preferences'
import FilenameSettings from './FilenameSettings.vue'

/**
 * Keep the save indicator in the narrow header alongside the section picker.
 */
const isNarrow = useMediaQuery('(width < 48rem)')

/**
 * Shared settings and initial read status for the entire form.
 */
const { preferences, isReady, preferenceError } = useDownloadPreferences()

/**
 * Blocks overlapping writes from the download controls.
 */
const isSaving = shallowRef(false)
/**
 * Localized failure from the last write, cleared on the next attempt.
 */
const requestError = shallowRef('')

/**
 * Settings-specific context for storage errors.
 */
const log = logger.withTag('settings')

/**
 * Runs one storage write once the initial settings have loaded.
 *
 * @param save - Deferred write for the control that changed.
 */
async function savePreference(save: () => Promise<void>) {
  if (!isReady.value || isSaving.value) {
    return
  }

  isSaving.value = true
  requestError.value = ''

  try {
    await save()
    toast.success(i18n.t('settings.saved'))
  } catch (error) {
    log.warn('Could not save download preferences', error)
    requestError.value = i18n.t('settings.saveFailed')
  } finally {
    isSaving.value = false
  }
}

/**
 * Stores whether each download should prompt for a destination.
 *
 * @param value - Whether to prompt for a save location.
 */
function updateSaveAs(value: boolean) {
  return savePreference(() => saveAsSetting.setValue(value))
}

/**
 * Stores the user's opt-in to the post download button.
 *
 * @param value - Whether to show the download button on posts.
 */
function updateToolbarButton(value: boolean) {
  return savePreference(() => toolbarButtonSetting.setValue(value))
}

/**
 * Normalizes the selected post layout position before saving it.
 *
 * @param value - Placement selected in the post button settings.
 */
function updateDownloadButtonPosition(value: string) {
  return savePreference(() =>
    downloadButtonPositionSetting.setValue(
      normalizeDownloadButtonPosition(value),
    ),
  )
}

/**
 * Saves the preferred rendition for media without a manual selection.
 *
 * @param value - Quality preference selected for automatic downloads.
 */
function updateQuality(value: string) {
  return savePreference(() => qualitySetting.setValue(normalizeQuality(value)))
}

/**
 * Saves the selection rule for double-clicking the post download icon.
 *
 * @param value - Media priority selected in the download settings.
 */
function updateMixedMediaPriority(value: string) {
  return savePreference(() =>
    mixedMediaPrioritySetting.setValue(normalizeMixedMediaPriority(value)),
  )
}

/**
 * Stores whether X animations should be converted to GIF.
 *
 * @param value - Output format selected for animated posts.
 */
function updateGifDownloadFormat(value: string) {
  return savePreference(() =>
    gifDownloadFormatSetting.setValue(normalizeGifDownloadFormat(value)),
  )
}

/**
 * Saves the maximum number of simultaneous transfers.
 *
 * @param value - Transfer count selected from 1 through MAX_CONCURRENCY.
 */
function updateConcurrency(value: number) {
  return savePreference(() => concurrencySetting.setValue(value))
}
</script>

<template>
  <section>
    <div class="md:mb-3 md:flex md:items-center md:justify-between md:gap-3">
      <h2 class="text-xl font-semibold">{{ i18n.t('settings.downloads') }}</h2>
      <Teleport
        :disabled="!isNarrow"
        to="#download-status"
        defer
        ><span
          v-if="isReady && !preferenceError && !requestError"
          :class="
            isSaving
              ? 'text-muted-foreground'
              : 'text-[light-dark(#047857,#34d399)]'
          "
          role="status"
          class="flex items-center gap-1 text-xs"
          ><UiIcon
            name="check"
            class="size-3"
          />{{
            i18n.t(isSaving ? 'common.saving' : 'settings.savedShort')
          }}</span
        ></Teleport
      >
    </div>
    <Field
      orientation="horizontal"
      class="flex items-center justify-between gap-4 border-b py-4"
    >
      <div class="min-w-0 space-y-1.5">
        <Label
          for="new-post-ui"
          class="text-sm"
          >{{ i18n.t('settings.newUi') }}</Label
        >

        <p
          v-if="preferences.useNewUi"
          class="text-xs/relaxed text-muted-foreground"
        >
          {{ i18n.t('settings.newUiHelp') }}
        </p>
        <p
          v-else
          id="post-bar-help"
          class="text-xs/relaxed text-muted-foreground"
        >
          {{ i18n.t('postBar.downloadHelp') }}
        </p>
      </div>
      <Switch
        @update:model-value="updateToolbarButton"
        :model-value="preferences.useNewUi"
        :disabled="!isReady || isSaving"
        :aria-describedby="
          preferences.useNewUi ? 'new-post-ui-help' : 'post-bar-help'
        "
        id="new-post-ui"
        class="mt-0.5 shrink-0"
      />
    </Field>
    <Field
      v-if="preferences.useNewUi"
      orientation="horizontal"
      class="grid grid-cols-[minmax(0,1fr)_minmax(8rem,min(46%,11rem))] items-center gap-4 border-b py-2.5 md:py-3"
    >
      <Label
        for="download-button-position"
        class="text-sm"
      >
        {{ i18n.t('settings.downloadButtonPosition') }}
      </Label>
      <Select
        @update:model-value="updateDownloadButtonPosition"
        :model-value="preferences.downloadButtonPosition"
        :disabled="!isReady || isSaving"
      >
        <SelectTrigger
          id="download-button-position"
          aria-describedby="download-button-position-help"
          class="text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="option in DOWNLOAD_BUTTON_POSITION_OPTIONS"
            :key="option.value"
            :value="option.value"
            >{{ i18n.t(option.label) }}</SelectItem
          >
        </SelectContent>
      </Select>
    </Field>
    <Field
      v-if="preferences.useNewUi"
      orientation="horizontal"
      class="grid grid-cols-[minmax(0,1fr)_minmax(8rem,min(46%,11rem))] items-center gap-4 border-b py-2.5 md:py-3"
    >
      <Label
        for="mixed-media-priority"
        class="text-sm"
      >
        {{ i18n.t('settings.mixedMediaPriority') }}
      </Label>
      <Select
        @update:model-value="updateMixedMediaPriority"
        :model-value="preferences.mixedMediaPriority"
        :disabled="!isReady || isSaving"
      >
        <SelectTrigger
          id="mixed-media-priority"
          aria-describedby="mixed-media-priority-help"
          class="text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="option in MIXED_MEDIA_PRIORITY_OPTIONS"
            :key="option.value"
            :value="option.value"
            >{{ i18n.t(option.label) }}</SelectItem
          >
        </SelectContent>
      </Select>
    </Field>
    <Field
      orientation="horizontal"
      class="grid grid-cols-[minmax(0,1fr)_minmax(8rem,min(46%,11rem))] items-center gap-4 border-b py-2.5 md:py-3"
    >
      <Label
        for="default-quality"
        class="text-sm"
        >{{ i18n.t('settings.defaultQuality') }}</Label
      >
      <Select
        @update:model-value="updateQuality"
        :model-value="preferences.quality"
        :disabled="!isReady || isSaving"
      >
        <SelectTrigger
          id="default-quality"
          aria-describedby="default-quality-help"
          class="text-xs"
          ><SelectValue
        /></SelectTrigger>
        <SelectContent
          ><SelectItem
            v-for="option in QUALITY_OPTIONS"
            :key="option.value"
            :value="option.value"
            >{{ i18n.t(option.label) }}</SelectItem
          ></SelectContent
        >
      </Select>
    </Field>
    <Field
      orientation="horizontal"
      class="grid grid-cols-[minmax(0,1fr)_minmax(8rem,min(46%,11rem))] items-center gap-4 border-b py-2.5 md:py-3"
    >
      <Label
        for="gif-download-format"
        class="text-sm"
      >
        {{ i18n.t('settings.gifDownloadFormat') }}
      </Label>
      <Select
        @update:model-value="updateGifDownloadFormat"
        :model-value="preferences.gifDownloadFormat"
        :disabled="!isReady || isSaving"
      >
        <SelectTrigger
          id="gif-download-format"
          aria-describedby="gif-download-format-help"
          class="text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="mp4">{{ i18n.t('settings.gifAsMp4') }}</SelectItem>
          <SelectItem value="gif">{{ i18n.t('settings.gifAsGif') }}</SelectItem>
        </SelectContent>
      </Select>
    </Field>
    <Field
      orientation="horizontal"
      class="grid grid-cols-[minmax(0,1fr)_minmax(8rem,min(46%,11rem))] items-center gap-4 border-b py-2.5 md:py-3"
    >
      <Label
        for="download-concurrency"
        class="text-sm"
        >{{ i18n.t('settings.concurrentDownloads') }}</Label
      >
      <Select
        @update:model-value="updateConcurrency"
        :model-value="preferences.concurrency"
        :disabled="!isReady || isSaving"
      >
        <SelectTrigger
          id="download-concurrency"
          aria-describedby="download-concurrency-help"
          class="text-xs"
          ><SelectValue
        /></SelectTrigger>
        <SelectContent
          ><SelectItem
            v-for="count in MAX_CONCURRENCY"
            :key="count"
            :value="count"
            >{{ count }}</SelectItem
          ></SelectContent
        >
      </Select>
    </Field>
    <Field
      orientation="horizontal"
      class="grid grid-cols-[minmax(0,1fr)_minmax(8rem,min(46%,11rem))] items-center gap-4 border-b py-2.5 md:py-3"
    >
      <Label
        for="save-location"
        class="text-sm/relaxed"
        >{{ i18n.t('settings.chooseSaveLocation') }}</Label
      >
      <Switch
        @update:model-value="updateSaveAs"
        :model-value="preferences.saveAs"
        :disabled="!isReady || isSaving"
        id="save-location"
        aria-describedby="save-location-help"
        class="justify-self-end"
      />
    </Field>
    <HelpDisclosure
      :title="i18n.t('settings.rules')"
      class="mt-2"
    >
      <p id="new-post-ui-help">{{ i18n.t('settings.newUiHelp') }}</p>
      <p
        v-if="preferences.useNewUi"
        id="download-button-position-help"
      >
        {{ i18n.t('settings.downloadButtonPositionHelp') }}
      </p>
      <p
        v-if="preferences.useNewUi"
        id="mixed-media-priority-help"
      >
        {{ i18n.t('settings.mixedMediaPriorityHelp') }}
      </p>
      <p id="default-quality-help">{{ i18n.t('settings.qualityHelp') }}</p>
      <p id="gif-download-format-help">
        {{ i18n.t('settings.gifDownloadFormatHelp') }}
      </p>
      <p id="download-concurrency-help">
        {{ i18n.t('settings.concurrencyHelp') }}
      </p>
      <p id="save-location-help">
        {{ i18n.t('settings.saveLocationHelp') }}
      </p></HelpDisclosure
    >
    <p
      v-if="preferenceError || requestError"
      role="alert"
      class="text-xs text-destructive"
    >
      {{ preferenceError || requestError }}
    </p>
  </section>
  <FilenameSettings
    :template="preferences.filenameTemplate"
    :disabled="!isReady"
  />
</template>
