import { browser } from '#imports'
import { normalizeImageUrl } from '~/utils/video/images'
import { sourceKey } from './archiveScheduler'
import type { Media } from '~/schemas/archive/model'
import type { projectPost } from './archiveFilter'

// Leave room for the shared queue's own GIF and image sources.
const maxTaskBytes = 5 * 1024 * 1024
const maxTotalBytes = 7 * 1024 * 1024
const encoder = new TextEncoder()
const sizes = new Map<string, number>()
const byTask = new Map<string, number>()
let total = 0
let initialized = false

function track(key: string, bytes: number) {
  const id = key.split(':')[1]

  if (!id) {
    return
  }

  const diff = bytes - (sizes.get(key) ?? 0)

  total += diff
  byTask.set(id, (byTask.get(id) ?? 0) + diff)

  if (bytes) {
    sizes.set(key, bytes)
  } else {
    sizes.delete(key)
  }
}

const size = (key: string, value: unknown) =>
  encoder.encode(key + JSON.stringify(value)).length

async function initialize() {
  if (initialized) {
    return
  }

  for (const [key, value] of Object.entries(
    await browser.storage.session.get(null),
  )) {
    if (key.startsWith('archive:')) {
      track(key, size(key, value))
    }
  }

  initialized = true
}

export async function remember(
  rows: Awaited<ReturnType<typeof projectPost>>['outputs'],
) {
  if (!rows.length) {
    return
  }

  await initialize()
  const values: Record<string, unknown> = {}
  const previous = new Map<string, number>()

  for (const { item, request, preview } of rows) {
    if (!request) {
      continue
    }

    const key = sourceKey(item)
    const source =
      preview && request.type !== 'download-image'
        ? { request, preview }
        : request
    const bytes = size(key, source)
    const diff = bytes - (sizes.get(key) ?? 0)

    if (
      total + diff > maxTotalBytes
      || (byTask.get(item.taskId) ?? 0) + diff > maxTaskBytes
    ) {
      item.status = 'unavailable'
      item.error = 'storage'
      continue
    }

    if (!previous.has(key)) {
      previous.set(key, sizes.get(key) ?? 0)
    }

    track(key, bytes)
    values[key] = source
  }

  if (!previous.size) {
    return
  }

  try {
    await browser.storage.session.set(values)
  } catch {
    for (const [key, bytes] of previous) {
      track(key, bytes)
    }

    for (const { item } of rows) {
      if (previous.has(sourceKey(item))) {
        item.status = 'unavailable'
        item.error = 'storage'
      }
    }
  }
}

async function release(keys: string[]) {
  if (!keys.length) {
    return
  }

  await browser.storage.session.remove(keys)

  for (const key of keys) {
    track(key, 0)
  }
}

export async function releaseSaved(rows: Media[]) {
  if (
    total > maxTotalBytes / 2
    || rows.some(item => (byTask.get(item.taskId) ?? 0) > maxTaskBytes / 2)
  ) {
    await release(
      rows
        .filter(item => item.status === 'saved' || item.status === 'skipped')
        .map(sourceKey),
    )
  }
}
export async function cleanSources(id: string) {
  await initialize()
  await release(
    [...sizes.keys()].filter(key => key.startsWith(`archive:${id}:`)),
  )
  byTask.delete(id)
}

export async function readSources(items: string[]) {
  const sources = await browser.storage.session.get(items)

  return Object.fromEntries(
    items.map(key => {
      const source: unknown = sources[key]

      return [
        key,
        source && typeof source === 'object' && 'request' in source
          ? source.request
          : source,
      ]
    }),
  )
}

export async function readPreviews(items: Media[]) {
  const sources = await browser.storage.session.get(items.map(sourceKey))
  const previews: Record<string, string> = {}

  for (const item of items) {
    const source: unknown = sources[sourceKey(item)]

    if (!source || typeof source !== 'object') {
      continue
    }

    const url = normalizeImageUrl(
      'preview' in source
        ? source.preview
        : 'url' in source
          ? source.url
          : undefined,
    )

    if (url) {
      previews[item.sort] = url
    }
  }

  return previews
}
