<script lang="ts" setup>
import { Primitive } from 'reka-ui'
import { cn } from '~/lib/utils'
import { itemVariants } from '.'
import type { PrimitiveProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import type { ItemVariants } from '.'

const props = withDefaults(
  defineProps<
    PrimitiveProps & {
      class?: HTMLAttributes['class']
      variant?: ItemVariants['variant']
      size?: ItemVariants['size']
    }
  >(),
  {
    as: 'div',
  },
)
</script>

<template>
  <Primitive
    :data-variant="variant"
    :data-size="size"
    :as
    :as-child
    :class="cn(itemVariants({ variant, size }), props.class)"
    data-slot="item"
  >
    <slot />
  </Primitive>
</template>
