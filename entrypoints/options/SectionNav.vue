<script lang="ts" setup>
import { ArrowDownUp, Check, GripVertical } from '@lucide/vue'
import { useEventListener, usePreferredReducedMotion } from '@vueuse/core'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { moveSection, useSectionOrder } from '~/features/preferences'
import type { Section } from '~/features/preferences'

const props = defineProps<{
  /**
   * Active hash destination, independent of the visual order.
   */
  active: Section
  /**
   * Show icons alone and leave sorting mode.
   */
  collapsed: boolean
}>()

/**
 * Shared with the narrow selector and appearance settings.
 */
const { orderedSections, isBusy, saveSectionOrder } = useSectionOrder()

/**
 * Match the system preference for the landing animation.
 */
const motion = usePreferredReducedMotion()

useEventListener(window, 'keydown', handleEscape)

/**
 * Stable pointer capture target across keyed row moves.
 */
const sidebarRef = useTemplateRef('sidebarRef')

/**
 * Keep intermediate positions out of extension storage.
 */
const preview = shallowRef<Section[]>()
/**
 * Leave a placeholder until the floating copy lands.
 */
const moving = shallowRef<Section>()
/**
 * Handles appear only in the expanded editing view.
 */
const isReordering = shallowRef(false)

/**
 * Normalized orders always end with Help and About.
 */
const footer = computed(() => orderedSections.value.slice(-2))
/**
 * Only primary destinations can move.
 */
const sections = computed(() => orderedSections.value.slice(0, -2))
/**
 * Accessible action of the icon beside the group heading.
 */
const action = computed(() =>
  i18n.t(isReordering.value ? 'theme.finishOrder' : 'theme.reorder'),
)
/**
 * Separate scrollable settings from permanent links.
 */
const groups = computed(() => [preview.value ?? sections.value, footer.value])

/**
 * Cancel the active pointer gesture without writing its preview.
 */
let cancelDrag: (() => void) | undefined

/**
 * Escape cancels a pending move before leaving reorder mode.
 * @param event - Keyboard input anywhere during pointer capture.
 */
function handleEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape') {
    return
  }

  if (cancelDrag) {
    cancelDrag()
  } else if (sidebarRef.value?.contains(event.target as Node)) {
    isReordering.value = false
  }
}

/**
 * Move within the primary group, converting the destination to an insertion gap.
 * @param items - Current primary links.
 * @param item - Dragged or focused link.
 * @param target - Destination row index.
 * @returns The same array at a boundary or a reordered copy.
 */
function moveTo(items: Section[], item: Section, target: number) {
  return moveSection(
    items,
    item,
    target > items.indexOf(item) ? target + 1 : target,
  )
}

/**
 * Capture the pointer on the sidebar so reordering never detaches the target.
 * @param event - Primary press on the handle.
 * @param item - Section represented by the floating copy.
 */
function startDrag(event: PointerEvent, item: Section) {
  const host = sidebarRef.value

  if (
    !host
    || event.button
    || !event.isPrimary
    || isBusy.value
    || moving.value
  ) {
    return
  }

  const row = (event.currentTarget as HTMLElement).parentElement!
  const list = row.parentElement!
  const box = row.getBoundingClientRect()
  const clone = row.cloneNode(true) as HTMLElement

  clone.inert = true
  clone.classList.remove('section-move')
  clone.classList.add('drag-clone')
  Object.assign(clone.style, {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
  })
  host.append(clone)
  host.setPointerCapture(event.pointerId)
  moving.value = item
  preview.value = sections.value

  // Use layout offsets so FLIP transforms never change the drop threshold.
  const start = sections.value.indexOf(item)
  const step =
    row.offsetHeight + Number(getComputedStyle(list).rowGap.replace('px', ''))
  const scrollTop = list.scrollTop
  const listeners = new AbortController()
  const options = { signal: listeners.signal }

  function update(pointer: PointerEvent) {
    if (pointer.pointerId !== event.pointerId) {
      return
    }

    const dy = pointer.clientY - event.clientY

    clone.style.transform = `translate(${pointer.clientX - event.clientX}px, ${dy}px)`
    const offset = Math.round((dy + list.scrollTop - scrollTop) / step)
    const target = Math.max(
      0,
      Math.min(sections.value.length - 1, start + offset),
    )

    preview.value = moveTo(preview.value!, item, target)
  }

  async function finish(cancel: boolean) {
    listeners.abort()
    cancelDrag = undefined

    if (host?.hasPointerCapture(event.pointerId)) {
      host.releasePointerCapture(event.pointerId)
    }

    const order = preview.value

    if (cancel) {
      preview.value = undefined
    }

    await nextTick()

    // The placeholder skips list transitions so its bounds are the final position.
    const dest = row.getBoundingClientRect()
    const save =
      !cancel && order && order !== sections.value
        ? saveSectionOrder([...order, ...footer.value])
        : undefined

    if (motion.value !== 'reduce' && clone.isConnected) {
      const animation = clone.animate(
        [
          { transform: clone.style.transform || 'none' },
          {
            transform: `translate(${dest.left - box.left}px, ${dest.top - box.top}px)`,
            boxShadow: 'none',
          },
        ],
        { duration: 180, easing: 'ease-out', fill: 'forwards' },
      )

      await animation.finished.catch(() => {})
    }

    clone.remove()
    moving.value = undefined
    await save
    preview.value = undefined
  }

  cancelDrag = () => finish(true)
  host.addEventListener('pointermove', update, options)
  host.addEventListener(
    'pointerup',
    pointer => {
      if (pointer.pointerId === event.pointerId) {
        finish(false)
      }
    },
    options,
  )
  host.addEventListener(
    'lostpointercapture',
    pointer => {
      if (pointer.pointerId === event.pointerId) {
        finish(true)
      }
    },
    options,
  )
  window.addEventListener('blur', cancelDrag, options)
  window.addEventListener('resize', cancelDrag, options)
}

