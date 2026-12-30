/**
 * Host access needed to fetch photos and video posters.
 */
export const IMAGE_PERMISSION = { origins: ['https://pbs.twimg.com/*'] }

/**
 * Shared gif encoder message identifiers for senders and receivers.
 */
export const GIF_ENCODER_MESSAGES = {
  /**
   * Finish encoding the GIF.
   */
  finish: 'finish',
  /**
   * Pass a frame to the GIF encoder.
   */
  frame: 'frame',
} as const
