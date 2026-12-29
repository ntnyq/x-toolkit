import { openDB } from 'idb'
import approved from '../../../assets/meme-packs/approved.json'
import { buildTerms } from './library'
import type { DBSchema } from 'idb'
import type { LibraryImage, Pack } from '../types'

/**
 * Deleting this record cannot delete user-owned images.
 */
interface Cache extends DBSchema {
  /**
   * The active revision, replaced only after every file passes validation.
   */
  packs: { key: string; value: Pack }
}

/**
 * A missing version denotes an uninstalled pack.
 */
export async function readPack() {
  const db = await openCache()

  try {
    return await db.get('packs', 'developer')
  } finally {
    db.close()
  }
}

/**
 * Open a dedicated cache outside the personal library.
 */
function openCache() {
  return openDB<Cache>('x-toolkit-featured', 1, {
    upgrade(db) {
      db.createObjectStore('packs')
    },
  })
}

/**
 * Replace or remove all cached renditions together.
 * @param pack - Fully verified revision or undefined to remove.
 */
export async function writePack(pack?: Pack) {
  const db = await openCache()

  try {
    if (pack) {
      await db.put('packs', pack, 'developer')
    } else {
      await db.delete('packs', 'developer')
    }
  } finally {
    db.close()
  }
}

/**
 * Read only constant relative paths under the build-time origin. Bound actual
 * streamed bytes even when a CDN omits the response size.
 * @param path - Catalog, versioned manifest or approved digest filename.
 */
async function readAsset(path: string) {
  const base =
    import.meta.env['WXT_MEME_PACK_URL']
    || new URL('/meme-packs/', location.href).href
  const url = new URL(base)

  if (
    !['https:', 'chrome-extension:', 'moz-extension:'].includes(url.protocol)
    || url.username
    || url.password
    || url.search
    || url.hash
    || !url.pathname.endsWith('/')
  ) {
    throw new Error('origin')
  }

  const response = await fetch(new URL(path, url), {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(12000),
    cache: 'no-store',
  })

  if (!response.ok || !response.body) {
    throw new Error('response')
  }

  const reader = response.body.getReader()
  const chunks: BlobPart[] = []
  let size = 0

  while (true) {
    const { done, value } = await reader.read()

    if (done) {
      break
    }

    size += value.byteLength

    // Match the maximum size enforced by the sample builder.
    if (size > 256 * 1024) {
      await reader.cancel()

      throw new Error('limit')
    }

    chunks.push(new Uint8Array(value))
  }

  return new Blob(chunks, { type: 'image/png' })
}

/**
 * Only display binary data matching a digest pinned in the extension.
 * @param hash - Original or preview SHA-256.
 */
export async function fetchPackImage(hash: string) {
  const blob = await readAsset(`${hash}.png`)
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
  )

  if (
    Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') !== hash
  ) {
    throw new Error('digest')
  }

  return blob
}

/**
 * Accept only audited release pointers, including server-side rollback.
 */
export async function readCatalog() {
  const catalog = JSON.parse(await (await readAsset('catalog.json')).text())

  if (
    ![1, 2].includes(catalog.latest)
    || !Array.isArray(catalog.versions)
    || !catalog.versions.includes(catalog.latest)
  ) {
    throw new Error('catalog')
  }

  return Number(catalog.latest)
}

/**
 * Verify the exact sample revision before using its local labels and paths.
 * @param version - Explicitly selected sample version.
 */
export async function readManifest(version: number) {
  if (version !== 1 && version !== 2) {
    throw new Error('version')
  }

  const entries = approved.slice(0, version === 1 ? 2 : 3)
  const manifest = JSON.parse(
    await (await readAsset(`v${version}/manifest.json`)).text(),
  )

  if (
    JSON.stringify(manifest) !== JSON.stringify({ version, items: entries })
  ) {
    throw new Error('manifest')
  }

  return entries
}

/**
 * Resolve a localized display name while retaining all translations for search.
 * @param entry - Approved image labels.
 */
export function getPackName(entry: (typeof approved)[number]) {
  const lang = navigator.language.split('-')[0]

  if (lang === 'zh') {
    return navigator.language === 'zh-TW'
      ? ({ ship: '上線', undo: '回滾', fix: '修復' }[entry.id] ?? entry.zh)
      : entry.zh
  }

  return lang === 'ja' || lang === 'ko' ? entry[lang] : entry.en
}

/**
 * Stage every image before switching the active cache. A failed request leaves
 * the previous installation usable offline.
 * @param version - Requested revision.
 * @param group - Localized picker group.
 */
export async function installPack(version: number, group: string) {
  const images: LibraryImage[] = []

  for (const entry of await readManifest(version)) {
    const { hash, zh, en, ja, ko, id } = entry
    const name = getPackName(entry)
    const aliases = [zh, en, ja, ko, id]
    const original = await fetchPackImage(hash)
    const thumbnail = await fetchPackImage(entry.preview)

    images.push({
      original,
      thumbnail,
      item: {
        hash,
        name,
        aliases,
        terms: buildTerms(name, aliases),
        width: 640,
        height: 640,
        created: Date.now(),
        bytes: original.size + thumbnail.size,
        pinned: false,
        tags: [],
        groups: [group],
      },
    })
  }

  const pack = { version, images }

  await writePack(pack)

  return pack
}
