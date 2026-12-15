/**
 * Worker messages that append one frame or request the finalized GIF.
 */
export type GifEncoderRequest =
  | {
      type: 'frame'
      /**
       * Interleaved RGBA bytes transferred from the canvas to the worker.
       */
      pixels: Uint8ClampedArray<ArrayBuffer>
      /**
       * Scaled frame width in pixels.
       */
      width: number
      /**
       * Scaled frame height in pixels.
       */
      height: number
      /**
       * Time in milliseconds to display this frame.
       */
      delay: number
    }
  | { type: 'finish' }
