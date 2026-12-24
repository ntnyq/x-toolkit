<script lang="ts" setup>
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import IconButton from '~/components/shared/IconButton.vue'
import { Button } from '~/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '~/components/ui/popover'

defineProps<{
  /**
   * Offers a separate image download for the video cover.
   */
  hasPoster: boolean
  /**
   * Handle credited for the original media, when available.
   */
  sourceAuthor?: string
  /**
   * Original post ID used to link back to the media source.
   */
  sourcePostId?: string
  /**
   * Prevents a poster download while the row is busy.
   */
  disabled: boolean
}>()

/**
 * Forwards the poster click separately from the main media action.
 */
const emit = defineEmits<{
  poster: [event: MouseEvent]
}>()

/**
 * Visibility of the source and poster menu.
 */
const isOpen = shallowRef(false)

/**
 * Closes the menu before requesting the cover image.
 *
 * @param event - Original click forwarded to the poster download handler.
 */
function downloadPoster(event: MouseEvent) {
  isOpen.value = false
  emit('poster', event)
}
</script>

<template>
  <Popover v-model:open="isOpen">
    <PopoverTrigger as-child>
      <IconButton
        :label="i18n.t('common.more')"
        icon="more"
        class="aria-expanded:bg-secondary"
      />
    </PopoverTrigger>
    <PopoverContent
      :aria-label="i18n.t('common.more')"
      align="end"
      class="flex w-max min-w-39 flex-col max-w-[min(16rem,calc(100vw-1rem))] rounded-lg p-1 text-xs"
    >
      <Button
        @click="downloadPoster"
        v-if="hasPoster"
        :disabled
        size="sm"
        variant="ghost"
        class="justify-start text-xs"
      >
        <UiIcon
          name="imageDown"
          class="size-4"
        />{{ i18n.t('image.poster') }}
      </Button>
      <HintTooltip
        v-if="sourcePostId"
        :text="sourceAuthor && `@${sourceAuthor}`"
        ><Button
          @click="isOpen = false"
          :href="`https://x.com/i/status/${sourcePostId}`"
          as="a"
          target="_blank"
          rel="noreferrer"
          size="sm"
          variant="ghost"
          class="justify-start text-xs"
        >
          <UiIcon
            name="external"
            class="size-4"
          />
          <span class="truncate"
            >{{ i18n.t('image.source')
            }}<template v-if="sourceAuthor">
              · @{{ sourceAuthor }}</template
            ></span
          >
        </Button></HintTooltip
      >
      <span
        v-else-if="sourceAuthor"
        class="block px-2 py-1.5 wrap-anywhere"
        >@{{ sourceAuthor }}</span
      >
    </PopoverContent>
  </Popover>
</template>
