<script lang="ts" setup>
import { isNull } from '@ntnyq/utils'
import {
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
} from 'reka-ui'
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import { Button } from '~/components/ui/button'
import { useOverlayTarget } from '~/composables/useOverlayTarget'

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
 * Portal destination for the menu in a page or extension overlay.
 */
const overlayTarget = useOverlayTarget()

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
  <PopoverRoot v-model:open="isOpen">
    <PopoverTrigger as-child>
      <IconButton
        :label="i18n.t('common.more')"
        icon="more"
        class="aria-expanded:bg-secondary"
      />
    </PopoverTrigger>
    <PopoverPortal
      :to="overlayTarget ?? undefined"
      :disabled="isNull(overlayTarget)"
    >
      <PopoverContent
        @keydown.esc.stop="isOpen = false"
        :aria-label="i18n.t('common.more')"
        :side-offset="4"
        :collision-padding="8"
        align="end"
        class="pointer-events-auto z-50 flex w-max min-w-39 flex-col max-w-[min(16rem,calc(100vw-1rem))] rounded-lg border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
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
        <Button
          @click="isOpen = false"
          v-if="sourcePostId"
          :href="`https://x.com/i/status/${sourcePostId}`"
          :title="sourceAuthor && `@${sourceAuthor}`"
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
        </Button>
        <span
          v-else-if="sourceAuthor"
          class="block px-2 py-1.5 wrap-anywhere"
          >@{{ sourceAuthor }}</span
        >
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
