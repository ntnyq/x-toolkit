/**
 * Keep the preview and editor in the same order. Post and floating Grok
 * are rendered separately from the primary links.
 */
export const NAVIGATION_LINKS = [
  'navExplore',
  'navNotifications',
  'navFollow',
  'navChat',
  'navCalls',
  'navHistory',
  'navArticles',
  'navGrok',
  'navPremium',
  'navProfile',
] as const

/**
 * The More popup ends with a permanent settings link after these optional rows.
 */
export const MORE_MENU_ITEMS = [
  'navLists',
  'navCommunities',
  'navCreatorStudio',
  'navBusiness',
  'navAds',
  'navSpace',
] as const

/**
 * Independent local keys let simultaneous changes in separate tabs coexist.
 */
export const CLEANUP_FIELDS = [
  'enabled',
  'sidebar',
  'news',
  'trends',
  'suggestions',
  'subscription',
  'footer',
  'recommendations',
  ...NAVIGATION_LINKS,
  'navPost',
  ...MORE_MENU_ITEMS,
  'postGrok',
  'views',
  'floatingGrok',
  'homeSpaces',
  'spaceCards',
  'spaceRings',
  'sidebarLive',
  'liveCards',
  'subscribeButton',
  'subscriberTab',
  'affiliations',
  'blueChecks',
  'officialChecks',
  'ads',
  'searchReplyAds',
  'promotedSuggestions',
] as const
