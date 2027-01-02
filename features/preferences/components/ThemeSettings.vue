<script lang="ts" setup>
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { Separator } from '~/components/ui/separator'
import { Switch } from '~/components/ui/switch'
import { useTheme } from '~/composables/useTheme'
import { getThemeForeground, parseThemeColor } from '~/utils/ui/theme'
import { useSectionOrder } from '../composables/useSectionOrder'
import LanguageSettings from './LanguageSettings.vue'
import ThemePicker from './ThemePicker.vue'

/**
 * Reset affects only the saved settings navigation.
 */
const { isDefaultOrder, isBusy, saveSectionOrder } = useSectionOrder()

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
  <section class="space-y-6">
    <h2 class="text-xl font-semibold">{{ i18n.t('theme.title') }}</h2>
    <LanguageSettings /><Separator />
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0 flex-1 basis-60 space-y-1">
        <h3 class="font-semibold">{{ i18n.t('theme.sectionOrder') }}</h3>
        <p class="text-sm text-muted-foreground">
          {{ i18n.t('theme.orderHint') }}
        </p>
      </div>
      <IconButton
        @click="saveSectionOrder()"
        :disabled="isDefaultOrder || isBusy"
        :label="i18n.t('theme.resetOrder')"
        icon="reset"
      />
    </div>
    <Separator />
    <p class="text-sm text-muted-foreground">
      {{ i18n.t('theme.description') }}
    </p>
    <ThemePicker
      @select="applyTheme"
      :theme
      :disabled="isDisabled"
    />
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
        class="text-xs/relaxed text-muted-foreground"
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
    </form>
    <h3 class="font-semibold">{{ i18n.t('theme.preview') }}</h3>
    <Card
      :style="
        parsedColor
          ? {
              '--xtk-accent': parsedColor,
              '--xtk-on-accent': getThemeForeground(parsedColor),
            }
          : undefined
      "
      class="flex-row flex-wrap items-center gap-4 rounded-xl border p-5"
    >
      <Label class="flex items-center gap-2 text-sm"
        ><Checkbox default-value />{{ i18n.t('archive.photo') }}</Label
      ><Switch
        :aria-label="i18n.t('theme.preview')"
        default-value
      /><Button
        type="button"
        class="ml-auto pointer-events-none"
        tabindex="-1"
        aria-disabled="true"
        ><UiIcon name="download" />{{ i18n.t('image.download') }}</Button
      >
    </Card>
    <p
      v-if="themeError"
      class="text-xs text-destructive"
      role="status"
    >
      {{ themeError }}
    </p>
  </section>
</template>
