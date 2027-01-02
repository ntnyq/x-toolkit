import { saveExport } from '~/utils/download/saveBlob'
import { getCircleLayout } from './layout'
import type { CirclePicture } from '../types'

/**
 * @param width - Display width in CSS pixels.
 * @param density - Physical pixels per CSS pixel.
 * @returns Preview side in device pixels, capped at the original rendering resolution.
 */
export function getPreviewSize(width: number, density: number) {
  return Math.min(1280, Math.max(1, Math.ceil(width * density)))
}

/**
 * Paint the same normalized snapshot at preview and export resolutions.
 * @param canvas - Square destination, cleared before each redraw.
 * @param picture - Public identities, background and optional footer.
 * @param images - Successfully decoded portraits keyed by stable account ID.
 * @returns Hit targets in unit coordinates for the preview.
 */
export function drawCircle(
  canvas: HTMLCanvasElement,
  picture: CirclePicture,
  images: Map<string, ImageBitmap>,
) {
  const ctx = canvas.getContext('2d')

  if (!ctx) {
    throw new Error('Canvas unavailable')
  }

  const { profiles, background, caption } = picture
  const size = canvas.width

  ctx.clearRect(0, 0, size, size)

  if (background !== 'transparent') {
    ctx.fillStyle = background === 'white' ? '#fff' : '#121821'
    ctx.fillRect(0, 0, size, size)
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const points = getCircleLayout(profiles.length - 1, !!caption)

  profiles.forEach(({ userId, handle }, index) => {
    const point = points[index]!
    const x = point.x * size
    const y = point.y * size
    const radius = point.radius * size
    const image = images.get(userId)

    ctx.save()
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, 2 * Math.PI)
    ctx.clip()

    if (image) {
      ctx.drawImage(image, x - radius, y - radius, 2 * radius, 2 * radius)
    } else {
      // Golden-angle spacing separates neighboring numeric IDs.
      ctx.fillStyle = `hsl(${(Number(userId.slice(-6)) * 137.5) % 360} 46% 39%)`
      ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius)
      ctx.fillStyle = '#fff'
      ctx.font = `600 ${radius}px system-ui`
      ctx.fillText(handle?.[0]?.toUpperCase() ?? '?', x, y)
    }

    ctx.restore()
  })

  if (caption) {
    ctx.fillStyle = background === 'dark' ? '#fff' : '#182435'
    ctx.font = `600 ${size * 0.035}px system-ui`
    ctx.fillText(caption[0], size / 2, size * 0.9, size * 0.9)
    ctx.font = `${size * 0.024}px system-ui`
    ctx.fillText(caption[1], size / 2, size * 0.95, size * 0.9)
  }

  return points
}

/**
 * Release the high-resolution backing store immediately after encoding.
 * @param picture - Same snapshot as the visible preview.
 * @param images - Live bitmaps reused synchronously before encoding.
 * @param size - Requested side in pixels.
 * @param filename - Local calendar range with PNG extension.
 */
export async function downloadCircle(
  picture: CirclePicture,
  images: Map<string, ImageBitmap>,
  size: number,
  filename: string,
) {
  const canvas = document.createElement('canvas')

  canvas.width = canvas.height = size

  try {
    drawCircle(canvas, picture, images)
    const blob = await new Promise<Blob | null>(resolve =>
      canvas.toBlob(resolve, 'image/png'),
    )

    if (!blob) {
      throw new Error('PNG encoding failed')
    }

    await saveExport(blob, filename)
  } finally {
    canvas.width = canvas.height = 0
  }
}
