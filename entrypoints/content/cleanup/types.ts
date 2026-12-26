import type { CleanupField } from '~/features/preferences/composables/useCleanupPreferences'

/**
 * The master flag is checked before evaluating page-specific selectors.
 */
export type CleanupPreferences = Record<CleanupField, boolean>
