import type { CleanupPreferences } from './types'

/**
 * Match the desktop header and standalone primary navigation, excluding timeline tabs.
 */
const navigation =
  ':is(header nav,header [role="navigation"],nav:has(a[href="/home"]))'

/**
 * Identify More even when X mounts the popup outside the header.
 */
const menuSelector =
  ':is([role="menu"],[data-testid="Dropdown"],[data-slot="xds-menu-content"])'

/**
 * Keep post and account menus with similar actions outside the hide rules.
 */
const moreMenu = `${menuSelector}:has(a:is([href="/settings"],[href^="/settings/"]))`

/**
 * The settings action can be a button in place of a link.
 */
const settingsLabels = new Set([
  'Settings and privacy',
  '设置与隐私',
  '设置和隐私',
  '設定和隱私',
  '設定與隱私',
  '設定とプライバシー',
  '설정 및 개인정보',
])

/**
 * Match destinations and stable controls even when X collapses labels to icons.
 * Each tuple contains a preference, selectors and visible labels for button-only variants.
 */
const links: [keyof CleanupPreferences, string, string][] = [
  [
    'navExplore',
    '[href="/explore"],[data-testid="AppTabBar_Explore_Link"]',
    'Explore',
  ],
  [
    'navNotifications',
    '[href="/notifications"],[data-testid="AppTabBar_Notifications_Link"]',
    'Notifications',
  ],
  [
    'navFollow',
    '[href="/i/people"],[href="/i/connect_people"],[href="/i/follow"],[href="/follow"]',
    'Follow',
  ],
  [
    'navChat',
    '[href="/i/chat"],[href="/messages"],[data-testid="AppTabBar_DirectMessage_Link"]',
    'Chat',
  ],
  [
    'navCalls',
    '[href="/i/calls"],[href="/calls"],[href="/i/chat/calls"]',
    'Calls',
  ],
  [
    'navHistory',
    '[href="/i/history"],[href="/history"],[href="/i/bookmarks"],[href="/i/bookmarks/all"]',
    'History',
  ],
  [
    'navArticles',
    '[href="/i/articles"],[href^="/compose/articles"],[href="/articles"]',
    'Articles',
  ],
  ['navGrok', 'a[href="/i/grok"]', 'Grok'],
  [
    'navPremium',
    'a[href="/i/premium"],a[href^="/i/premium_sign_up"]',
    'Premium',
  ],
  [
    'navProfile',
    '[data-testid="AppTabBar_Profile_Link"],[aria-label="个人资料"],[aria-label="個人資料"],[aria-label="プロフィール"],[aria-label="프로필"]',
    'Profile',
  ],
  ['navPost', '[href="/compose/post"],[href="/compose/tweet"]', 'Post'],
]

/**
 * Menu actions can render as buttons without a destination or accessible label.
 * Compare only complete item names within the More menu.
 */
const menuItems: [keyof CleanupPreferences, string, string[]][] = [
  ['navLists', '[href$="/lists"]', ['Lists', '列表', 'リスト', '리스트']],
  [
    'navCommunities',
    '[href$="/communities"]',
    ['Communities', '社群', '社区', 'コミュニティ', '커뮤니티'],
  ],
  [
    'navCreatorStudio',
    '[href^="/i/creator-studio"],[href^="/i/creator_studio"],[href^="/i/monetization"]',
    [
      'Creator Studio',
      '创作者工作室',
      '創作者工作室',
      'クリエイタースタジオ',
      '크리에이터 스튜디오',
    ],
  ],
  [
    'navBusiness',
    '[href^="/i/business"],[href^="/i/verified-orgs"],[href^="https://business.x.com/"]',
    ['Business', '商业服务', '商业', '商業服務', 'ビジネス', '비즈니스'],
  ],
  [
    'navAds',
    '[href^="https://ads.x.com/"],[href^="https://ads.twitter.com/"],[href="/i/ads"]',
    ['Ads', '广告', '廣告', '広告', '광고'],
  ],
  [
    'navSpace',
    '[href^="/i/spaces/start"],[href="/i/spaces/new"],[data-testid="SideNav_NewSpace_Button"]',
    [
      'Create your Space',
      '创建空间',
      '创建你的空间',
      '建立音訊空間',
      'スペースを作成',
      '스페이스 만들기',
    ],
  ],
]

/**
 * @param flags - Active interface preferences.
 * @returns Selectors restricted to the corresponding X controls.
 */
export function getNavigationSelectors(flags: CleanupPreferences) {
  const hidden: string[] = []

  for (const [key, selector, label] of links) {
    if (flags[key]) {
      hidden.push(`${navigation} :is(${selector},[aria-label="${label}"])`)
    }
  }

  for (const [key, selector] of menuItems) {
    if (flags[key]) {
      hidden.push(`:is(${navigation},${moreMenu}) :is(${selector})`)
    }
  }

  if (flags.navPost) {
    hidden.push(
      'header :is([data-testid="SideNav_NewTweet_Button"],a[href="/compose/post"],a[href="/compose/tweet"],[aria-label="Post"])',
    )
  }

  if (flags.floatingGrok) {
    hidden.push(
      '[data-testid="GrokDrawer"] > button[data-testid="GrokDrawerHeader"]:only-child',
    )
  }

  return hidden
}

/**
 * @param flags - Current switches.
 * @param rows - Elements restored by the shared cleanup lifecycle.
 */
export function collectNavigationRows(
  flags: CleanupPreferences,
  rows: Set<Element>,
) {
  if (links.some(([key]) => flags[key])) {
    for (const item of document.querySelectorAll(
      `${navigation} :is(a,button,[role="link"],[role="button"])`,
    )) {
      const label = item.textContent?.trim()

      if (links.some(([key, , name]) => flags[key] && name === label)) {
        rows.add(item)
      }
    }
  }

  if (!menuItems.some(([key]) => flags[key])) {
    return
  }

  for (const menu of document.querySelectorAll(menuSelector)) {
    const items = menu.querySelectorAll(
      '[role="menuitem"],a,button,[role="button"]',
    )

    if (
      !menu.matches(moreMenu)
      && !Array.from(items).some(item =>
        settingsLabels.has(item.textContent?.trim() ?? ''),
      )
    ) {
      continue
    }

    for (const item of items) {
      const label = item.textContent?.trim() || item.getAttribute('aria-label')

      if (
        label
        && menuItems.some(
          ([key, , names]) => flags[key] && names.includes(label),
        )
      ) {
        rows.add(item)
      }
    }
  }
}
