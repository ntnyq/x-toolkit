import type { CleanupPreferences } from './types'

/**
 * @param flags - Profile header and tab preferences.
 * @returns Profile controls outside posts and dialogs.
 */
export function getProfileSelectors(flags: CleanupPreferences) {
  const hidden: string[] = []
  const primary = 'main [data-testid="primaryColumn"]'

  if (flags.subscribeButton) {
    hidden.push(
      `${primary} :is(button,[role="button"]):is([data-testid$="-subscribe"],[data-testid="superFollowSubscribe"],[data-testid="subscribe"],[aria-label="Subscribe"],[aria-label="订阅"],[aria-label="訂閱"],[aria-label="サブスクライブ"],[aria-label="구독"]):not(article *,[role="dialog"] *,[data-testid="UserCell"] *)`,
    )
  }

  if (flags.subscriberTab) {
    hidden.push(
      `${primary} [role="tablist"] a[role="tab"][href$="/superfollows"]:not([aria-selected="true"])`,
    )
  }

  return hidden
}
