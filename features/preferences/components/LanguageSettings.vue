<script lang="ts" setup>
import { i18n } from '#i18n'
import { Label } from '~/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import {
  activeLocale,
  isLanguagePreference,
  LANGUAGE_NAMES,
  languagePreference,
  saveLanguage,
} from '~/utils/language'

/**
 * Prevents overlapping writes from the language selector.
 */
const isSaving = shallowRef(false)

/**
 * Indicates that the last language selection could not be saved.
 */
const hasSaveError = shallowRef(false)

/**
 * Updates the interface after the selected mode has been saved.
 * @param value - Value emitted by the language selector.
 */
async function changeLanguage(value: unknown) {
  if (
    !isLanguagePreference(value)
    || isSaving.value
    || value === languagePreference.value
  ) {
    return
  }

  isSaving.value = true
  hasSaveError.value = false

  try {
    await saveLanguage(value)
  } catch {
    hasSaveError.value = true
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <div
    class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(11rem,auto)] sm:items-center sm:gap-x-4"
  >
    <Label for="interface-language">{{ i18n.t('settings.language') }}</Label>
    <Select
      @update:model-value="changeLanguage"
      :model-value="languagePreference"
      :disabled="isSaving"
    >
      <SelectTrigger
        id="interface-language"
        class="w-full sm:w-48"
        aria-describedby="interface-language-hint"
      >
        <SelectValue>
          <template v-if="languagePreference === 'auto'">
            {{ i18n.t('settings.languageAuto') }} ·
            <span :lang="activeLocale">{{ LANGUAGE_NAMES[activeLocale] }}</span>
          </template>
          <span
            v-else
            :lang="languagePreference"
            >{{ LANGUAGE_NAMES[languagePreference] }}</span
          >
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">{{
          i18n.t('settings.languageAuto')
        }}</SelectItem>
        <SelectItem
          v-for="(name, locale) in LANGUAGE_NAMES"
          :key="locale"
          :value="locale"
          :text-value="name"
          ><span :lang="locale">{{ name }}</span></SelectItem
        >
      </SelectContent>
    </Select>
    <p
      id="interface-language-hint"
      class="text-sm text-muted-foreground sm:col-span-2 sm:row-start-2"
    >
      {{ i18n.t('settings.languageHelp') }}
    </p>
    <p
      v-if="hasSaveError"
      role="alert"
      class="text-sm text-destructive sm:col-span-2"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
  </div>
</template>
