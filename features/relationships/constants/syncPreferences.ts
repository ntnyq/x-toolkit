import type { SyncPreferences } from '../schemas/syncPreferences'

/**
 * Prevent a suspended worker from accumulating an unlimited backlog.
 */
export const MAX_FOLLOWING_PAGES = 20

/**
 * Choices shared by the settings form and the native page command.
 */
export const SYNC_CHOICES = {
  /**
   * Seconds without a new distinct account during pagination.
   */
  idleSeconds: Array.from({ length: 111 }, (_, i) => i + 10),
  /**
   * Milliseconds between scroll attempts, in 100 ms steps.
   */
  intervalMs: Array.from({ length: 10 }, (_, i) => (i + 1) * 100),
  /**
   * Seconds allowed for each navigation and its initial response.
   */
  loadSeconds: Array.from({ length: 56 }, (_, i) => i + 5),
  /**
   * Viewport multiples, in half-screen steps.
   */
  screens: Array.from({ length: 10 }, (_, i) => (i + 1) / 2),
}

/**
 * Use responsive pagination while retaining automatic cleanup.
 */
export const DEFAULT_SYNC_PREFERENCES: SyncPreferences = {
  adaptive: true,
  autoClose: true,
  background: true,
  idleSeconds: 30,
  intervalMs: 200,
  loadSeconds: 15,
  screens: 2,
}
