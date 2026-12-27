import { openDB } from 'idb'
import * as v from 'valibot'
import { NoteSchema, NoteTargetSchema } from './model'
import type { DBSchema } from 'idb'
import type { Note, NoteFields, NoteTarget } from './model'

/**
 * Keep private text separate from temporary profile caches and exported directories.
 */
interface NoteDatabase extends DBSchema {
  /**
   * The same target may have a different note for each signed-in account.
   */
  notes: { key: [string, string]; value: Note }
}

/**
 * @returns A local database connection owned by one operation.
 */
function openNotes() {
  return openDB<NoteDatabase>('x-toolkit-notes', 1, {
    upgrade(db) {
      db.createObjectStore('notes', { keyPath: ['viewerId', 'userId'] })
    },
  })
}

/**
 * @param viewerId - Limit editor suggestions to one account.
 * @returns Valid records, newest first so renamed accounts use the latest handle.
 */
export async function readNotes(viewerId?: string) {
  const db = await openNotes()

  try {
    // An array sorts after every string ID in IndexedDB compound keys.
    const range = viewerId
      ? IDBKeyRange.bound([viewerId], [viewerId, []])
      : undefined
    const rows = await db.getAll('notes', range)

    return rows
      .filter(row => v.is(NoteSchema, row))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  } finally {
    db.close()
  }
}

/**
 * Compare and write inside a single transaction so stale tabs cannot overwrite or restore notes.
 * @param target - Public account pair fixed when the editor opened.
 * @param revision - Original version, absent only for a new note.
 * @param fields - Replacement fields, omitted for an explicit deletion.
 * @returns False when the record changed after the editor opened.
 */
export async function updateNote(
  target: NoteTarget,
  revision?: string,
  fields?: NoteFields,
) {
  const account = v.parse(NoteTargetSchema, target)
  const record =
    fields
    && v.parse(NoteSchema, {
      ...account,
      fields,
      revision: crypto.randomUUID(),
      updatedAt: Date.now(),
    })
  const db = await openNotes()

  try {
    const transaction = db.transaction('notes', 'readwrite')
    const key: [string, string] = [account.viewerId, account.userId]
    const current = await transaction.store.get(key)

    if (current?.revision !== revision || (!record && !current)) {
      await transaction.done

      return false
    }

    if (record) {
      await transaction.store.put(record)
    } else {
      await transaction.store.delete(key)
    }

    await transaction.done

    return true
  } finally {
    db.close()
  }
}
