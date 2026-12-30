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

/**
 * Local states of a conversion item.
 */
export const FILE_JOB_STATES = {
  /**
   * Currently converting.
   */
  active: 'active',
  /**
   * Conversion cancelled.
   */
  cancelled: 'cancelled',
  /**
   * File saved.
   */
  complete: 'complete',
  /**
   * Conversion failed.
   */
  failed: 'failed',
  /**
   * Ready to start.
   */
  pending: 'pending',
} as const
