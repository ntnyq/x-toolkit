import { browser } from '#imports'
import { resolveSavedFileInfo } from '~/utils/download/savedFile'
import {
  commitMediaChanges,
  parseMediaRecord,
  setMediaStatus,
} from './archiveRepository'
import type {
  ArchiveFileRecord,
  ArchiveMediaRecord,
  ArchiveTask,
} from '~/schemas/archive/model'
import type { ArchiveDatabase } from '../types'

/**
 * Maximum number of media records held across a write transaction.
 */
const ARCHIVE_RESET_BATCH_SIZE = 50
/**
 * Limit concurrent browser IPC calls during file verification.
 */
const ARCHIVE_FILE_VERIFY_CONCURRENCY = 5

/**
 * Resume the status index after the last processed primary key, even if its status changed.
 * @param db - Open archive connection.
 * @param key - Task and status to scan.
 * @param after - Last consumed primary key.
 * @returns At most one batch, with no transaction held during browser calls.
 */
async function readArchiveMediaBatch(
  db: ArchiveDatabase,
  key: [string, ArchiveMediaRecord['status']],
  after?: [string, string],
) {
  // The first page can be loaded in one IndexedDB request.
  if (!after) {
    return (
      await db.getAllFromIndex('media', 'status', key, ARCHIVE_RESET_BATCH_SIZE)
    ).map(parseMediaRecord)
  }

  const index = db.transaction('media').store.index('status')
  let cursor = await index.openCursor(key)

  if (cursor) {
    if (indexedDB.cmp(cursor.primaryKey, after) < 0) {
      cursor = await cursor.continuePrimaryKey(key, after)
    }

    if (cursor && indexedDB.cmp(cursor.primaryKey, after) === 0) {
      cursor = await cursor.continue()
    }
  }

  const items: ArchiveMediaRecord[] = []

  while (cursor) {
    items.push(parseMediaRecord(cursor.value))

    if (items.length === ARCHIVE_RESET_BATCH_SIZE) {
      break
    }

    cursor = await cursor.continue()
  }

  return items
}

/**
 * Stream queued submissions in primary key order.
 * @param db - Open archive connection.
 * @param taskId - Task whose queue is being controlled or reconciled.
 * @yields Validated queue records from bounded pages.
 */
export async function* readQueuedArchiveMedia(
  db: ArchiveDatabase,
  taskId: string,
) {
  let after: [string, string] | undefined

  while (true) {
    const batch = await readArchiveMediaBatch(db, [taskId, 'queued'], after)

    yield* batch
    const last = batch.at(-1)

    if (!last || batch.length < ARCHIVE_RESET_BATCH_SIZE) {
      return
    }

    after = [taskId, last.sort]
  }
}

/**
 * Check a native receipt without treating API errors as confirmed deletions.
 * @param item - Archived media record.
 * @returns Browser record when the identifier is still available.
 */
async function findNativeDownload(item: ArchiveMediaRecord) {
  const id = item.file?.nativeId

  return id === undefined
    ? undefined
    : (await browser.downloads.search({ id }).catch(() => []))[0]
}

/**
 * Requeues a status group or verifies files against browser download records.
 *
 * @param db - Archive connection for persisting each batch.
 * @param task - Owner of the records and byte totals.
 * @param status - Media state to process.
 * @param mode - Verify existing files or retry failed items or mark cancelled local submissions for review. Verification flags missing or unverifiable files for review.
 */
export async function processArchiveMediaByStatus(
  db: ArchiveDatabase,
  task: ArchiveTask,
  status: ArchiveMediaRecord['status'],
  mode: 'verify' | 'retry' | 'cancel' = 'retry',
) {
  let after: [string, string] | undefined

  while (true) {
    const items = await readArchiveMediaBatch(db, [task.id, status], after)
    const last = items.at(-1)

    if (!last) {
      return
    }

    after = [last.taskId, last.sort]
    const files: Awaited<ReturnType<typeof findNativeDownload>>[] = []

    if (mode === 'verify') {
      for (
        let offset = 0;
        offset < items.length;
        offset += ARCHIVE_FILE_VERIFY_CONCURRENCY
      ) {
        files.push(
          ...(await Promise.all(
            items
              .slice(offset, offset + ARCHIVE_FILE_VERIFY_CONCURRENCY)
              .map(findNativeDownload),
          )),
        )
      }
    }

    const invalidReceipts: ArchiveFileRecord[] = []
    const changed: ArchiveMediaRecord[] = []

    for (const [index, item] of items.entries()) {
      if (mode === 'verify') {
        const bytes = item.file?.bytes ?? 0
        const result = files[index]

        if (
          result
          && result.byExtensionId === browser.runtime.id
          && result.filename
          && item.file
        ) {
          const { savedPath } = resolveSavedFileInfo(
            item.file.path,
            result.filename,
          )

          if (savedPath === item.file.path) {
            if (result.exists) {
              continue
            }

            item.error = 'missing'
          } else {
            item.error = 'unverified'
          }

          invalidReceipts.push(item.file)
          delete item.file
        } else {
          item.error = 'unverified'
        }

        if (item.status === 'saved') {
          task.bytes = Math.max(0, task.bytes - bytes)
        }

        setMediaStatus(task, item, 'review')
      } else {
        setMediaStatus(task, item, mode === 'cancel' ? 'review' : 'waiting')
      }

      changed.push(item)
    }

    // Valid files can have newer receipts from other tasks. Leave those untouched.
    if (changed.length) {
      await commitMediaChanges(db, task, changed, invalidReceipts)
    }

    if (items.length < ARCHIVE_RESET_BATCH_SIZE) {
      return
    }
  }
}
