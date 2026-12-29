import { openDB } from 'idb'
import { pinyin } from 'pinyin-pro'
import type { DBSchema, IDBPTransaction } from 'idb'
import type { LibraryImage, Meme } from '../types'

/**
 * The extension origin owns one library per browser profile.
 */
interface Library extends DBSchema {
  /**
   * Metadata keyed by digest.
   */
  items: { key: string; value: Meme }
  /**
   * Unmodified image bytes.
   */
  originals: { key: string; value: Blob }
  /**
   * Small previews for the grid.
   */
  thumbnails: { key: string; value: Blob }
  /**
   * Ordered names, including empty groups.
   */
  directory: { key: string; value: string[] }
}

/**
 * Open the database lazily on first use.
 */
function openLibrary() {
  return openDB<Library>('x-toolkit-memes', 1, {
    upgrade(db) {
      db.createObjectStore('items', { keyPath: 'hash' })
      db.createObjectStore('originals')
      db.createObjectStore('thumbnails')
      db.createObjectStore('directory')
    },
  })
}

/**
 * Normalize whitespace, case and full-width input.
 * @param text - Search field or query.
 */
function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replaceAll(/\s+/g, '')
}

/**
 * Index each title and tag separately to avoid cross-field matches.
 * @param name - Display title.
 * @param tags - Additional search terms.
 */
export function buildTerms(name: string, tags: string[]) {
  return [
    ...new Set(
      [name, ...tags].flatMap(text => {
        const word = normalize(text)
        const syllables = pinyin(word, {
          type: 'array',
          toneType: 'none',
          nonZh: 'spaced',
        })

        return [
          word,
          syllables.join(''),
          syllables.map(part => part[0]).join(''),
        ]
      }),
    ),
  ]
}

/**
 * Exact matches precede partial matches, then pins, recent uses and newest imports.
 * @param items - Metadata already filtered by group.
 * @param query - Free text or pinyin.
 */
export function searchMemes(items: Meme[], query: string) {
  const term = normalize(query)

  return items
    .filter(item => !term || item.terms.some(key => key.includes(term)))
    .sort(
      (a, b) =>
        Number(b.terms.includes(term)) - Number(a.terms.includes(term))
        || Number(b.pinned) - Number(a.pinned)
        || (b.lastUsed ?? 0) - (a.lastUsed ?? 0)
        || b.created - a.created,
    )
}

/**
 * Read metadata and directory from one consistent snapshot.
 */
export async function readLibrary() {
  const db = await openLibrary()

  try {
    const tx = db.transaction(['items', 'directory'])
    const [items, groups] = await Promise.all([
      tx.objectStore('items').getAll(),
      tx.objectStore('directory').get('order'),
    ])

    return {
      items,
      groups: groups ?? [],
    }
  } finally {
    db.close()
  }
}

/**
 * Fetch only the requested rendition.
 * @param hash - Original digest.
 * @param store - Grid or full preview.
 */
export async function readImage(
  hash: string,
  store: 'originals' | 'thumbnails',
) {
  const db = await openLibrary()

  try {
    return await db.get(store, hash)
  } finally {
    db.close()
  }
}

/**
 * Serialize writes across settings tabs and roll back synchronous failures too.
 * @param change - Only IndexedDB operations may be awaited inside the transaction.
 */
async function write<T>(
  change: (
    tx: IDBPTransaction<
      Library,
      ['items', 'directory', 'originals', 'thumbnails'],
      'readwrite'
    >,
  ) => Promise<T>,
) {
  const db = await openLibrary()

  try {
    const tx = db.transaction(
      ['items', 'directory', 'originals', 'thumbnails'],
      'readwrite',
    )

    try {
      const result = await change(tx)

      await tx.done

      return result
    } catch (error) {
      try {
        tx.abort()
      } catch {}

      await tx.done.catch(() => {})

      throw error
    }
  } finally {
    db.close()
  }
}

/**
 * Commit both assets and metadata together, preserving existing edits on duplicates.
 * @param image - Validated image and initial metadata.
 * @param image.item - Indexed metadata.
 * @param image.original - Verified source bytes.
 * @param image.thumbnail - Downscaled preview.
 */
