import type { browser } from '#imports'
import type { createDownloadManager } from '../downloadManager'

/**
 * Browser sender type includes window ownership for recovery operations.
 */
type Listener = Parameters<typeof browser.runtime.onMessage.addListener>[0]
/**
 * Preserve the browser response channel while delegating sender checks.
 */
export type MessageContext = {
  /**
   * Envelope validated as a record before dispatch.
   */
  message: Record<string, unknown>
  /**
   * Browser-provided identity, checked by the destination handler.
   */
  sender: Parameters<Listener>[1]
  /**
   * Response callback for the original message channel.
   */
  sendResponse: (response: unknown) => void
  /**
   * Discriminator awaiting handler-specific validation.
   */
  type: unknown
}
/**
 * Shared queue instance supplied by the worker entrypoint.
 */
export type DownloadManager = ReturnType<typeof createDownloadManager>
