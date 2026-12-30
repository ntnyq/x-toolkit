/**
 * Shared download message identifiers for senders and receivers.
 */
export const DOWNLOAD_MESSAGES = {
  /**
   * Clear download history.
   */
  clearDownloads: 'clear-downloads',
  /**
   * Apply a download action.
   */
  downloadAction: 'download-action',
  /**
   * Submit a playlist download.
   */
  downloadHls: 'download-hls',
  /**
   * Submit a photo download.
   */
  downloadImage: 'download-image',
  /**
   * Submit a video download.
   */
  downloadVideo: 'download-video',
  /**
   * Submit a batch of videos.
   */
  downloadVideos: 'download-videos',
  /**
   * Read download history.
   */
  getDownloads: 'get-downloads',
  /**
   * Cancel a queued download.
   */
  cancelQueueTask: 'cancel-queue-task',
} as const
