/**
 * Media identifiers retained in posts, requests and download records.
 */
export const MEDIA_KINDS = {
  /**
   * An animated image delivered as video.
   */
  animatedGif: 'animated_gif',
  /**
   * A still image attached to a post.
   */
  photo: 'photo',
  /**
   * A video cover image.
   */
  poster: 'poster',
  /**
   * A recorded live broadcast.
   */
  replay: 'replay',
  /**
   * A video rendition.
   */
  video: 'video',
} as const

/**
 * Media attached directly to posts, in the default selection order.
 */
export const POST_MEDIA_KINDS = [
  MEDIA_KINDS.photo,
  MEDIA_KINDS.video,
  MEDIA_KINDS.animatedGif,
] as const
