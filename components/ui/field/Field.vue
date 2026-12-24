<script lang="ts" setup>
import { cn } from '~/lib/utils'
import { fieldVariants } from '.'
import type { HTMLAttributes } from 'vue'
import type { FieldVariants } from '.'

const props = defineProps<{
  class?: HTMLAttributes['class']
  orientation?: FieldVariants['orientation']
}>()
</script>

<template>
  <div
    :data-orientation="orientation"
    :class="cn(fieldVariants({ orientation }), props.class)"
    role="group"
    data-slot="field"
  >
    <slot />
  </div>
</template>
