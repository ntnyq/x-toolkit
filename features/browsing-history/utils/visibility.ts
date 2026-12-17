/**
 * Long posts use the viewport as the denominator. Hidden or off-screen posts never qualify.
 */
export function isVisible(
  rect: DOMRect,
  height: number,
  width: number,
  detail = false,
) {
  const visible = Math.min(rect.bottom, height) - Math.max(0, rect.top)

  return (
    rect.width > 0
    && rect.height > 0
    && rect.right > 0
    && rect.left < width
    && visible > 0
    && (detail || visible >= Math.min(rect.height, height) / 2)
  )
}

/**
 * Credits only elapsed playback, bounded by wall time to exclude seeks and buffering.
 */
export function getPlaybackDelta(
  seconds: number,
  elapsedMs: number,
  rate: number,
) {
  if (
    seconds <= 0
    || elapsedMs <= 0
    || rate <= 0
    // A single timeupdate interval of slack accommodates coarse media clocks.
    || seconds > (elapsedMs * rate) / 1000 + 0.25
  ) {
    return 0
  }

  return Math.min(seconds / rate, elapsedMs / 1000)
}
