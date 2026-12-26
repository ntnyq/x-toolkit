import { onScopeDispose, shallowRef } from 'vue'
import { browser } from '#imports'
import { stopExtensionListener } from '~/utils/extension/context'

/**
 * Keep the experimental switch in development and experimental builds until live promoted
 * rows have passed the scrolling and recycling checks on X.
 */
export const canHideAds =
  import.meta.env.DEV || import.meta.env.MODE === 'experimental'

/**
 * Independent local keys let simultaneous changes in separate tabs coexist.
 */
export const cleanupFields = [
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
] as const

/**
 * The master switch and each opt-in hiding rule.
 */
export type CleanupField = (typeof cleanupFields)[number]

/**
 * Only an explicit boolean true enables a rule, including after upgrades.
 * @param values - Raw local storage entries.
 * @returns A complete snapshot with absent and malformed fields disabled.
 */
export function readCleanupPreferences(values: Record<string, unknown>) {
  return Object.fromEntries(
    cleanupFields.map(key => [
      key,
      (key !== 'ads' || canHideAds) && values[`cleanup.${key}`] === true,
    ]),
  ) as Record<CleanupField, boolean>
}

/**
 * Shares the same storage subscription between settings and content scripts.
 * @returns Current flags, initialization status and scoped write operations.
 */
export function useCleanupPreferences() {
  const keys = cleanupFields.map(key => `cleanup.${key}`)
  const values: Record<string, unknown> = {}
  const preferences = shallowRef(readCleanupPreferences(values))
  // Explicit false distinguishes a user pause from a fresh installation or reset.
  const paused = shallowRef(false)
  const ready = shallowRef(false)
  const failed = shallowRef(false)

  /**
   * Publish one consistent snapshot for both storage reads and live changes.
   */
  function sync() {
    paused.value = values['cleanup.enabled'] === false
    preferences.value = readCleanupPreferences(values)
  }

  const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (area !== 'local') {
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
  onScopeDispose(() =>
    stopExtensionListener(() =>
      browser.storage.onChanged.removeListener(changed),
    ),
  )
  browser.storage.local
    .get(keys)
    .then(snapshot => {
      // Keep notifications received while the initial read was in flight.
      Object.assign(values, { ...snapshot, ...values })
      sync()
      ready.value = true
    })
    .catch(() => {
      failed.value = true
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
    failed.value = false
    const changes = Object.fromEntries(
      fields.map(field => [`cleanup.${field}`, value]),
    )

    if (enable) {
      changes['cleanup.enabled'] = true
    }

    try {
      await browser.storage.local.set(changes)
    } catch {
      failed.value = true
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

    failed.value = false

    try {
      await browser.storage.local.remove(keys)
    } catch {
      failed.value = true
    }
  }

  return {
    preferences,
    paused,
    ready,
    failed,
    save,
    saveRules,
  }
}
