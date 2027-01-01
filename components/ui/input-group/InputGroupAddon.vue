<script lang="ts" setup>
import { cn } from '~/lib/utils'
import { inputGroupAddonVariants } from './variants'
import type { HTMLAttributes } from 'vue'
import type { InputGroupVariants } from './variants'

const props = withDefaults(
  defineProps<{
    align?: InputGroupVariants['align']
    class?: HTMLAttributes['class']
  }>(),
  {
    align: 'inline-start',
  },
)

function handleInputGroupAddonClick(e: MouseEvent) {
  const currentTarget = e.currentTarget as HTMLElement | null
  const target = e.target as HTMLElement | null

  if (target && target.closest('button')) {
    return
  }

  if (currentTarget && currentTarget?.parentElement) {
    currentTarget.parentElement
      ?.querySelector<HTMLElement>('input, textarea')
      ?.focus()
  }
}
</script>

<template>
  <div
    @click="handleInputGroupAddonClick"
    :data-align="props.align"
    :class="cn(inputGroupAddonVariants({ align: props.align }), props.class)"
    role="group"
    data-slot="input-group-addon"
  >
    <slot />
  </div>
</template>
