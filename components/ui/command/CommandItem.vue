<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import { ListboxItem, useForwardPropsEmits } from 'reka-ui'
import { cn } from '~/lib/utils'
import type { ListboxItemEmits, ListboxItemProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const props = defineProps<
  ListboxItemProps & { class?: HTMLAttributes['class'] }
>()

const emit = defineEmits<ListboxItemEmits>()

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emit)
</script>

<template>
  <ListboxItem
    v-bind="forwarded"
    :class="
      cn(
        `data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4`,
        props.class,
      )
    "
    data-slot="command-item"
  >
    <slot />
  </ListboxItem>
</template>
