/**
 * HLS resources with different URL validation rules.
 */
export const REPLAY_RESOURCES = {
  /**
   * Master or media playlist.
   */
  playlist: 'playlist',
  /**
   * Media fragment or initialization segment.
   */
  segment: 'segment',
} as const

/**
 * Resource kind used to select the URL validation rules.
 */
export type ReplayResource =
  (typeof REPLAY_RESOURCES)[keyof typeof REPLAY_RESOURCES]

/**
 * Track types staged and validated during replay assembly.
 */
export const REPLAY_TRACKS = {
  /**
   * Separate audio rendition.
   */
  audio: 'audio',
  /**
   * Primary video track.
   */
  video: 'video',
} as const

/**
 * Media track being assembled or validated.
 */
export type ReplayTrackKind = (typeof REPLAY_TRACKS)[keyof typeof REPLAY_TRACKS]
