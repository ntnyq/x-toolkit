import type { ContentScriptContext } from '#imports'

export function createContentScriptContext() {
  const controller = new AbortController()
  const events = new EventTarget()
  const invalidationCallbacks = new Set<() => void>()
  const ctx: Pick<
    ContentScriptContext,
    | 'signal'
    | 'options'
    | 'isInvalid'
    | 'isValid'
    | 'onInvalidated'
    | 'addEventListener'
  > = {
    signal: controller.signal,
    options: { cssInjectionMode: 'ui' },
    get isInvalid() {
      return controller.signal.aborted
    },
    get isValid() {
      return !controller.signal.aborted
    },
    onInvalidated(callback: () => void) {
      invalidationCallbacks.add(callback)

      return () => invalidationCallbacks.delete(callback)
    },
    addEventListener(
      _target: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: AddEventListenerOptions | boolean,
    ) {
      events.addEventListener(type, listener, {
        ...(typeof options === 'boolean' ? { capture: options } : options),
        signal: controller.signal,
      })
    },
  }

  return {
    ctx: ctx as ContentScriptContext,
    invalidationCallbacks,
    events,
    invalidate() {
      if (controller.signal.aborted) {
        return
      }

      controller.abort()

      for (const callback of invalidationCallbacks) {
        callback()
      }
    },
    sendMessage(data: unknown) {
      const message: Pick<
        MessageEvent<unknown>,
        'source' | 'origin' | 'data'
      > = {
        source: window,
        origin: location.origin,
        data,
      }

      events.dispatchEvent(Object.assign(new Event('message'), message))
    },
  }
}
