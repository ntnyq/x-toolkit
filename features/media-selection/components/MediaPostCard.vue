<script lang="ts" setup>
import { Link2 } from '@lucide/vue'
import { useRafFn, useResizeObserver } from '@vueuse/core'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { buildShareLinks } from '~/features/sharing/links'
import ShareDialog from '~/features/sharing/ShareDialog.vue'
import ReplayDownloadButton from './ReplayDownloadButton.vue'
import type { VNode } from 'vue'
import type { ShareLinks } from '~/features/sharing/links'
import type { MediaPost } from '~/types/video'

/**
 * Post content and selection state for one group of media rows.
 */
interface Props {
  /**
   * Captured post whose media and selection controls are displayed.
   */
  post: MediaPost
  /**
   * Mixed when only some downloadable items in the post are selected.
   */
  checked: boolean | 'indeterminate'
  /**
   * Offers bulk selection for this post.
   */
  showCheckbox: boolean
  /**
   * Whether download and selection controls are temporarily unavailable.
   */
  disabled: boolean
}

/**
 * Post metadata and selection controls supplied by the media list.
 */
const props = defineProps<Props>()

/**
 * Requests a selection change for the entire post.
 */
const emit = defineEmits<{
  selectAll: [checked: boolean]
}>()

/**
 * Insertion points for media rows and additional post controls.
 */
const slots = defineSlots<{
  default?: () => VNode[]
  tools?: () => VNode[]
}>()

/**
 * Defer the expand button until the next frame because it changes the observed width.
 */
const { resume: scheduleMeasurement } = useRafFn(measureText, {
  immediate: false,
  once: true,
})

/**
 * Collapsed post text measured after rendering and resizing.
 */
const textRef = useTemplateRef('textRef')

useResizeObserver(textRef, scheduleMeasurement)

/**
 * Keep the chosen links stable across background media refreshes.
 */
const shareLinks = shallowRef<ShareLinks>()

/**
 * Whether the full post text is visible.
 */
const isExpanded = shallowRef(false)
/**
 * Whether the collapsed text overflows its available width.
 */
const isTruncated = shallowRef(false)

/**
 * Author handle with a localized post or replay fallback.
 */
const postLabel = computed(() => {
  if (props.post.author) {
    return `@${props.post.author}`
  }

  return i18n.t(props.post.broadcastId ? 'replay.title' : 'video.post')
})

/**
 * Selects the group only for an explicitly checked value.
 *
 * @param value - Checked, unchecked or mixed state of the post checkbox.
 */
function handleSelectAll(value: boolean | 'indeterminate') {
  emit('selectAll', value === true)
}

/**
 * Checks for overflow while the collapsed text has a measurable width.
 */
function measureText() {
  const text = textRef.value

  if (text && text.clientWidth && !isExpanded.value) {
    isTruncated.value = text.scrollWidth > text.clientWidth
  }
}

watch(
  () => props.post.text,
  () => {
    measureText()
  },
  { flush: 'post' },
)
</script>

<template>
  <section class="border-t border-border pt-3 pb-2.5 first:border-t-0">
    <div class="flex min-h-5.25 items-center gap-2">
      <Checkbox
        @update:model-value="handleSelectAll"
        v-if="showCheckbox"
        :model-value="checked"
        :disabled
        :aria-label="i18n.t('selection.post', [post.id])"
      />
      <HintTooltip :text="postLabel"
        ><a
          :href="
            post.broadcastId
              ? `https://x.com/i/broadcasts/${post.broadcastId}`
              : `https://x.com/i/status/${post.id}`
          "
          target="_blank"
          rel="noreferrer"
          class="min-w-0 inline-flex items-center gap-1.5 text-[12.5px] font-semibold focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 hover:text-foreground"
        >
          <span class="truncate">{{ postLabel }}</span
          ><UiIcon
            name="external"
            class="size-3"
          /> </a
      ></HintTooltip>
      <HintTooltip
        v-if="!post.broadcastId"
        :text="i18n.t('sharing.title')"
      >
        <Button
          @click="shareLinks = buildShareLinks(post.id, post.author)"
          :aria-label="i18n.t('sharing.title')"
          aria-haspopup="dialog"
          variant="ghost"
          size="icon-xs"
          class="shrink-0 text-muted-foreground"
          ><Link2
        /></Button>
      </HintTooltip>
      <ShareDialog
        @close="shareLinks = undefined"
        v-if="shareLinks"
        :links="shareLinks"
      />
      <div
        v-if="slots.tools"
        class="ml-auto -mr-1 -mt-1.75 -mb-1 flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
      >
        <slot name="tools" />
      </div>
    </div>
    <component
      @click="isTruncated && (isExpanded = !isExpanded)"
      v-if="post.text"
      :is="isTruncated ? Button : 'p'"
      :aria-expanded="isTruncated ? isExpanded : undefined"
      :variant="isTruncated ? 'ghost' : undefined"
      class="mt-1 mb-1.5 flex h-auto w-full items-start gap-1.5 rounded-sm p-0 has-[>svg]:px-0 text-left text-xs/4.5 font-normal text-muted-foreground hover:bg-transparent dark:hover:bg-transparent enabled:cursor-pointer enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span
        ref="textRef"
        :class="isExpanded ? 'whitespace-pre-wrap wrap-anywhere' : 'truncate'"
        class="min-w-0 flex-1"
        >{{ post.text }}</span
      >
      <UiIcon
        v-if="isTruncated"
        :class="{ 'rotate-180': isExpanded }"
        name="chevronDown"
        class="mt-0.5 size-3.5"
      />
    </component>
    <ReplayDownloadButton
      v-if="post.broadcastId"
      :broadcast-id="post.broadcastId"
    />
    <div v-else>
      <slot />
    </div>
  </section>
</template>
