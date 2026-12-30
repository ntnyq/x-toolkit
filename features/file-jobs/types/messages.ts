import type { GIF_ENCODER_MESSAGES } from '../constants'

/**
 * Worker messages that append one frame or request the finalized GIF.
 */
export type GifEncoderRequest =
  | {
      /**
       * Time in milliseconds to display this frame.
       */
      delay: number
      /**
       * Scaled frame height in pixels.
       */
      height: number
      /**
       * Interleaved RGBA bytes transferred from the canvas to the worker.
       */
      pixels: Uint8ClampedArray<ArrayBuffer>
      type: typeof GIF_ENCODER_MESSAGES.frame
      /**
       * Scaled frame width in pixels.
       */
      width: number
    }
  | { type: typeof GIF_ENCODER_MESSAGES.finish }
