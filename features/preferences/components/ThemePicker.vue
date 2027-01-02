<script lang="ts" setup>
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group'
import { THEME_PRESETS } from '~/constants/theme'
import { getThemeForeground } from '~/utils/ui/theme'

defineProps<{
  /**
   * Saved preset identifier or a custom color without a matching preset.
   */
  theme: string
  /**
   * Prevent another selection while preferences are loading or saving.
   */
  disabled: boolean
}>()

/**
 * Pass the selected radio value to the settings persistence handler.
 */
const emit = defineEmits<{
  select: [value: unknown]
}>()
</script>

<template>
  <div>
    <h3 class="mb-3 font-semibold">{{ i18n.t('theme.presets') }}</h3>
    <RadioGroup
      @update:model-value="emit('select', $event)"
      :model-value="theme"
      :disabled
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
          class="flex aspect-auto min-h-13.5 h-auto py-2 w-full items-center gap-2 rounded-lg px-3 text-left text-xs text-foreground border-border bg-background hover:bg-secondary data-[state=checked]:font-semibold data-[state=checked]:border-2 data-[state=checked]:border-foreground data-[state=checked]:bg-control"
        >
          <span
            :style="{
              backgroundColor: preset.color,
              color: getThemeForeground(preset.color),
            }"
            class="size-6.5 shrink-0 flex items-center justify-center border border-black/10 rounded-full"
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
</template>
