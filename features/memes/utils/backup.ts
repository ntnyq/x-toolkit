import {
  BlobReader,
  BlobWriter,
  ZipReader,
  ZipWriter,
} from '@zip.js/zip.js/lib/zip-core-native.js'
import * as v from 'valibot'
import {
  MAX_BYTES,
  MAX_GROUP_NAME_LENGTH,
  MAX_MEME_NAME_LENGTH,
  MAX_TERM_LENGTH,
} from '../constants/limits'
import { prepareImage } from './images'
import { buildTerms, readImage, readLibrary } from './library'
import type { LibraryImage } from '../types'

/**
 * Bound peak memory during in-browser preview independently of ZIP compression.
 */
const MAX_TOTAL_BYTES = 256 * 1024 * 1024
/**
 * Leave space for metadata while bounding JSON parsing.
 */
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024
/**
 * Bound processing even for archives of tiny images.
 */
const MAX_ENTRIES = 5000
/**
 * Directory references are exact names, never filesystem paths.
 */
const GroupSchema = v.pipe(
  v.string(),
  v.nonEmpty(),
  v.maxLength(MAX_GROUP_NAME_LENGTH),
  v.check(value => value.trim() === value),
)
/**
 * Bound each search term before pinyin indexing.
 */
const TermsSchema = v.pipe(
  v.array(v.pipe(v.string(), v.nonEmpty(), v.maxLength(MAX_TERM_LENGTH))),
  v.maxLength(1024),
)
/**
 * Version one intentionally omits source posts, generated data and usage history.
 */
const ManifestSchema = v.strictObject({
  version: v.literal(1),
  groups: v.pipe(v.array(GroupSchema), v.maxLength(MAX_ENTRIES)),
  items: v.pipe(
    v.array(
      v.strictObject({
        hash: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
        name: v.pipe(
          v.string(),
          v.nonEmpty(),
          v.maxLength(MAX_MEME_NAME_LENGTH),
          v.check(value => !!value.trim()),
        ),
        groups: v.array(GroupSchema),
        tags: TermsSchema,
        aliases: TermsSchema,
        pinned: v.boolean(),
        created: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
      }),
    ),
    v.maxLength(MAX_ENTRIES),
  ),
})

/**
 * Derive the only allowed image path from its verified digest.
 * @param hash - SHA-256 in lower-case hex.
 */
function imagePath(hash: string) {
  return `images/${hash}`
}

/**
 * Export the full directory or a single selected group, ignoring transient search filters.
 * @param group - Undefined for all, empty string for ungrouped images.
 */
export async function exportBackup(group?: string) {
  const { items, groups } = await readLibrary()

  if (group && !groups.includes(group)) {
    throw new Error('group')
  }

  const selected = items.filter(
    item =>
      group === undefined
      || (group ? item.groups.includes(group) : !item.groups.length),
  )

  if (
    selected.length > MAX_ENTRIES
    || (group === undefined && groups.length > MAX_ENTRIES)
  ) {
    throw new Error('limit')
  }

  const manifest = v.parse(ManifestSchema, {
    version: 1,
    groups: group === undefined ? groups : group ? [group] : [],
    items: selected.map(
      ({
        name,
        hash,
        pinned,
        tags,
        aliases,
        created,
        groups: memberships,
      }) => ({
        name,
        hash,
        pinned,
        tags,
        aliases: aliases ?? [],
        created,
        groups: group === undefined ? memberships : group ? [group] : [],
      }),
    ),
  })
  const metadata = new Blob([JSON.stringify(manifest)])

  if (metadata.size > MAX_MANIFEST_BYTES) {
    throw new Error('limit')
  }

  let total = metadata.size
  const writer = new ZipWriter(new BlobWriter('application/zip'), {
    useWebWorkers: false,
    level: 0,
  })

  await writer.add('manifest.json', new BlobReader(metadata))

  for (const item of manifest.items) {
    const image = await readImage(item.hash, 'originals')

    if (!image) {
      throw new Error('missing')
    }

    total += image.size

    if (total > MAX_TOTAL_BYTES) {
      throw new Error('limit')
    }

    await writer.add(imagePath(item.hash), new BlobReader(image))
  }

  return writer.close()
}

