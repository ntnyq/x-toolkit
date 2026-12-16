<script lang="ts" setup>
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import HelpDisclosure from '~/components/shared/HelpDisclosure.vue'
import SettingsSection from '~/components/shared/SettingsSection.vue'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group'
import { useTheme } from '~/composables/useTheme'
import { THEME_PRESETS } from '~/constants/theme'
import { getThemeForeground, parseThemeColor } from '~/utils/ui/theme'

/**
 * Shared theme and storage status for the preset and custom controls.
 */
const { theme, isReady, isSaving, themeError, saveTheme } = useTheme()

/**
 * Custom color text synchronized with the saved theme.
 */
const draft = shallowRef('')

/**
 * Normalized color for previewing the current input.
 */
const parsedColor = computed(() => parseThemeColor(draft.value))
/**
 * Treats empty input as an unfinished edit.
 */
const isInvalid = computed(() => !!draft.value.trim() && !parsedColor.value)
/**
 * Locks the controls during the initial read and subsequent writes.
 */
const isDisabled = computed(() => !isReady.value || isSaving.value)

/**
 * Shows confirmation only after the selected color has been saved.
 *
 * @param value - Preset ID or custom color selected for the theme.
 */
async function applyTheme(value: unknown) {
  if (typeof value === 'string' && (await saveTheme(value))) {
    toast.success(i18n.t('theme.saved'))
  }
}

watch(
  theme,
  value => {
    draft.value = parseThemeColor(value) ?? ''
  },
  { immediate: true },
)
</script>

<template>
  <SettingsSection
    :title="i18n.t('theme.title')"
    icon="palette"
  >
    <RadioGroup
      @update:model-value="applyTheme"
      :model-value="theme"
      :disabled="isDisabled"
      :aria-label="i18n.t('theme.presets')"
      class="flex flex-wrap gap-2"
    >
      <RadioGroupItem
        v-for="preset in THEME_PRESETS"
        v-slot="{ checked }"
        :key="preset.id"
        :value="preset.id"
        :aria-label="i18n.t(preset.label)"
        :title="i18n.t(preset.label)"
        class="flex size-9 items-center justify-center border-border bg-background hover:bg-secondary data-[state=checked]:border-foreground data-[state=checked]:bg-control"
      >
        <span
          :style="{
            backgroundColor: preset.color,
            color: getThemeForeground(preset.color),
          }"
          class="h-6 w-6 flex items-center justify-center border border-black/10 rounded-full"
        >
          <UiIcon
            v-if="checked"
            name="check"
          />
        </span>
      </RadioGroupItem>
    </RadioGroup>
    <HelpDisclosure :title="i18n.t('theme.custom')">
      <form
        @submit.prevent="parsedColor && applyTheme(parsedColor)"
        class="space-y-2"
      >
        <Label
          for="theme-rgb"
          class="block text-sm font-medium"
          >{{ i18n.t('theme.custom') }}</Label
        >
        <div class="flex flex-wrap items-center gap-2">
          <Input
            v-model="draft"
            :disabled="isDisabled"
            :aria-invalid="isInvalid"
            id="theme-rgb"
            name="theme-rgb"
            aria-describedby="theme-rgb-help theme-rgb-error"
            placeholder="rgb(29, 155, 240)"
            maxlength="40"
            autocomplete="off"
            spellcheck="false"
            class="min-w-0 flex-1 basis-44"
          />
          <Button
            :disabled="isDisabled || !parsedColor"
            type="submit"
          >
            {{ i18n.t('theme.apply') }}
          </Button>
        </div>
        <p
          id="theme-rgb-help"
          class="text-xs text-muted-foreground leading-relaxed"
        >
          {{ i18n.t('theme.rgbHelp') }}
        </p>
        <p
          id="theme-rgb-error"
          class="text-xs text-destructive"
          aria-live="polite"
        >
          {{ isInvalid ? i18n.t('theme.invalid') : '' }}
        </p>
        <div
          v-if="parsedColor"
          class="flex items-center gap-3 rounded-xl bg-secondary p-3"
        >
          <span
            :style="{
              backgroundColor: parsedColor,
              color: getThemeForeground(parsedColor),
            }"
            class="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold"
          >
            <UiIcon name="download" />
            {{ i18n.t('download.videos') }}
          </span>
          <span class="text-xs text-muted-foreground">{{
            i18n.t('theme.preview')
          }}</span>
        </div>
      </form>
    </HelpDisclosure>
    <p class="text-xs text-muted-foreground leading-relaxed">
      {{ i18n.t('theme.description') }}
    </p>
    <p
      v-if="themeError"
      class="text-xs text-destructive"
      role="status"
    >
      {{ themeError }}
    </p>
  </SettingsSection>
</template>
