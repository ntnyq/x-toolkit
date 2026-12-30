import * as v from 'valibot'
import { NOTE_LIMITS } from '~/features/notes/constants'
import { NonNegativeIntegerSchema, UuidSchema } from '~/schemas/archive/model'
import {
  BookmarkSchema,
  GroupSchema,
  TimeSchema,
} from '~/schemas/bookmarks/model'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { ViewerSchema } from '~/schemas/browsing-history/model'
import { normalize } from './query'
import { hasBetterText } from './repository'
import type {
  Account,
  Bookmark,
  StoredBookmark,
} from '~/schemas/bookmarks/model'

/**
 * Limit each UTF-8 volume to 32 MiB, including metadata.
 */
const MAX_VOLUME_BYTES = 32 * 1024 * 1024

/**
 * Verify that the original link is exactly the one derived from validated identifiers.
 */
const EntrySchema = v.pipe(
  v.strictObject({ ...BookmarkSchema.entries, url: v.string() }),
  v.check(
    row =>
      row.url === getPostUrl(row)
      && row.first <= row.last
      && new Set(row.groups).size === row.groups.length
      && (row.completeness === 'none' || row.text !== undefined),
  ),
)

/**
 * A complete set shares an identical header and grouping table.
 */
const VolumeSchema = v.strictObject({
  format: v.literal('x-toolkit-bookmarks'),
  version: v.literal(1),
  backupId: UuidSchema,
  viewer: ViewerSchema,
  at: TimeSchema,
  scope: v.picklist(Object.values(BOOKMARK_SCOPES)),
  count: NonNegativeIntegerSchema,
  groupCount: NonNegativeIntegerSchema,
  volume: NonNegativeIntegerSchema,
  volumes: NonNegativeIntegerSchema,
  groups: v.array(GroupSchema),
  entries: v.array(EntrySchema),
})

/**
 * Link only to the canonical X status route, never a URL from an imported file.
 */
export function getPostUrl(row: Pick<Bookmark, 'author' | 'id'>) {
  return `https://x.com/${row.author}/status/${row.id}`
}

/**
 * Serialize complete records only, excluding all local provenance and queue state.
 */
export function buildBackup(
  account: Account,
  rows: StoredBookmark[],
  scope: v.InferOutput<typeof VolumeSchema>['scope'],
  limit = MAX_VOLUME_BYTES,
) {
  const used = new Set(rows.flatMap(row => row.groups))
  const groups = account.groups.filter(
    group => scope === BOOKMARK_SCOPES.all || used.has(group.id),
  )
  const header = {
    format: 'x-toolkit-bookmarks',
    version: 1,
    backupId: crypto.randomUUID(),
    viewer: { handle: account.handle, viewerId: account.viewerId },
    at: Date.now(),
    scope,
    count: rows.length,
    groupCount: groups.length,
    groups,
  }
  const encoder = new TextEncoder()
  const size = (text: string) => encoder.encode(text).byteLength
  const overhead = size(
    JSON.stringify({
      ...header,
      volume: rows.length + 1,
      volumes: rows.length + 1,
      entries: [],
    }),
  )

  if (overhead > limit) {
    throw new Error('size')
  }

  let part: string[] = []
  const parts: string[][] = [part]
  let bytes = overhead

  for (const row of rows) {
    const entry = v.parse(v.object(BookmarkSchema.entries), row)
    const json = JSON.stringify({ ...entry, url: getPostUrl(entry) })
    const length = size(json)

    if (overhead + length > limit) {
      throw new Error('size')
    }

    if (bytes + length + 1 > limit && part.length) {
      part = []
      parts.push(part)
      bytes = overhead
    }

    part.push(json)
    bytes += length + 1
  }

  return parts.map(
    (part, i) =>
      new Blob(
        [
          JSON.stringify({
            ...header,
            volume: i + 1,
            volumes: parts.length,
          }).slice(0, -1),
          ',"entries":[',
          part.join(','),
          ']}',
        ],
        { type: 'application/json' },
      ),
  )
}

/**
 * Validate every volume before exposing any rows to the restore preview.
 */
