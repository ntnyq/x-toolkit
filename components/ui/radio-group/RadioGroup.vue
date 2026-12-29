<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import { RadioGroupRoot, useForwardPropsEmits } from 'reka-ui'
import { cn } from '../../../lib/utils'
import type { RadioGroupRootEmits, RadioGroupRootProps } from 'reka-ui'
import type { HTMLAttributes, VNode } from 'vue'

const props = defineProps<
  RadioGroupRootProps & { class?: HTMLAttributes['class'] }
>()

const emit = defineEmits<RadioGroupRootEmits>()

defineSlots<{
  default: () => VNode[]
}>()

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emit)
</script>

<template>
  <RadioGroupRoot
    :class="cn('grid gap-3', props.class)"
    data-slot="radio-group"
    v-bind="forwarded"
  >
    <slot />
  </RadioGroupRoot>
</template>
