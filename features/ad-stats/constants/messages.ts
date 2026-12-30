/**
 * Shared ad message identifiers for senders and receivers.
 */
export const AD_MESSAGES = {
  /**
   * Change ad detection settings.
   */
  adsEnabled: 'ads-enabled',
  /**
   * Forward captured timeline ad data.
   */
  adTimeline: 'ad-timeline',
  /**
   * Clear ad statistics.
   */
  clearAdStats: 'clear-ad-stats',
  /**
   * Record hidden ads.
   */
  recordHiddenAds: 'record-hidden-ads',
} as const
