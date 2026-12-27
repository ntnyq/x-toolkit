<script lang="ts" setup>
import { ArrowDownUp, Check, GripVertical } from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { useSectionOrder } from '~/features/preferences/composables/useSectionOrder'
import { moveSection } from '~/features/preferences/sectionOrder'
import type { Section } from '~/features/preferences/sectionOrder'

defineProps<{
  /**
   * Active hash destination, independent of the visual order.
   */
  active: Section
}>()

/**
 * Shared with the narrow selector and appearance settings.
 */
const { orderedSections, isBusy, saveSectionOrder } = useSectionOrder()

/**
 * Pin all handles while sorting without changing the saved navigation order.
 */
const isReordering = shallowRef(false)

/**
 * Only drags initiated by a local handle can change the order.
 */
const dragged = shallowRef<Section>()

/**
 * Gap before a row or after the final row during a drag.
 */
const gap = shallowRef<number>()

/**
 * Uses the row as the drag image while keeping the link clickable.
 * @param event - Native handle drag.
 * @param item - Section being moved.
 */
function startDrag(event: DragEvent, item: Section) {
  const handle = event.currentTarget as HTMLElement

  if (!event.dataTransfer || isBusy.value) {
    event.preventDefault()

    return
  }

  dragged.value = item
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', item.id)
  event.dataTransfer.setDragImage(
    handle.parentElement!,
    handle.offsetLeft,
    handle.offsetTop,
  )
}

/**
 * Locates the insertion gap by comparing the pointer with each row midpoint.
 * @param event - Pointer position over the navigation, including gaps.
 */
function updateGap(event: DragEvent) {
  if (!dragged.value) {
    return
  }

  event.preventDefault()
  const rows = (event.currentTarget as HTMLElement).children
  const index = Array.from(rows).findIndex(row => {
    const rect = row.getBoundingClientRect()

    return event.clientY < rect.top + rect.height / 2
  })

  gap.value = index === -1 ? rows.length : index
}

/**
 * Clears the insertion marker on drop, Escape or release outside the list.
 */
function endDrag() {
  dragged.value = undefined
  gap.value = undefined
}

/**
 * Saves a completed local move without following the underlying link.
 * @param event - Release inside the navigation.
 */
function dropSection(event: DragEvent) {
  if (dragged.value) {
    updateGap(event)
    saveSectionOrder(
      moveSection(orderedSections.value, dragged.value, gap.value!),
    )
    endDrag()
  }
}

/**
 * Restores keyboard focus after Vue moves the keyed row.
 * @param event - Arrow key pressed on the handle.
 * @param item - Focused section.
 */
async function moveByKey(event: KeyboardEvent, item: Section) {
  const handle = event.currentTarget as HTMLElement
  const items = orderedSections.value
  const index = items.indexOf(item)

  // Moving down crosses both the current row and its successor.
  await saveSectionOrder(
    moveSection(items, item, event.key === 'ArrowUp' ? index - 1 : index + 2),
  )
  await nextTick()
  handle.focus()
}
</script>

<template>
  <nav
    @keydown.esc="isReordering = false"
    @dragover="updateGap"
    @dragleave.self="gap = undefined"
    @drop="dropSection"
    @dragend="endDrag"
    :aria-label="i18n.t('common.settings')"
    class="hidden flex-wrap gap-1 sm:flex md:grid md:grid-cols-1"
  >
    <div
      v-for="(item, index) in orderedSections"
      :key="item.id"
      :class="{
        'bg-control text-foreground': active.id === item.id,
        'text-muted-foreground': active.id !== item.id,
        'opacity-50': dragged === item,
      }"
      class="group relative flex items-center rounded-lg hover:bg-secondary"
    >
      <span
        v-if="
          gap === index || (gap === orderedSections.length && index === gap - 1)
        "
        :class="gap === index ? '-top-0.5' : '-bottom-0.5'"
        class="pointer-events-none absolute inset-x-0 h-0.5 rounded-full bg-primary"
      />
      <a
        :href="`#${item.id}`"
        :aria-current="active.id === item.id ? 'page' : undefined"
        draggable="false"
        class="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-3 text-sm font-medium md:gap-3 md:pr-0"
        ><UiIcon :name="item.icon" />{{ i18n.t(item.label) }}</a
      >
      <Button
        @dragstart="startDrag($event, item)"
        @keydown.up.down.prevent="moveByKey($event, item)"
        :draggable="!isBusy"
        :aria-label="
          i18n.t('theme.moveSection', [
            i18n.t(item.label),
            index + 1,
            orderedSections.length,
          ])
        "
        :title="i18n.t('theme.orderHint')"
        :class="{
          'opacity-0 group-hover:opacity-100 focus-visible:opacity-100':
            !isReordering,
        }"
        variant="ghost"
        size="icon-sm"
        class="mr-1 hidden cursor-grab active:cursor-grabbing md:inline-flex"
        ><GripVertical
      /></Button>
    </div>
  </nav>
  <div class="hidden md:grid gap-2 mt-3 pt-3 border-t">
    <Button
      @click="isReordering = !isReordering"
      @keydown.esc="isReordering = false"
      :aria-expanded="isReordering"
      :variant="isReordering ? 'secondary' : 'ghost'"
      :class="{ 'text-muted-foreground': !isReordering }"
      class="justify-start gap-3 h-auto px-3 py-2.5 text-left whitespace-normal text-sm"
    >
      <Check
        v-if="isReordering"
        aria-hidden="true"
      />
      <ArrowDownUp
        v-else
        aria-hidden="true"
      />
      {{ i18n.t(isReordering ? 'theme.finishOrder' : 'theme.reorder') }}
    </Button>
    <p
      v-if="isReordering"
      class="px-3 text-xs text-muted-foreground"
      role="status"
    >
      {{ i18n.t('theme.orderHint') }}
    </p>
  </div>
</template>