/**
 * Check paths and limits before extraction, then validate actual lengths, CRC,
 * image signatures, pixel limits and SHA-256 before offering a merge.
 * @param file - User-selected ZIP. No entry is extracted to a filesystem path.
 */
export async function previewBackup(file: Blob) {
  // Stored archives also contain a header and central directory per image.
  if (file.size > MAX_TOTAL_BYTES + MAX_MANIFEST_BYTES) {
    throw new Error('limit')
  }

  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  const entries = new Map<string, () => Promise<Blob>>()
  let declared = 0
  let extracted = 0

  try {
    for await (const entry of reader.getEntriesGenerator()) {
      const { filename, uncompressedSize: size } = entry
      const isManifest = filename === 'manifest.json'

      if (
        entry.directory
        || entry.encrypted
        || (!isManifest && !/^images\/[a-f0-9]{64}$/.test(filename))
        || entries.has(filename)
      ) {
        throw new Error('path')
      }

      declared += size

      if (
        entries.size >= MAX_ENTRIES + 1
        || !Number.isSafeInteger(size)
        || size < 0
        || size > (isManifest ? MAX_MANIFEST_BYTES : MAX_BYTES)
        || declared > MAX_TOTAL_BYTES
      ) {
        throw new Error('limit')
      }

      entries.set(filename, async () => {
        const parts: BlobPart[] = []
        let actual = 0

        await entry.getData(
          new WritableStream<Uint8Array>({
            write(chunk) {
              actual += chunk.byteLength
              extracted += chunk.byteLength

              if (actual > size || extracted > MAX_TOTAL_BYTES) {
                throw new Error('limit')
              }

              parts.push(chunk.slice())
            },
          }),
          { checkSignature: true },
        )

        if (actual !== size) {
          throw new Error('length')
        }

        return new Blob(parts)
      })
    }

    const read = entries.get('manifest.json')

    if (!read) {
      throw new Error('manifest')
    }

    const { groups, items } = v.parse(
      ManifestSchema,
      JSON.parse(await (await read()).text()),
      { abortEarly: true },
    )
    const directory = new Set(groups)
    const paths = new Set(items.map(item => imagePath(item.hash)))

    if (
      directory.size !== groups.length
      || paths.size !== items.length
      || [...entries.keys()].some(
        path => path !== 'manifest.json' && !paths.has(path),
      )
    ) {
      throw new Error('manifest')
    }

    const existing = new Map(
      (await readLibrary()).items.map(item => [item.hash, item.name]),
    )
    const images: LibraryImage[] = []
    const damaged: string[] = []
    const conflicts: string[] = []

    for (const item of items) {
      if (
        item.groups.some(name => !directory.has(name))
        || new Set(item.groups).size !== item.groups.length
      ) {
        throw new Error('group')
      }

      const extract = entries.get(imagePath(item.hash))

      try {
        if (!extract) {
          throw new Error('missing')
        }

        const prepared = await prepareImage(await extract())

        if (prepared.status || prepared.hash !== item.hash) {
          throw new Error('invalid')
        }

        const { width, height, original, thumbnail, gifFrames } = prepared

        images.push({
          original,
          thumbnail,
          item: {
            ...item,
            gifFrames,
            width,
            height,
            bytes: original.size + thumbnail.size,
            terms: buildTerms(item.name, [...item.tags, ...item.aliases]),
          },
        })
        const local = existing.get(item.hash)

        if (local !== undefined) {
          conflicts.push(`${item.name} → ${local}`)
        }
      } catch (error) {
        if (
          extracted > MAX_TOTAL_BYTES
          || (error instanceof Error && error.message === 'limit')
        ) {
          throw error
        }

        damaged.push(item.name)
      }
    }

    return {
      images,
      groups,
      damaged,
      conflicts,
    }
  } finally {
    await reader.close()
  }
}
