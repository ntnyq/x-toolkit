<script lang="ts" setup>
import { ChevronDown } from '@lucide/vue'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '~/components/ui/collapsible'

defineProps<{
  /**
   * Localized name of the preference group.
   */
  title: string
  /**
   * Current draft values shown beside the group name.
   */
  summary: string
  /**
   * Expand the privacy controls when opened from the composer.
   * @default false
   */
  defaultOpen?: boolean
}>()
</script>

<template>
  <Collapsible
    :default-open
    class="border-b"
  >
    <CollapsibleTrigger
      class="group grid min-h-15.25 w-full cursor-pointer grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-3 text-left wrap-anywhere sm:grid-cols-[8.25rem_1fr_auto]"
    >
      <span class="font-medium">{{ title }}</span>
      <span class="col-start-1 text-muted-foreground sm:col-auto">{{
        summary
      }}</span>
      <ChevronDown
        class="col-start-2 row-span-2 row-start-1 size-4.25 text-muted-foreground group-data-[state=open]:rotate-180 sm:col-auto sm:row-auto"
      />
    </CollapsibleTrigger>
    <CollapsibleContent
      ><div class="grid min-w-0 gap-3 pb-5"><slot /></div
    ></CollapsibleContent>
  </Collapsible>
</template>
