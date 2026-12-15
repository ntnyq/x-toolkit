<script lang="ts" setup>
import { useResizeObserver } from '@vueuse/core'
import { i18n } from '#i18n'
import { Checkbox } from '~/components/ui/checkbox'
import ReplayDownloadButton from './ReplayDownloadButton.vue'
import type { VNode } from 'vue'
import type { MediaPost } from '~/types/video'

interface Props {
  /**
   * Captured post whose media and selection controls are displayed.
   */
  post: MediaPost
  checked: boolean | 'indeterminate'
  showCheckbox: boolean
  /**
   * Whether download and selection controls are temporarily unavailable.
   */
  disabled: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  selectAll: [checked: boolean]
}>()

const slots = defineSlots<{
  default?: () => VNode[]
  tools?: () => VNode[]
}>()

const textRef = useTemplateRef('textRef')

useResizeObserver(textRef, measureText)

const isExpanded = shallowRef(false)
const isTruncated = shallowRef(false)

const postLabel = computed(() => {
  if (props.post.author) {
    return `@${props.post.author}`
  }

  return i18n.t(props.post.broadcastId ? 'replay.title' : 'video.post')
})

function handleSelectAll(value: boolean | 'indeterminate') {
  emit('selectAll', value === true)
}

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
    <div class="flex min-h-[21px] items-center gap-2">
      <Checkbox
        @update:model-value="handleSelectAll"
        v-if="showCheckbox"
        :model-value="checked"
        :disabled
        :aria-label="i18n.t('selection.post', [post.id])"
      />
      <a
        :href="
          post.broadcastId
            ? `https://x.com/i/broadcasts/${post.broadcastId}`
            : `https://x.com/i/status/${post.id}`
        "
        :title="postLabel"
        target="_blank"
        rel="noreferrer"
        class="min-w-0 inline-flex items-center gap-1.5 text-[12.5px] font-semibold focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 hover:text-foreground"
      >
        <span class="truncate">{{ postLabel }}</span
        ><UiIcon
          name="external"
          class="size-3"
        />
      </a>
      <div
        v-if="slots.tools"
        class="ml-auto -mr-1 -mt-[7px] -mb-1 flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
      >
        <slot name="tools" />
      </div>
    </div>
    <component
      @click="isTruncated && (isExpanded = !isExpanded)"
      v-if="post.text"
      :is="isTruncated ? 'button' : 'p'"
      :aria-expanded="isTruncated ? isExpanded : undefined"
      :type="isTruncated ? 'button' : undefined"
      class="mt-1 mb-1.5 flex w-full items-start gap-1.5 rounded-sm text-left text-xs leading-[18px] text-muted-foreground enabled:cursor-pointer enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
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
