import { openArchiveDatabase } from './archiveRepository'
import type { ArchiveDatabase } from '../types'

/**
 * Serialize archive mutations and reuse only successfully opened connections.
 * @returns An executor scoped to one manager.
 */
export function createArchiveExecutor() {
  let database: ArchiveDatabase | undefined
  let pendingOperation = Promise.resolve()

  return function runExclusiveArchiveOperation<T>(
    operation: (db: ArchiveDatabase) => Promise<T>,
  ) {
    const result = pendingOperation.then(async () => {
      database ??= await openArchiveDatabase()

      return operation(database)
    })

    // Keep the original failure visible to the caller without blocking the next request.
    pendingOperation = result.then(() => undefined).catch(() => undefined)

    return result
  }
}
