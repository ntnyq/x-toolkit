import {
  BadgeCheck,
  Columns2,
  List,
  MessageCircle,
  PanelRight,
  Radio,
  UserRound,
} from '@lucide/vue'
import { canHideAds } from '../composables/useCleanupPreferences'
import type { CleanupField } from '../composables/useCleanupPreferences'

/**
 * Individual hide rules, independent of the global pause state.
 */
export type CleanupRule = Exclude<CleanupField, 'enabled'>

/**
 * Additive preset keeps search, profile information and experimental rules untouched.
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
  'postGrok',
  'floatingGrok',
]

/**
 * The sidebar master hides these modules without overwriting their values.
 */
export const sidebarModules = [
  'sidebarLive',
  'news',
  'trends',
  'suggestions',
  'subscription',
  'footer',
] as const

/**
 * Each available rule has a single editor. The preview uses the same group IDs.
 */
export const cleanupGroups = [
  { icon: PanelRight, id: 'rightColumn', keys: ['sidebar', ...sidebarModules] },
  {
    icon: List,
    id: 'timeline',
    keys: [
      'recommendations',
      'liveCards',
      ...(canHideAds ? ['ads' as const] : []),
    ],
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
    keys: ['navGrok', 'navPremium', 'navCommunities', 'floatingGrok'],
  },
  { icon: MessageCircle, id: 'actions', keys: ['postGrok', 'views'] },
] as const

/**
 * Selected editor and its corresponding preview scene.
 */
export type CleanupGroup = (typeof cleanupGroups)[number]