export function insertMeme(image: LibraryImage) {
  return write(async tx => {
    const { item, original, thumbnail } = image
    const store = tx.objectStore('items')

    if (await store.getKey(item.hash)) {
      return false
    }

    await store.add(item)
    await tx.objectStore('originals').add(original, item.hash)
    await tx.objectStore('thumbnails').add(thumbnail, item.hash)

    return true
  })
}

/**
 * Edit only mutable fields. Stale editors cannot recreate deleted images or groups.
 * @param hash - Image key.
 * @param fields - Explicit changes to apply.
 */
export function updateMeme(
  hash: string,
  fields: Partial<
    Pick<Meme, 'name' | 'groups' | 'tags' | 'aliases' | 'pinned'>
  >,
) {
  return write(async tx => {
    const store = tx.objectStore('items')
    const item = await store.get(hash)

    if (!item) {
      throw new Error('Missing image')
    }

    const groups = (await tx.objectStore('directory').get('order')) ?? []
    const next = { ...item, ...fields }

    next.groups = next.groups.filter(group => groups.includes(group))
    next.terms = buildTerms(next.name, [...next.tags, ...(next.aliases ?? [])])
    await store.put(next)
  })
}

/**
 * Remove metadata and both assets in a single transaction.
 * @param hash - Image key.
 */
export function deleteMeme(hash: string) {
  return write(async tx => {
    for (const store of ['items', 'originals', 'thumbnails'] as const) {
      await tx.objectStore(store).delete(hash)
    }
  })
}

/**
 * Reorder or delete a group without deleting any of its images.
 * @param name - Unique directory entry.
 * @param action - Requested directory edit.
 */
export function editGroup(
  name: string,
  action: 'add' | 'remove' | 'up' | 'down',
) {
  return write(async tx => {
    const directory = tx.objectStore('directory')
    const groups = (await directory.get('order')) ?? []
    const index = groups.indexOf(name)

    if (action === 'add') {
      if (index === -1 && name.trim()) {
        groups.push(name)
      }
    } else if (index !== -1) {
      if (action === 'remove') {
        groups.splice(index, 1)
        const store = tx.objectStore('items')

        for (const item of await store.getAll()) {
          if (item.groups.includes(name)) {
            await store.put({
              ...item,
              groups: item.groups.filter(group => group !== name),
            })
          }
        }
      } else {
        const dest = index + (action === 'up' ? -1 : 1)

        if (dest >= 0 && dest < groups.length) {
          groups.splice(index, 1)
          groups.splice(dest, 0, name)
        }
      }
    }

    await directory.put(groups, 'order')
  })
}

/**
 * Record a confirmed preview without overwriting concurrent edits or restoring deleted items.
 * @param hash - Digest attached to the selected composer.
 */
export function markMemeUsed(hash: string) {
  return write(async tx => {
    const store = tx.objectStore('items')
    const item = await store.get(hash)

    if (item) {
      item.lastUsed = Date.now()
      item.uses = (item.uses ?? 0) + 1
      await store.put(item)
    }
  })
}

/**
 * Merge the confirmed preview in a single transaction. Re-read existing records to
 * preserve edits made in another tab after the preview was opened.
 * @param groups - Ordered archive directory, including empty groups.
 * @param images - Only successfully decoded and hash-verified images.
 */
export function mergeLibrary(groups: string[], images: LibraryImage[]) {
  return write(async tx => {
    const directory = tx.objectStore('directory')
    const store = tx.objectStore('items')
    const order = (await directory.get('order')) ?? []

    await directory.put([...new Set([...order, ...groups])], 'order')
    let added = 0

    for (const { item, original, thumbnail } of images) {
      const current = await store.get(item.hash)

      if (current) {
        current.tags = [...new Set([...current.tags, ...item.tags])]
        current.aliases = [
          ...new Set([...(current.aliases ?? []), ...(item.aliases ?? [])]),
        ]
        current.groups = [...new Set([...current.groups, ...item.groups])]
        current.terms = buildTerms(current.name, [
          ...current.tags,
          ...current.aliases,
        ])
        await store.put(current)
      } else {
        await store.add(item)
        await tx.objectStore('originals').add(original, item.hash)
        await tx.objectStore('thumbnails').add(thumbnail, item.hash)
        added++
      }
    }

    return {
      added,
      merged: images.length - added,
    }
  })
}
