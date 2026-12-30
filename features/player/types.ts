/**
 * Available operations for a mounted player, bound to its current source.
 */
export interface PlayerActions {
  /**
   * Whether the next action closes an existing floating window.
   */
  floating: boolean
  /**
   * Actual playback rate before applying the next preset.
   */
  currentRate?: number
  /**
   * Post owning the verified gallery entry.
   */
  postId?: string
  /**
   * Next playback preset for a finite video.
   */
  rate?: number
  /**
   * Apply the displayed preset to this source only.
   */
  changeRate: () => void
  /**
   * Save an available, unprotected video frame.
   */
  frame?: (event: Event) => Promise<void>
  /**
   * Change the native floating window state.
   */
  pip?: (event: Event) => Promise<void>
  /**
   * Submit the matched cover through the existing image flow.
   */
  poster?: () => Promise<void>
  /**
   * Download only the identified gallery entry.
   */
  video?: (event: Event) => Promise<void>
}
