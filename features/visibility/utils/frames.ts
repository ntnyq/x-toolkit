/**
 * Keep virtual lists and menus responsive while Chrome suspends animation frames
 * in the hidden document. Restore native scheduling on activation or scan release.
 * @param marker - Allow background pulses only on the marked temporary document.
 */
export function enableBackgroundFrames(marker?: string) {
  const request = window.requestAnimationFrame
  const cancel = window.cancelAnimationFrame
  const pending = new Map<number, FrameRequestCallback>()
  let timer: number | undefined

  function flush() {
    const time = performance.now()

    for (const [key, run] of [...pending]) {
      if (pending.delete(key)) {
        cancel.call(window, key)

        try {
          run(time)
        } catch {
          // One page callback must not strand the rest of the frame.
        }
      }
    }
  }

  function pulse(event: MessageEvent) {
    if (
      marker
      && document.hidden
      && location.hash === marker
      && event.source === window
      && event.origin === location.origin
    ) {
      if (event.data?.circleRelease === marker) {
        restore()
      } else if (event.data?.circlePulse === marker) {
        flush()
      }
    }
  }

  if (marker) {
    window.addEventListener('message', pulse)
  }

  // Batch the page's waiting callbacks into a single timer per hidden frame.
  window.requestAnimationFrame = callback => {
    const id = request.call(window, time => {
      if (pending.delete(id)) {
        callback(time)
      }
    })

    pending.set(id, callback)
    timer ??= window.setTimeout(() => {
      timer = undefined
      flush()
    }, 100)

    return id
  }
  window.cancelAnimationFrame = id => {
    pending.delete(id)
    cancel.call(window, id)
  }

  function restore() {
    document.removeEventListener('visibilitychange', restore)

    if (marker) {
      window.removeEventListener('message', pulse)
    }

    window.requestAnimationFrame = request
    window.cancelAnimationFrame = cancel
    window.clearTimeout(timer)
  }

  document.addEventListener('visibilitychange', restore)
}
