<script lang="ts" setup>
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group'
import { Separator } from '~/components/ui/separator'
import { Switch } from '~/components/ui/switch'
import { useTheme } from '~/composables/useTheme'
import { THEME_PRESETS } from '~/constants/theme'
import { getThemeForeground, parseThemeColor } from '~/utils/ui/theme'
import { useSectionOrder } from '../composables/useSectionOrder'
import LanguageSettings from './LanguageSettings.vue'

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
      <Button
        @click="saveSectionOrder()"
        :disabled="isDefaultOrder || isBusy"
        variant="outline"
      >
        {{ i18n.t('theme.resetOrder') }}
      </Button>
    </div>
    <Separator />
    <p class="text-sm text-muted-foreground">
      {{ i18n.t('theme.description') }}
    </p>
    <div>
      <h3 class="mb-3 font-semibold">{{ i18n.t('theme.presets') }}</h3>
      <RadioGroup
        @update:model-value="applyTheme"
        :model-value="theme"
        :disabled="isDisabled"
        :aria-label="i18n.t('theme.presets')"
        class="grid grid-cols-2 gap-2 sm:grid-cols-4"
      >
        <HintTooltip
          v-for="preset in THEME_PRESETS"
          :key="preset.id"
          :text="i18n.t(preset.label)"
          ><RadioGroupItem
            v-slot="{ checked }"
            :value="preset.id"
            :aria-label="i18n.t(preset.label)"
            class="flex aspect-auto h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-xs text-foreground border-border bg-background hover:bg-secondary data-[state=checked]:border-foreground data-[state=checked]:bg-control"
          >
            <span
              :style="{
                backgroundColor: preset.color,
                color: getThemeForeground(preset.color),
              }"
              class="size-5 shrink-0 flex items-center justify-center border border-black/10 rounded-full"
            >
              <UiIcon
                v-if="checked"
                name="check"
              />
            </span>
            {{ i18n.t(preset.label) }}
          </RadioGroupItem></HintTooltip
        >
      </RadioGroup>
    </div>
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
