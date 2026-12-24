<script lang="ts" setup>
import { Loader2Icon } from '@lucide/vue'
import { cn } from '~/lib/utils'
import type { HTMLAttributes } from 'vue'

const props = defineProps<{
  class?: HTMLAttributes['class']
}>()
</script>

<template>
  <Loader2Icon
    :class="cn('size-4 animate-spin', props.class)"
    aria-hidden="true"
  />
</template>
