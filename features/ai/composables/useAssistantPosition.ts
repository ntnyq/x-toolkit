import { useEventListener } from '@vueuse/core'
import { nextTick, useTemplateRef, watch } from 'vue'
import type { Ref } from 'vue'
import type { AssistantProps } from '../types'

/**
 * Inputs scoped to the mounted assistant panel.
 */
interface UseAssistantPositionOptions {
  /**
   * Live panel properties.
   */
  props: AssistantProps
  /**
   * Panel visibility.
   */
  isOpen: Ref<boolean>
}
/**
 * Keep the popover inside the available viewport.
 * @param options - Dependencies for this editor instance.
 * @returns Editor-local state and handlers.
 */
export function useAssistantPosition(options: UseAssistantPositionOptions) {
  const { props, isOpen } = options
  /**
   * Root element of the floating panel.
   */
  const panelRef = useTemplateRef<HTMLElement>('panelRef')

  /**
   * Anchor for viewport-aware positioning.
   */
  const anchorRef = useTemplateRef<HTMLElement>('anchorRef')

  useEventListener(window, 'resize', position)
  useEventListener(window, 'scroll', position, true)

  /**
   * Place above or below the trigger, clamped to the available viewport.
   */
  function position() {
    const rect = (
      props.readOnly ? props.editor : anchorRef.value
    )?.getBoundingClientRect()
    const el = panelRef.value

    if (!rect || !el) {
      return
    }

    if (props.readOnly) {
      el.style.left = `${Math.max(8, (innerWidth - el.offsetWidth) / 2)}px`
      el.style.top = '8vh'
      el.style.maxHeight = '84vh'

      return
    }

    const above = rect.top > innerHeight - rect.bottom

    el.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8))}px`
    el.style.top = above ? 'auto' : `${rect.bottom + 6}px`
    el.style.bottom = above ? `${innerHeight - rect.top + 6}px` : 'auto'
    el.style.maxHeight = `${Math.max(140, (above ? rect.top : innerHeight - rect.bottom) - 16)}px`
  }

  watch(
    isOpen,
    async visible => {
      if (visible) {
        await nextTick()

        if (
          panelRef.value?.showPopover
          && !panelRef.value.matches(':popover-open')
        ) {
          panelRef.value.showPopover()
        }

        position()

        if (props.readOnly) {
          panelRef.value?.focus()
        }
      }
    },
    { immediate: true },
  )

  return {
    panelRef,
  }
}
