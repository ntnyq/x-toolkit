<script lang="ts" setup>
import { ImagePlus, X } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { MEME_MESSAGES } from '../constants/messages'
import { findPhoto, PhotoResultSchema } from '../utils/photo'

useEventListener(document, 'pointerover', select, true)
useEventListener(document, 'load', onImageLoad, true)
useEventListener(document, 'focusin', select, true)
useEventListener(document, 'keydown', focusAction, true)
useEventListener(document, 'scroll', onScroll, true)
useEventListener(window, 'resize', clear)
useEventListener(window, 'wxt:locationchange', clear)
useEventListener(document, 'pointerleave', clear)

/**
 * Keep one overlay in the extension shadow tree, outside the clickable permalink.
 */
const actionRef = useTemplateRef('actionRef')

/**
 * DOM identity and image URL are both checked again on click.
 */
const photo = shallowRef<ReturnType<typeof findPhoto>>()
/**
 * Viewport-relative position of the selected photo.
 */
const position = shallowRef({ left: '0px', top: '0px' })
/**
 * A single pending operation prevents double clicks from adding another request.
 */
const isPending = shallowRef(false)
/**
 * Status survives pointer movement so the editor link remains reachable.
 */
const result = shallowRef<v.InferOutput<typeof PhotoResultSchema>>()

/**
 * Dismiss transient feedback without keeping the page component alive.
 */
let timer: ReturnType<typeof setTimeout> | undefined

/**
 * Release the selection on navigation or scroll rather than reusing a recycled cell.
 */
function clear() {
  photo.value = undefined
}

/**
 * Follow the hovered photo, or the permalink receiving keyboard focus.
 * @param event - Delegated native interaction.
 */
function select(event: Event) {
  if (
    !event.isTrusted
    || !(event.target instanceof Element)
    || (actionRef.value && event.composedPath().includes(actionRef.value))
  ) {
    return
  }

  const next = findPhoto(event.target)

  if (!next) {
    clear()

    return
  }

  positionAction(next)
}

/**
 * Restore the action when X mounts a lazy image after keyboard focus.
 * @param event - Captured resource load event.
 */
function onImageLoad(event: Event) {
  if (!event.isTrusted || !(event.target instanceof HTMLImageElement)) {
    return
  }

  const link = document.activeElement

  if (link instanceof HTMLAnchorElement && link.href.includes('/photo/')) {
    const next = findPhoto(link)

    if (next?.image === event.target) {
      positionAction(next)
    }
  }
}

/**
 * Browsers may scroll a focused permalink into view after focusin.
 */
function onScroll() {
  const current = photo.value

  if (current && document.activeElement === current.link) {
    positionAction(current)
  } else {
    clear()
  }
}

/**
 * Anchor the button to the visible part of the selected photo.
 * @param next - Photo resolved in its own permalink.
 */
function positionAction(next: NonNullable<ReturnType<typeof findPhoto>>) {
  const rect = next.link.getBoundingClientRect()

  if (
    rect.top > window.innerHeight - 44
    || rect.left > window.innerWidth - 44
    || rect.width < 44
    || rect.height < 44
    || rect.bottom < 44
    || rect.right < 44
  ) {
    clear()

    return
  }

  position.value = {
    left: `${Math.max(4, rect.left + 6)}px`,
    top: `${Math.max(4, rect.top + 6)}px`,
  }
  photo.value = next
}

/**
 * Tab reaches the shadow action directly after the photo. Escape returns to X.
 * @param event - Native keyboard navigation.
 */
function focusAction(event: KeyboardEvent) {
  if (!event.isTrusted || !photo.value || !actionRef.value) {
    return
  }

  if (
    event.target === photo.value.link
    && event.key === 'Tab'
    && !event.shiftKey
    && !event.altKey
    && !event.ctrlKey
    && !event.metaKey
  ) {
    event.preventDefault()
    actionRef.value.querySelector('button')?.focus({ preventScroll: true })
  } else if (
    event.composedPath().includes(actionRef.value)
    && (event.key === 'Escape' || event.key === 'Tab')
  ) {
    if (event.key === 'Escape' || event.shiftKey) {
      event.preventDefault()
    }

    const link = photo.value.link

    link.focus({ preventScroll: true })
    clear()
  }
}

/**
 * Announce the result and offer a shortcut to the exact local item.
 * @param value - Validated background response.
 */
function show(value: v.InferOutput<typeof PhotoResultSchema>) {
  clearTimeout(timer)
  result.value = value
  timer = setTimeout(() => {
    result.value = undefined
  }, 8000)
}

/**
 * Save only the photo the user actually selected.
 * @param event - Browser-generated button or palette activation.
 * @param chosen - Selection captured before the palette took focus.
 */
async function save(event: Event, chosen = photo.value) {
  if (!event.isTrusted || isPending.value || !chosen) {
    return
  }

  const current = chosen.link.isConnected && findPhoto(chosen.link)

  if (
    !current
    || current.postId !== chosen.postId
    || current.url !== chosen.url
    || current.image !== chosen.image
  ) {
    clear()
    show({ status: 'failed' })

    return
  }

  isPending.value = true
  result.value = undefined

  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: MEME_MESSAGES.save,
      postId: current.postId,
      url: current.url,
    })

    show(v.is(PhotoResultSchema, response) ? response : { status: 'failed' })
  } catch {
    show({ status: 'failed' })
  } finally {
    isPending.value = false
  }
}

/**
 * Open an existing or newly saved entry without exposing its digest to the page.
 * @param event - Browser-generated button activation.
 */
async function openEditor(event: MouseEvent) {
  if (!event.isTrusted || !result.value || !('hash' in result.value)) {
    return
  }

  try {
    await browser.runtime.sendMessage({
      type: MEME_MESSAGES.edit,
      hash: result.value.hash,
    })
    result.value = undefined
  } catch {
    show({ status: 'failed' })
  }
}

onUnmounted(() => {
  clearTimeout(timer)
})

defineExpose({
  /**
   * Retain only the original photo while the search field owns focus.
   * @returns An action that revalidates the link, image and post at execution.
   */
  getPhotoAction() {
    const chosen = photo.value

    return chosen && !isPending.value
      ? (event: Event) => save(event, chosen)
      : undefined
  },
})
</script>

<template>
  <div
    v-if="photo"
    ref="actionRef"
    :style="position"
    class="pointer-events-auto fixed"
  >
    <Button
      @click.stop.prevent="save"
      :title="i18n.t('memes.collect')"
      :aria-label="i18n.t('memes.collect')"
      :disabled="isPending"
      size="icon-sm"
      class="rounded-full bg-black/75 text-white shadow-sm hover:bg-black"
      ><ImagePlus
    /></Button>
  </div>
  <div
    v-if="isPending || result"
    role="status"
    class="pointer-events-auto fixed bottom-6 left-1/2 flex max-w-[94vw] -translate-x-1/2 items-center gap-2 rounded-xl border bg-background p-3 text-sm text-foreground shadow-lg"
  >
    <span>{{
      result ? i18n.t(`memes.${result.status}`) : i18n.t('common.saving')
    }}</span>
    <Button
      @click="openEditor"
      v-if="result && 'hash' in result"
      size="sm"
      variant="secondary"
      >{{ i18n.t('memes.edit') }}</Button
    >
    <Button
      @click="result = undefined"
      v-if="result"
      :aria-label="i18n.t('common.dismiss')"
      size="icon-sm"
      variant="ghost"
      ><X
    /></Button>
  </div>
</template>
