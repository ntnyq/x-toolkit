import { computed } from 'vue'
import { useOverlayTarget } from './useOverlayTarget'

/**
 * Connects an overlay to the open state and cancellable Escape event of its root.
 */
interface UseOverlayPortalOptions {
  /**
   * Requests a state change from the owning Reka control.
   */
  onOpenChange: (open: boolean) => void
  /**
   * Gives the consumer a chance to keep the overlay open.
   */
  onEscapeKeyDown: (event: KeyboardEvent) => void
}

/**
 * Keeps overlays in the owning surface and handles Escape before WXT isolates it.
 *
 * @param options - Root state and event callbacks for the current layer.
 * @returns Reactive portal bindings and a local Escape handler.
 */
export function useOverlayPortal(options: UseOverlayPortalOptions) {
  const target = useOverlayTarget()
  // Only a pending target requires inline rendering. Standalone pages use the default portal.
  const portal = computed(() => ({
    to: target?.value ?? undefined,
    disabled: target?.value === null,
  }))

  /**
   * Respects cancellation before requesting dismissal of this layer.
   *
   * @param event - Key event received inside the owning surface.
   */
  function handleEscape(event: KeyboardEvent) {
    options.onEscapeKeyDown(event)

    if (!event.defaultPrevented) {
      options.onOpenChange(false)
    }
  }

  return {
    portal,
    handleEscape,
  }
}
