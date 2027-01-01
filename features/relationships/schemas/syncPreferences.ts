import * as v from 'valibot'
import { SYNC_CHOICES } from '../constants/syncPreferences'

/**
 * Only scrolling options cross the extension-to-page boundary.
 */
export const ScrollPreferencesSchema = v.strictObject({
  adaptive: v.boolean(),
  background: v.boolean(),
  intervalMs: v.picklist(SYNC_CHOICES.intervalMs),
  screens: v.picklist(SYNC_CHOICES.screens),
})

/**
 * Authorized pacing for a single native list read.
 */
export type ScrollPreferences = v.InferOutput<typeof ScrollPreferencesSchema>

/**
 * Validate persisted settings before creating a sync tab.
 */
export const SyncPreferencesSchema = v.object({
  ...ScrollPreferencesSchema.entries,
  autoClose: v.boolean(),
  // Upgrade saved policies without losing existing timing choices.
  background: v.optional(v.boolean(), true),
  idleSeconds: v.picklist(SYNC_CHOICES.idleSeconds),
  loadSeconds: v.picklist(SYNC_CHOICES.loadSeconds),
})

/**
 * One immutable policy per full scan.
 */
export type SyncPreferences = v.InferOutput<typeof SyncPreferencesSchema>
