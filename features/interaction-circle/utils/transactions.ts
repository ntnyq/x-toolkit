import { raceWithSignal } from '@ntnyq/utils'
import { CIRCLE_RETENTION_DAYS } from '~/schemas/interaction-circle/model'
import type { IDBPTransaction } from 'idb'

/**
 * Rolling retention window for local records and scan history.
 */
export const RETENTION_MS = CIRCLE_RETENTION_DAYS * 86400000

/**
 * Bound the caller's wait as well as the underlying database transaction.
 * @template T - Successful operation result.
 * @param timeoutMs - Time budget including connection acquisition.
 * @param operation - Database work that checks cancellation before opening a transaction.
 * @param parent - Optional cancellation from the active scan.
 * @returns The result before the deadline.
 */
export async function withCircleDeadline<T>(
  timeoutMs: number,
  operation: (signal: AbortSignal) => Promise<T>,
  parent?: AbortSignal,
) {
  parent?.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort()

  parent?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, timeoutMs)

  try {
    return await raceWithSignal(operation(controller.signal), controller.signal)
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', abort)
  }
}

/**
 * @param ownerId - Prefix common to every store.
 * @returns Composite key range covering only that account.
 */
export function ownerRange(ownerId: string) {
  return IDBKeyRange.bound([ownerId], [ownerId, []])
}

/**
 * Wait for transaction completion and preserve the original request failure.
 * @param tx - Transaction owning every request in the operation.
 * @param operation - Reads or writes that must finish together.
 * @param signal - Abort outstanding reads or writes when the caller cancels or times out.
 * @param onPendingCommit - Notify the caller if the deadline arrives after abort becomes impossible.
 * @returns The operation result after a successful commit.
 */
export async function runCircleTransaction<T>(
  tx: Pick<IDBPTransaction, 'abort' | 'done'>,
  operation: () => Promise<T>,
  signal?: AbortSignal,
  onPendingCommit?: (result: T | undefined) => void,
) {
  // A native write can abort before the next awaited request settles.
  // Observe rejection immediately and still await the original promise below.
  let result: T | undefined
  const settled = tx.done.catch(() => undefined)
  const abort = () => {
    try {
      tx.abort()
    } catch {
      // The browser may already have committed or aborted the transaction.
      if (signal?.aborted) {
        onPendingCommit?.(result)
      }
    }
  }

  signal?.addEventListener('abort', abort, { once: true })

  try {
    signal?.throwIfAborted()
    result = await operation()

    await tx.done

    return result
  } catch (error) {
    // Synchronous failures may leave earlier writes pending.
    abort()

    await settled

    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}
