<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import { ListboxGroup, ListboxGroupLabel } from 'reka-ui'
import { cn } from '~/lib/utils'
import type { ListboxGroupProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const props = defineProps<
  ListboxGroupProps & {
    class?: HTMLAttributes['class']
    heading?: string
  }
>()

const delegatedProps = reactiveOmit(props, 'class', 'heading')
</script>

<template>
  <ListboxGroup
    v-bind="delegatedProps"
    :class="cn('text-foreground overflow-hidden p-1', props.class)"
    data-slot="command-group"
  >
    <ListboxGroupLabel
      v-if="heading"
      data-slot="command-group-heading"
      class="px-2 py-1.5 text-xs font-medium text-muted-foreground"
    >
      {{ heading }}
    </ListboxGroupLabel>
    <slot />
  </ListboxGroup>
</template>
