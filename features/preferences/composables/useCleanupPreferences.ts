import { onScopeDispose, shallowRef } from 'vue'
import { browser } from '#imports'
import {
  AD_OBSERVE_KEY,
  AD_REVIEW_KEY,
  AD_REVIEW_MS,
} from '~/features/ad-stats/model'
import { stopExtensionListener } from '~/utils/extension/context'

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
  'navPost',
  'navLists',
  'navCommunities',
  'navCreatorStudio',
  'navBusiness',
  'navAds',
  'navSpace',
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

/**
 * The master switch and each opt-in hiding rule.
 */
export type CleanupField = (typeof CLEANUP_FIELDS)[number]

/**
 * Only an explicit boolean true enables a rule, including after upgrades.
 * @param values - Raw local storage entries.
 * @returns A complete snapshot with absent and malformed fields disabled.
 */
export function readCleanupPreferences(values: Record<string, unknown>) {
  return Object.fromEntries(
    CLEANUP_FIELDS.map(key => [key, values[`cleanup.${key}`] === true]),
  ) as Record<CleanupField, boolean>
}

/**
 * Shares the same storage subscription between settings and content scripts.
 * @returns Current flags, initialization status and scoped write operations.
 */
export function useCleanupPreferences() {
  const keys = CLEANUP_FIELDS.map(key => `cleanup.${key}`)

  keys.push(AD_REVIEW_KEY, AD_OBSERVE_KEY)
  const values: Record<string, unknown> = {}
  const observing = shallowRef(false)
  const reviewUntil = shallowRef(0)
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const preferences = shallowRef(readCleanupPreferences(values))
  // Explicit false distinguishes a user pause from a fresh installation or reset.
  const isPaused = shallowRef(false)
  const isReady = shallowRef(false)
  const hasError = shallowRef(false)

  /**
   * Publish one consistent snapshot for both storage reads and live changes.
   */
  function sync() {
    clearTimeout(timer)
    observing.value = values[AD_OBSERVE_KEY] === true
    const expiry = values[AD_REVIEW_KEY]
    const remaining = typeof expiry === 'number' ? expiry - Date.now() : 0

    // A stale or invalid deadline must not leave advertising visible indefinitely.
    reviewUntil.value =
      typeof expiry === 'number' && remaining > 0 && remaining <= AD_REVIEW_MS
        ? expiry
        : 0

    if (reviewUntil.value) {
      timer = setTimeout(() => {
        reviewUntil.value = 0
      }, remaining)
    }

    isPaused.value = values['cleanup.enabled'] === false
    preferences.value = readCleanupPreferences(values)
  }

  const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (disposed || area !== 'local') {
      return
    }

    let dirty = false

    for (const key of keys) {
      if (changes[key]) {
        values[key] = changes[key].newValue
        dirty = true
      }
    }

    if (dirty) {
      sync()
    }
  }

  browser.storage.onChanged.addListener(changed)
  onScopeDispose(() => {
    disposed = true
    clearTimeout(timer)
    stopExtensionListener(() =>
      browser.storage.onChanged.removeListener(changed),
    )
  })
  browser.storage.local
    .get(keys)
    .then(snapshot => {
      // The review timer must not be recreated after the scope has stopped.
      if (disposed) {
        return
      }

      // Keep notifications received while the initial read was in flight.
      Object.assign(values, { ...snapshot, ...values })
      sync()
      isReady.value = true
    })
    .catch(() => {
      hasError.value = true
    })

  /**
   * Apply only the specified switches in a single storage notification.
   * @param fields - Rules in the preset or current category.
   * @param value - Desired state of those rules.
   * @param enable - Activate cleanup alongside the selection.
   */
  async function saveRules(
    fields: readonly CleanupField[],
    value: boolean,
    enable = false,
  ) {
    hasError.value = false
    const changes = Object.fromEntries(
      fields.map(field => [`cleanup.${field}`, value]),
    )

    if (enable) {
      changes['cleanup.enabled'] = true
    }

    try {
      await browser.storage.local.set(changes)
    } catch {
      hasError.value = true
    }
  }

  /**
   * Omit the change to reset this section in a single storage operation.
   * @param change - One flag and its desired value.
   */
  async function save(change?: [CleanupField, boolean]) {
    if (change) {
      return saveRules([change[0]], change[1])
    }

    hasError.value = false

    try {
      await browser.storage.local.remove(keys)
    } catch {
      hasError.value = true
    }
  }

  return {
    preferences,
    reviewUntil,
    observing,
    isPaused,
    isReady,
    hasError,
    save,
    saveRules,
  }
}
