/**
 * Shared capture message identifiers for senders and receivers.
 */
export const CAPTURE_MESSAGES = {
  /**
   * Request captured page data.
   */
  ready: 'ready',
  /**
   * Forward a captured post.
   */
  post: 'post',
  /**
   * Forward a captured profile.
   */
  profile: 'profile',
  /**
   * Identify the current viewer.
   */
  viewer: 'viewer',
  /**
   * Forward captured relationships.
   */
  relationships: 'relationships',
  /**
   * Notify content scripts that capture is available.
   */
  captureReady: 'capture-ready',
  /**
   * Forward a captured broadcast replay.
   */
  broadcastReplay: 'broadcast-replay',
  /**
   * Request a captured replay.
   */
  getCapturedBroadcastReplay: 'get-captured-broadcast-replay',
  /**
   * Request a captured video playlist.
   */
  getCapturedHlsVideo: 'get-captured-hls-video',
  /**
   * Request videos on the current page.
   */
  getPageVideos: 'get-page-videos',
  /**
   * Toggle the content panel.
   */
  togglePanel: 'toggle-panel',
  /**
   * Request the current viewer.
   */
  requestViewer: 'request-viewer',
  /**
   * Forward identities found in a timeline.
   */
  timelineIdentities: 'timeline-identities',
  /**
   * Forward authors of captured posts.
   */
  postAuthors: 'post-authors',
  /**
   * Change reader capture settings.
   */
  readerEnabled: 'reader-enabled',
  /**
   * Forward posts for reading.
   */
  readerPosts: 'reader-posts',
} as const