export async function parseBackup(files: Blob[]) {
  const parts: v.InferOutput<typeof VolumeSchema>[] = []
  const ids = new Set<string>()
  let signature: string | undefined

  for (const [index, file] of files.entries()) {
    if (file.size > MAX_VOLUME_BYTES) {
      throw new Error(`#${index + 1}`)
    }

    let raw: unknown

    try {
      raw = JSON.parse(await file.text())
    } catch (error) {
      throw new Error(`#${index + 1}`, { cause: error })
    }

    const result = v.safeParse(VolumeSchema, raw, { abortEarly: true })

    if (!result.success) {
      throw new Error(`#${index + 1} · ${v.getDotPath(result.issues[0]) ?? ''}`)
    }

    const { entries, volume, ...header } = result.output
    const key = JSON.stringify(header)

    signature ??= key
    const groups = new Set(header.groups.map(group => group.id))

    if (
      signature !== key
      || !volume
      || volume > header.volumes
      || header.volumes > 10000
      || parts.some(part => part.volume === volume)
      || header.groupCount !== header.groups.length
      || groups.size !== header.groupCount
      || new Set(header.groups.map(group => normalize(group.name))).size
        !== groups.size
    ) {
      throw new Error(`#${index + 1}`)
    }

    for (const [position, item] of entries.entries()) {
      if (ids.has(item.id) || item.groups.some(id => !groups.has(id))) {
        throw new Error(`#${volume} · ${position + 1}`)
      }

      ids.add(item.id)
    }

    parts.push(result.output)
  }

  const first = parts[0]

  if (!first) {
    throw new Error('empty')
  }

  const numbers = new Set(parts.map(part => part.volume))
  const missing = Array.from({ length: first.volumes }, (_, i) => i + 1).filter(
    i => !numbers.has(i),
  )

  if (missing.length) {
    throw new Error(`#${missing.join(', ')}`)
  }

  if (ids.size !== first.count) {
    throw new Error('count')
  }

  return {
    ...first,
    entries: parts
      .sort((a, b) => a.volume - b.volume)
      .flatMap(part => part.entries.map(({ url, ...entry }) => entry)),
  }
}

/**
 * Stage a non-destructive merge in memory. The caller commits only against the previewed revision.
 */
export function planRestore(
  account: Account,
  local: StoredBookmark[],
  backup: Awaited<ReturnType<typeof parseBackup>>,
  replace = new Set<string>(),
) {
  if (account.viewerId !== backup.viewer.viewerId) {
    throw new Error('mismatch')
  }

  const groups = [...account.groups]
  const byName = new Map(groups.map(group => [normalize(group.name), group]))
  const usedIds = new Set(groups.map(group => group.id))
  const mapping = new Map<string, string>()
  const existing = new Map(local.map(row => [row.id, row]))

  for (const group of backup.groups) {
    const name = normalize(group.name)
    let target = byName.get(name)

    if (!target) {
      // Preserve portable IDs unless another local group already owns the ID.
      target = usedIds.has(group.id)
        ? { ...group, id: crypto.randomUUID() }
        : group
      groups.push(target)
      byName.set(name, target)
      usedIds.add(target.id)
    }

    mapping.set(group.id, target.id)
  }

  const conflicts = []
  let added = 0
  let enriched = 0
  let duplicates = 0
  const rows: StoredBookmark[] = []

  for (const entry of backup.entries) {
    const old = existing.get(entry.id)
    const incoming = {
      ...entry,
      groups: entry.groups.flatMap(id => mapping.get(id) ?? []),
    }

    if (!old) {
      added++
      rows.push(incoming)
      continue
    }

    const union = [...new Set([...old.groups, ...incoming.groups])]
    const overflow = union.length > NOTE_LIMITS.groups
    const text =
      old.completeness === 'full'
      && incoming.completeness === 'full'
      && old.text !== incoming.text
    const next = {
      ...old,
      groups: overflow ? old.groups : union,
      first: Math.min(old.first, entry.first),
      last: Math.max(old.last, entry.last),
    }

    if (hasBetterText(incoming, old) || (text && replace.has(old.id))) {
      next.text = incoming.text
      next.completeness = incoming.completeness
      next.empty = incoming.empty
      next.domains = incoming.domains
    }

    next.name ??= incoming.name
    next.createdAt ??= incoming.createdAt
    next.originalId ??= incoming.originalId
    next.quoteId ??= incoming.quoteId
    next.replyId ??= incoming.replyId

    if (!old.media.length) {
      next.media = incoming.media
    }

    if (text || overflow) {
      conflicts.push({ old, incoming, text, overflow })
    } else if (JSON.stringify(next) === JSON.stringify(old)) {
      duplicates++
      continue
    } else {
      enriched++
    }

    rows.push(next)
  }

  return {
    account: { ...account, groups },
    rows,
    added,
    enriched,
    duplicates,
    conflicts,
  }
}
