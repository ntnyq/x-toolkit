<script lang="ts" setup>
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import type { IconName } from '~/types/icon'

defineProps<{
  /**
   * Accessible action name, also shown as a tooltip.
   */
  label: string
  /**
   * Icon identifying the action.
   */
  icon: IconName
}>()

defineOptions({ inheritAttrs: false })

const buttonRef = useTemplateRef('buttonRef')

defineExpose({
  focus() {
    buttonRef.value?.focus()
  },
})
</script>

<template>
  <HintTooltip :text="label"
    ><Button
      v-bind="$attrs"
      ref="buttonRef"
      :aria-label="label"
      variant="ghost"
      size="icon-sm"
      class="text-muted-foreground hover:text-foreground"
    >
      <UiIcon
        :name="icon"
        class="size-4"
      /> </Button
  ></HintTooltip>
</template>
