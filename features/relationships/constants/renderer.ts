/**
 * Arrow geometry and fill shared by the page and settings legend.
 */
export const BADGES = {
  incoming: { color: '#126bb6', path: 'M17 10H3m5-5-5 5 5 5' },
  mutual: { color: '#008362', path: 'M3 6h14l-4-4M17 14H3l4 4' },
  outgoing: { color: '#bd5600', path: 'M3 10h14m-5-5 5 5-5 5' },
}

/**
 * The redesigned hover card uses a portal with no legacy test ID.
 */
export const HOVER_CARDS =
  '[data-testid="HoverCard"],[data-testid="UserHoverCard"],[data-base-ui-portal] [data-base-ui-focusable][data-side]'

/**
 * Account rows and cards share the same link and follow controls.
 */
export const CARDS = `[data-testid="UserCell"],${HOVER_CARDS}`

/**
 * Nested quotes and hover cards own their metadata independently of the outer post.
 */
export const ROWS = `article,${CARDS},[data-testid="quoteTweet"],[data-slot="embedded-tweet-frame"],article [role="link"]:has([data-testid="User-Name"])`

/**
 * Include standalone profile avatars alongside identified author rows.
 */
export const PROFILES =
  '[data-testid^="UserAvatar-Container-"],main a[href$="/photo"]:has(> .x-avatar)'

/**
 * Candidate roots to discover on page load and during virtual scrolling.
 */
export const ROOTS = `${ROWS},${PROFILES}`
