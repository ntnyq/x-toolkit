/**
 * Shared replay message identifiers for senders and receivers.
 */
export const REPLAY_MESSAGES = {
  /**
   * Claim a playlist job.
   */
  claimHlsJob: 'claim-hls-job',
  /**
   * Report playlist job progress.
   */
  updateHlsJob: 'update-hls-job',
  /**
   * Request playlist quality options.
   */
  getHlsChoices: 'get-hls-choices',
  /**
   * Open a broadcast replay.
   */
  openBroadcastReplay: 'open-broadcast-replay-v1',
  /**
   * Read the requested broadcast replay.
   */
  getBroadcastReplay: 'get-broadcast-replay-v1',
  /**
   * Open a playlist video.
   */
  openHlsVideo: 'open-hls-video-v1',
  /**
   * Read the requested playlist video.
   */
  getHlsVideo: 'get-hls-video-v1',
} as const
