<script lang="ts" setup>
import { ChevronRight } from '@lucide/vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '.'

defineProps<{
  /**
   * Typography and spacing for the disclosure button.
   */
  triggerClass?: string
  /**
   * Layout applied to the expanded body.
   */
  contentClass?: string
  /**
   * Initial state before the first user toggle.
   * @default false
   */
  defaultOpen?: boolean
}>()
</script>

<template>
  <Collapsible
    :default-open
    data-slot="collapsible-section"
  >
    <CollapsibleTrigger
      :class="triggerClass"
      class="group/disclosure flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-start wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring"
      data-slot="collapsible-trigger"
    >
      <ChevronRight
        class="size-3.5 shrink-0 group-data-[state=open]/disclosure:rotate-90 motion-safe:transition-transform"
        aria-hidden="true"
      />
      <span class="min-w-0"><slot name="title" /></span>
    </CollapsibleTrigger>
    <CollapsibleContent
      :class="contentClass"
      data-slot="collapsible-content"
    >
      <slot />
    </CollapsibleContent>
  </Collapsible>
</template>
