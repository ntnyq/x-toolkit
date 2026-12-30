<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import { ListboxRoot, useForwardPropsEmits } from 'reka-ui'
import { useTemplateRef } from 'vue'
import { cn } from '~/lib/utils'
import type { ListboxRootEmits, ListboxRootProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const props = withDefaults(
  defineProps<ListboxRootProps & { class?: HTMLAttributes['class'] }>(),
  {
    modelValue: '',
    highlightOnHover: true,
  },
)

const emit = defineEmits<ListboxRootEmits>()

/**
 * Access the listbox after filtering or moving rows between groups.
 */
const rootRef = useTemplateRef('rootRef')

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emit)

defineExpose({
  /**
   * Follow a moved row without taking focus from the search input.
   * @param id - Stable value of the visible option.
   */
  highlightItem(id: string) {
    rootRef.value?.highlightItem(id, { focus: false })
  },
  /**
   * Restore keyboard navigation after the previous option was unmounted.
   */
  highlightFirstItem() {
    rootRef.value?.highlightFirstItem()
  },
})
</script>

<template>
  <ListboxRoot
    ref="rootRef"
    v-bind="forwarded"
    :class="
      cn(
        'bg-popover text-popover-foreground flex size-full flex-col overflow-hidden rounded-md',
        props.class,
      )
    "
    data-slot="command"
  >
    <slot />
  </ListboxRoot>
</template>
