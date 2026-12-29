/**
 * Keep virtual lists and menus responsive while Chrome suspends animation frames
 * in the temporary hidden document. Restore native scheduling on activation.
 */
export function enableBackgroundFrames() {
  const request = window.requestAnimationFrame
  const cancel = window.cancelAnimationFrame
  const pending = new Map<number, FrameRequestCallback>()
  let timer: number | undefined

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
      const time = performance.now()

      for (const [key, run] of [...pending]) {
        if (pending.delete(key)) {
          cancel.call(window, key)
          run(time)
        }
      }
    }, 100)

    return id
  }
  window.cancelAnimationFrame = id => {
    pending.delete(id)
    cancel.call(window, id)
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      window.requestAnimationFrame = request
      window.cancelAnimationFrame = cancel
      window.clearTimeout(timer)
    },
    { once: true },
  )
}
