<script lang="ts" setup>
import { useElementSize } from '@vueuse/core'
import { i18n } from '#i18n'
import { resolvePostBarLayout } from '../utils/postBarLayout'
import type { IconName } from '~/types/icon'
import type { PostBarPreferences } from '../types'

/**
 * One configurable action, including actions assigned to the overflow menu.
 */
type Action = PostBarPreferences['order'][number]

/**
 * Read-only example. No download or clipboard handlers run in settings.
 */
const props = defineProps<{
  /**
   * Saved appearance and placements.
   */
  preferences: Omit<PostBarPreferences, 'order'>
  /**
   * Ordered candidates excluding any separate download control.
   */
  actions: Action[]
  /**
   * Labels shared with the ordering table.
   */
  getLabel: (action: Action) => string
}>()

/**
 * Space left between the extension icon and the overflow menu.
 */
const { width } = useElementSize(useTemplateRef('availableRef'))

/**
 * Localized action labels rendered offscreen with their horizontal padding.
 */
const measureRef = useTemplateRef('measureRef')

/**
 * Measured widths in DOM order after changes to the layout or language.
 */
const widths = shallowRef<number[]>([])

/**
 * Menu-only and hidden actions consume no space in the example row.
 */
const inlineActions = computed(() =>
  props.actions.filter(action => props.preferences[action] === true),
)
/**
 * Use the same CSS pixel targets as the injected controls.
 */
const target = computed(() => (props.preferences.compact ? 36 : 44))

/**
 * Share the page's label and overflow rules with the preview.
 */
const layout = computed(() =>
  resolvePostBarLayout(
    inlineActions.value.map((action, index) => {
      const arrow = hasOptions(action) ? target.value : 0

      return {
        icons: target.value + arrow,
        labels: Math.max(target.value, widths.value[index] ?? 0) + arrow,
      }
    }),
    width.value,
    props.preferences.display,
  ),
)

/**
 * Representative icons for a post with media and all optional tools enabled.
 */
const ACTION_ICONS = {
  download: 'download',
  reader: 'book',
  shareCard: 'card',
  copyLink: 'link',
  translate: 'languages',
  summary: 'file',
  readStatus: 'check',
} satisfies Record<Action, IconName>

/**
 * Represent the format picker and the quality picker on a sample video post.
 * @param action - Action shown on the example post.
 * @returns Whether the group includes a second button.
 */
function hasOptions(action: Action) {
  return action === 'copyLink' || action === 'download'
}

watch(
  () => [
    inlineActions.value.map(props.getLabel),
    width.value,
    measureRef.value,
  ],
  () => {
    widths.value = Array.from(
      measureRef.value?.children ?? [],
      el => el.getBoundingClientRect().width,
    )
  },
  { flush: 'post', immediate: true },
)
</script>

<template>
  <figure class="min-w-0 rounded-xl border p-4">
    <figcaption class="mb-2 text-xs text-muted-foreground">
      {{ i18n.t('postBar.preview') }}
    </figcaption>
    <div
      v-if="actions.some(action => preferences[action])"
      :class="{
        'border-t pt-1': preferences.separator && !preferences.toolboxOnly,
      }"
      class="flex items-center gap-2 text-sm font-medium text-muted-foreground"
    >
      <AppIcon class="size-5 shrink-0" />
      <template v-if="!preferences.toolboxOnly">
        <div
          ref="availableRef"
          class="relative min-w-0 flex flex-1 overflow-hidden whitespace-nowrap"
        >
          <div
            ref="measureRef"
            aria-hidden="true"
            class="invisible absolute flex w-max"
          >
            <!-- Reserve the 20px icon, 7px gap and both 12px insets. -->
            <span
              v-for="action in inlineActions"
              :key="action"
              class="ps-9.75 pe-3"
              >{{ getLabel(action) }}</span
            >
          </div>
          <template
            v-for="(action, index) in inlineActions.slice(0, layout.visible)"
            :key="action"
          >
            <span
              :style="{ minWidth: `${target}px`, height: `${target}px` }"
              :class="{ 'px-3': index < layout.labelled }"
              class="inline-flex shrink-0 items-center justify-center gap-1.75"
            >
              <UiIcon :name="ACTION_ICONS[action]" />
              <span :class="{ 'sr-only': index >= layout.labelled }">{{
                getLabel(action)
              }}</span>
            </span>
            <span
              v-if="hasOptions(action)"
              :style="{ width: `${target}px` }"
              class="grid shrink-0 place-items-center"
              ><UiIcon
                name="chevronDown"
                class="size-4"
            /></span>
          </template>
        </div>
        <UiIcon name="more" />
      </template>
    </div>
    <p
      v-else
      class="text-muted-foreground"
    >
      {{ i18n.t('postBar.hidden') }}
    </p>
  </figure>
</template>
