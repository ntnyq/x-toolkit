import {
  AudioLines,
  BadgeCheck,
  Bell,
  Bookmark,
  Building2,
  ChartNoAxesColumn,
  CircleDotDashed,
  Columns2,
  Crown,
  Ellipsis,
  FilePenLine,
  HeartHandshake,
  Link2,
  List,
  Megaphone,
  MessageCircle,
  Newspaper,
  NotepadText,
  Orbit,
  PanelRight,
  PenLine,
  Phone,
  Radio,
  RadioTower,
  Rocket,
  Search,
  ShieldCheck,
  SquareArrowOutUpRight,
  TrendingUp,
  TvMinimalPlay,
  UserRound,
  UserRoundPlus,
  UsersRound,
  Zap,
} from '@lucide/vue'
import type { LucideIcon } from '@lucide/vue'
import type { CleanupField } from '../composables/useCleanupPreferences'

/**
 * Individual hide rules, independent of the global pause state.
 */
export type CleanupRule = Exclude<CleanupField, 'enabled'>

/**
 * Additive preset keeps search, profile information and promoted content untouched.
 */
export const recommendedRules: readonly CleanupRule[] = [
  'news',
  'trends',
  'suggestions',
  'subscription',
  'sidebarLive',
  'recommendations',
  'liveCards',
  'homeSpaces',
  'navGrok',
  'navPremium',
  'navCreatorStudio',
  'navBusiness',
  'navAds',
  'postGrok',
  'floatingGrok',
]

/**
 * The sidebar master hides these modules without overwriting their values.
 */
export const SIDEBAR_MODULES = [
  'sidebarLive',
  'news',
  'trends',
  'suggestions',
  'subscription',
  'footer',
] as const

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
 * Every rule has a switch icon. The navigation previews share these icons.
 */
export const cleanupIcons: Record<CleanupRule, LucideIcon> = {
  ads: Megaphone,
  affiliations: Building2,
  blueChecks: BadgeCheck,
  floatingGrok: Orbit,
  footer: Link2,
  homeSpaces: Radio,
  liveCards: TvMinimalPlay,
  navAds: SquareArrowOutUpRight,
  navArticles: FilePenLine,
  navBusiness: Zap,
  navCalls: Phone,
  navChat: MessageCircle,
  navCommunities: UsersRound,
  navCreatorStudio: Rocket,
  navExplore: Search,
  navFollow: UserRoundPlus,
  navGrok: Orbit,
  navHistory: Bookmark,
  navLists: NotepadText,
  navNotifications: Bell,
  navPost: PenLine,
  navPremium: BadgeCheck,
  navProfile: UserRound,
  navSpace: AudioLines,
  news: Newspaper,
  officialChecks: ShieldCheck,
  postGrok: Orbit,
  promotedSuggestions: TrendingUp,
  recommendations: UserRoundPlus,
  searchReplyAds: Search,
  sidebar: PanelRight,
  sidebarLive: RadioTower,
  spaceCards: AudioLines,
  spaceRings: CircleDotDashed,
  subscribeButton: HeartHandshake,
  subscriberTab: UsersRound,
  subscription: Crown,
  suggestions: UserRoundPlus,
  trends: TrendingUp,
  views: ChartNoAxesColumn,
}

/**
 * Each available rule has a single editor. The preview uses the same group IDs.
 */
export const CLEANUP_GROUPS = [
  {
    icon: PanelRight,
    id: 'rightColumn',
    keys: ['sidebar', ...SIDEBAR_MODULES],
  },
  {
    icon: List,
    id: 'timeline',
    keys: ['recommendations', 'liveCards'],
  },
  {
    icon: Megaphone,
    id: 'promotions',
    keys: ['ads', 'searchReplyAds', 'promotedSuggestions'],
  },
  {
    icon: Radio,
    id: 'spaces',
    keys: ['homeSpaces', 'spaceCards', 'spaceRings'],
  },
  {
    icon: UserRound,
    id: 'profile',
    keys: ['subscribeButton', 'subscriberTab'],
  },
  {
    icon: BadgeCheck,
    id: 'badges',
    keys: ['affiliations', 'blueChecks', 'officialChecks'],
  },
  {
    icon: Columns2,
    id: 'navigation',
    keys: [...NAVIGATION_LINKS, 'navPost', 'floatingGrok'],
  },
  {
    icon: Ellipsis,
    id: 'moreMenu',
    keys: MORE_MENU_ITEMS,
  },
  { icon: MessageCircle, id: 'actions', keys: ['postGrok', 'views'] },
] as const

/**
 * Selected editor and its corresponding preview scene.
 */
export type CleanupGroup = (typeof CLEANUP_GROUPS)[number]
