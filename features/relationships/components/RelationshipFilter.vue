<script lang="ts" setup>
import { useElementSize } from '@vueuse/core'
import { i18n } from '#i18n'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import { usePageTheme } from '~/entrypoints/content/usePageTheme'
import { LIST_FILTERS } from '../constants/directory'
import { BADGES } from '../constants/renderer'
import type { ListFilter } from '../types/directory'

/**
 * Live counts for the current list, including rows hidden by this filter.
 */
const props = defineProps<{
  /**
   * Mounted row totals for each mutually exclusive direction and All.
   */
  counts: Record<ListFilter, number>
}>()

/**
 * Selected direction lives only for the active account and list.
 */
const selection = defineModel<ListFilter>({ required: true })

/**
 * Follow X's background and the extension's active color palette.
 */
const pageTheme = usePageTheme()
/**
 * Keep the filter palette consistent with the other inline controls.
 */
const { themeStyle } = useTheme()

/**
 * Use the list's available width, including when X keeps its sidebars visible.
 */
const toolbarRef = useTemplateRef('toolbarRef')

/**
 * Mount only one control so a resize also closes the compact menu.
 */
const { width } = useElementSize(toolbarRef)

/**
 * Keep the menu in the list's themed shadow root.
 */
const overlayRef = useTemplateRef('overlayRef')

/**
 * Four inline choices need at least 480 CSS pixels of content width.
 */
const isCompact = computed(() => width.value < 480)
/**
 * Explain how to restore the list when a category has no mounted rows.
 */
const isEmpty = computed(
  () => selection.value !== 'all' && !props.counts[selection.value],
)

provideOverlayTarget(overlayRef)

/**
 * Accept only choices provided by the single-selection control.
 * @param value - Value emitted by the active filter control.
 */
function handleSelection(value: unknown) {
  const item = LIST_FILTERS.find(key => key === value)

  if (item) {
    selection.value = item
  }
}
</script>

<template>
  <div
    :data-xtk-theme="pageTheme"
    :style="themeStyle"
    :lang="i18n.t('extension.language')"
    class="border-b border-border px-3 py-2 text-foreground font-sans"
  >
    <div
      ref="toolbarRef"
      :class="{ 'flex items-center gap-2': isCompact }"
    >
      <Select
        @update:model-value="handleSelection"
        v-if="isCompact"
        :model-value="selection"
      >
        <SelectTrigger
          :aria-label="i18n.t('relationships.filter')"
          class="min-h-8 h-auto flex-1 gap-1 rounded-full bg-control border-transparent px-2.5 py-1.5 text-xs font-medium"
        >
          <SelectValue class="flex min-w-0 items-center gap-1">
            <span class="min-w-0 whitespace-normal wrap-anywhere">{{
              i18n.t(`relationships.${selection}`)
            }}</span>
            <span class="shrink-0 tabular-nums text-muted-foreground">{{
              counts[selection]
            }}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem
            v-for="key in LIST_FILTERS"
            :key
            :value="key"
          >
            {{ i18n.t(`relationships.${key}`) }} · {{ counts[key] }}
          </SelectItem>
        </SelectContent>
      </Select>
      <ToggleGroup
        @update:model-value="handleSelection"
        v-else
        :model-value="selection"
        :aria-label="i18n.t('relationships.filter')"
        class="gap-1"
      >
        <ToggleGroupItem
          v-for="key in LIST_FILTERS"
          :key
          :value="key"
          class="min-h-8 flex-auto gap-1.5 px-1.5 py-1 leading-tight"
        >
          <svg
            v-if="key !== 'all'"
            :style="{ background: BADGES[key].color }"
            viewBox="0 0 20 20"
            aria-hidden="true"
            class="shrink-0 rounded-full p-0.5 text-white"
          >
            <path
              :d="BADGES[key].path"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span class="min-w-0 text-center wrap-anywhere">{{
            i18n.t(`relationships.${key}`)
          }}</span>
          <span class="text-[11px] tabular-nums opacity-75">{{
            counts[key]
          }}</span>
        </ToggleGroupItem>
      </ToggleGroup>
      <p
        v-if="isCompact || !isEmpty"
        :class="isCompact ? 'max-w-2/5 text-right' : 'mt-1.5 text-center'"
        class="text-xs text-muted-foreground"
      >
        {{
          i18n.t(
            isCompact ? 'relationships.loadedOnly' : 'relationships.loaded',
          )
        }}
      </p>
    </div>
    <p
      v-if="isEmpty"
      role="status"
      class="mt-1.5 text-center text-xs text-muted-foreground"
    >
      {{ i18n.t('relationships.empty') }}
    </p>
    <div ref="overlayRef" />
  </div>
</template>
