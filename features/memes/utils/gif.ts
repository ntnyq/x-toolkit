import { decodeGifFrames, readGifInfo } from '@ntnyq/gifkit/decode'

/**
 * Bound animation work independently of compressed size. Limit metadata
 * blocks too, since each block creates a separate object during inspection.
 */
const GIF_LIMITS = {
  /**
   * Maximum area of a single full canvas, in pixels.
   */
  maxCanvasPixels: 16_000_000,
  /**
   * Maximum number of image blocks.
   */
  maxFrames: 350,
  /**
   * Total pixel budget across all displayed frames.
   */
  maxDecodedPixels: 100_000_000,
  /**
   * Cap metadata object allocations.
   */
  maxExtensionBlocks: 16_384,
  /**
   * Maximum total payload of metadata extensions, in bytes.
   */
  maxExtensionBytes: 1024 * 1024,
}

/**
 * Validate all frame data, including frames after the first browser preview.
 * @param bytes - Original GIF87a or GIF89a stream.
 * @returns A local import error, or the number of verified frames.
 */
export async function inspectGif(bytes: ArrayBuffer) {
  try {
    const { width, height, frames } = readGifInfo(bytes, GIF_LIMITS)

    // Tiny delta patches can still require full-canvas compositing on playback.
    if (width * height * frames.length > GIF_LIMITS.maxDecodedPixels) {
      return 'limit'
    }

    if (!frames.length || new Uint8Array(bytes).at(-1) !== 0x3b) {
      return 'invalid'
    }

    let lastYieldMs = performance.now()

    // Release each patch immediately and let the settings page paint during long imports.
    for (const frame of decodeGifFrames(bytes, {
      mode: 'patch',
      limits: GIF_LIMITS,
    })) {
      if (!frame.pixels.length) {
        return 'invalid'
      }

      // Yield after roughly one display frame at 60 Hz.
      if (performance.now() - lastYieldMs > 16) {
        await new Promise(resolve => setTimeout(resolve, 0))
        lastYieldMs = performance.now()
      }
    }

    return frames.length
  } catch (error) {
    return error instanceof RangeError
      && error.message.startsWith('GIF exceeds')
      ? 'limit'
      : 'invalid'
  }
}