/**
 * Restore keyboard focus after Vue moves the keyed row.
 * @param event - Arrow key pressed on the handle.
 * @param item - Focused section.
 */
async function moveByKey(event: KeyboardEvent, item: Section) {
  if (moving.value || isBusy.value) {
    return
  }

  const handle = event.currentTarget as HTMLElement
  const items = sections.value
  const next = moveTo(
    items,
    item,
    items.indexOf(item) + (event.key === 'ArrowUp' ? -1 : 1),
  )

  if (next === items) {
    return
  }

  await saveSectionOrder([...next, ...footer.value])
  await nextTick()
  handle.focus()
}

watch(orderedSections, () => {
  cancelDrag?.()
})
watch(
  () => props.collapsed,
  () => {
    cancelDrag?.()
    isReordering.value = false
  },
)

onBeforeUnmount(() => {
  cancelDrag?.()
})
</script>

<template>
  <aside
    ref="sidebarRef"
    :class="[
      collapsed ? 'w-16' : 'w-55.5',
      { 'cursor-grabbing select-none': moving },
    ]"
    id="settings-sidebar"
    class="hidden shrink-0 flex-col border-r bg-muted/50 md:flex"
  >
    <h1
      :class="collapsed ? 'justify-center' : 'px-5.5'"
      class="flex h-14 shrink-0 items-center gap-3 border-b text-[17px] font-semibold tracking-tight"
    >
      <AppIcon class="size-7.5" />
      <span :class="{ 'sr-only': collapsed }">{{
        i18n.t('extension.name')
      }}</span>
    </h1>
    <div
      v-if="!collapsed"
      class="flex items-center justify-between pt-3.5 pr-4 pb-1 pl-5.75 text-[13px] font-medium text-muted-foreground"
    >
      {{ i18n.t('common.settings') }}
      <HintTooltip :text="action">
        <Button
          @click="isReordering = !isReordering"
          :aria-label="action"
          :aria-pressed="isReordering"
          :variant="isReordering ? 'default' : 'ghost'"
          size="icon-sm"
        >
          <Check v-if="isReordering" />
          <ArrowDownUp v-else />
        </Button>
      </HintTooltip>
    </div>
    <nav
      :aria-label="i18n.t('common.settings')"
      :class="{ 'pt-4': collapsed }"
      class="flex min-h-0 flex-1 flex-col px-3"
    >
      <TransitionGroup
        v-for="(group, index) in groups"
        :key="index"
        :class="
          index
            ? 'mt-auto shrink-0 border-t pt-2.5 pb-3'
            : 'overflow-y-auto pb-4'
        "
        tag="div"
        name="section"
        class="flex flex-col gap-0.5"
      >
        <div
          v-for="(item, position) in group"
          :key="item.id"
          :class="{
            'bg-highlight text-highlight-foreground font-semibold':
              active.id === item.id,
            'placeholder-row': moving === item,
          }"
          class="flex h-9.75 shrink-0 items-center rounded-lg hover:bg-secondary"
        >
          <HintTooltip :text="collapsed ? i18n.t(item.label) : undefined">
            <a
              :href="`#${item.id}`"
              :aria-current="active.id === item.id ? 'page' : undefined"
              :class="collapsed ? 'justify-center' : 'gap-2.75 px-2.75 text-sm'"
              draggable="false"
              class="flex h-full min-w-0 flex-1 items-center rounded-lg [&:has(+button)]:gap-2 [&:has(+button)]:pr-0 [&:has(+button)]:text-[13px] [&:lang(ja):has(+button)]:tracking-[-0.04em]"
            >
              <UiIcon
                :name="item.icon"
                :class="{ 'text-muted-foreground': active.id !== item.id }"
                class="size-4.5"
              />
              <span :class="collapsed ? 'sr-only' : 'truncate'">{{
                i18n.t(item.label)
              }}</span>
            </a>
          </HintTooltip>
          <Button
            @pointerdown.prevent="startDrag($event, item)"
            @keydown.up.down.prevent="moveByKey($event, item)"
            v-if="isReordering && !index"
            :aria-label="
              i18n.t('theme.moveSection', [
                i18n.t(item.label),
                position + 1,
                group.length,
              ])
            "
            :title="i18n.t('theme.orderHint')"
            variant="ghost"
            size="icon-sm"
            class="mr-1 w-6 touch-none cursor-grab text-muted-foreground active:cursor-grabbing"
          >
            <GripVertical />
          </Button>
        </div>
      </TransitionGroup>
    </nav>
  </aside>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .section-move {
    transition: transform 190ms cubic-bezier(0.2, 0.75, 0.25, 1);
  }
}
.placeholder-row {
  transform: none !important;
  background: var(--xtk-default-input);
  outline: 1px dashed var(--xtk-default-control-line);
  outline-offset: -1px;
}
.placeholder-row > * {
  visibility: hidden;
}
.drag-clone {
  position: fixed;
  z-index: 50;
  pointer-events: none;
  background: var(--xtk-default-background);
  box-shadow:
    0 6px 16px #12182620,
    0 0 0 1px var(--xtk-default-line);
}
</style>
