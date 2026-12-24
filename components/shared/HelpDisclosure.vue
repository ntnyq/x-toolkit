<script lang="ts" setup>
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '~/components/ui/collapsible'
import type { VNode } from 'vue'

defineProps<{
  /**
   * Label for the optional explanation.
   */
  title: string
}>()

defineSlots<{
  default: () => VNode[]
}>()
</script>

<template>
  <Collapsible class="group text-xs text-muted-foreground">
    <CollapsibleTrigger
      class="flex min-h-8 cursor-pointer text-left items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span>{{ title }}</span
      ><UiIcon
        name="chevronDown"
        class="size-3 group-data-[state=open]:rotate-180"
      />
    </CollapsibleTrigger>
    <CollapsibleContent class="pt-2 leading-relaxed space-y-3"
      ><slot
    /></CollapsibleContent>
  </Collapsible>
</template>
