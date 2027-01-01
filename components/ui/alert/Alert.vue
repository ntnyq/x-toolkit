<script lang="ts" setup>
import { cn } from '~/lib/utils'
import { alertVariants } from './variants'
import type { HTMLAttributes } from 'vue'
import type { AlertVariants } from './variants'

const props = defineProps<{
  class?: HTMLAttributes['class']
  variant?: AlertVariants['variant']
}>()
</script>

<template>
  <div
    :class="cn(alertVariants({ variant }), props.class)"
    data-slot="alert"
    role="alert"
  >
    <slot />
  </div>
</template>
