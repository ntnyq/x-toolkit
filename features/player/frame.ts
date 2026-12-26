import { sanitizeFilenameStem } from '~/features/preferences/utils/filename'

/**
 * Captures the decoded frame before playback advances. A tainted canvas is
 * never retried via another origin or a replacement media source.
 * @param video - Current playback element.
 * @param id - Captured identifier or a local fallback.
 * @param signal - Cancels delivery when the video is recycled.
 * @returns Localized status key for the player feedback surface.
 */
export async function saveFrame(
  video: HTMLVideoElement,
  id: string,
  signal: AbortSignal,
) {
  if (video.mediaKeys) {
    return 'player.blocked'
  }

  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return 'player.noFrame'
  }

  const canvas = document.createElement('canvas')

  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  const ms = Math.round(video.currentTime * 1000)
  const time = [
    Math.floor(ms / 3600000),
    Math.floor(ms / 60000) % 60,
    Math.floor(ms / 1000) % 60,
    ms % 1000,
  ]
    .map((value, index) => String(value).padStart(index === 3 ? 3 : 2, '0'))
    .join('-')

  try {
    const context = canvas.getContext('2d')

    if (!context) {
      return 'errors.actionFailed'
    }

    context.drawImage(video, 0, 0)
    const blob = await new Promise<Blob | null>(resolve =>
      canvas.toBlob(resolve, 'image/png'),
    )

    if (!blob || signal.aborted) {
      return 'errors.actionFailed'
    }

    const link = document.createElement('a')

    link.download = `X-${sanitizeFilenameStem(id).slice(0, 100) || 'video'}-${time}.png`
    const url = URL.createObjectURL(blob)

    try {
      link.href = url
      link.click()
    } finally {
      // Allow the browser to consume the object URL before releasing it.
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }

    return 'player.frame'
  } catch (error) {
    return error instanceof DOMException && error.name === 'SecurityError'
      ? 'player.blocked'
      : 'errors.actionFailed'
  } finally {
    canvas.width = 0
  }
}
