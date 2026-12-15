import * as v from 'valibot'
import { DirectorySchema } from '~/schemas/archive/model'
import { DownloadRequestSchema } from '~/schemas/download/request'
import { normalizeMediaId } from '~/utils/video/identity'
import { selectPreferredVariant } from '~/utils/video/variants'
import type { DownloadRequest } from '~/features/downloads/types'
import type {
  ArchivePost,
  Media,
  StoredPost,
  Task,
} from '~/schemas/archive/model'

export async function digest(value: string) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  )

  return Array.from(new Uint8Array(hash), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

export function directory(
  task: Pick<Task, 'profile' | 'options'>,
  post: Pick<ArchivePost, 'id' | 'createdAt'>,
  format: Media['format'],
) {
  const name = task.profile.author.replace(
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i,
    '_$&',
  )
  const part = {
    month: post.createdAt?.slice(0, 7).replace('-', '/') ?? 'undated',
    post: post.id,
    format,
    author: '',
  }[task.options.layout]

  return v.parse(DirectorySchema, `X-Toolkit/${name}/${part ? `${part}/` : ''}`)
}

export function localDay(ms: number, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms)
}

// Find the first instant of the selected civil date, including daylight saving transitions.
export function midnight(day: string, zone: string) {
  let low = Date.parse(day) - 86400000
  let high = low + 172800000

  while (low < high) {
    const mid = Math.floor((low + high) / 2)

    if (localDay(mid, zone) < day) {
      low = mid + 1
    } else {
      high = mid
    }
  }

  return low
}

export function dateBounds(scope: Task['options']['scope']) {
  if (scope.mode !== 'dateRange') {
    return {
      after: 0,
      before: Number.MAX_SAFE_INTEGER,
    }
  }

  const next = new Date(Date.parse(scope.end) + 86400000)
    .toISOString()
    .slice(0, 10)

  return {
    after: midnight(scope.start, scope.zone),
    before: midnight(next, scope.zone),
  }
}

export function sortKey(post: ArchivePost) {
  const date = post.createdAt ? Date.parse(post.createdAt) : 0

  return `${String(8640000000000000 - date).padStart(17, '0')}:${post.id
    .padStart(25, '0')
    .replace(/\d/g, n => String(9 - Number(n)))}`
}

export async function projectPost(
  task: Task,
  input: ArchivePost,
  bounds: ReturnType<typeof dateBounds>,
) {
  const { media, ...fields } = input
  const { options } = task
  const date = fields.createdAt ? Date.parse(fields.createdAt) : undefined
  const eligible =
    options.kinds.includes(fields.kind)
    && (options.scope.mode !== 'dateRange'
      || (date !== undefined && date >= bounds.after && date < bounds.before))
  const post: StoredPost = {
    ...fields,
    schemaVersion: 1,
    taskId: task.id,
    sort: sortKey(input),
    eligible,
  }

  if (!options.text || !eligible) {
    delete post.text
    post.completeness = 'none'
  }

  const outputs: {
    item: Media
    request?: DownloadRequest
    preview?: string
  }[] = []

  async function add({
    index,
    format,
    id,
    request,
    actual,
  }: {
    index: number
    format: Media['format']
    id: string
    request?: unknown
    actual?: string
  }) {
    if (!eligible || !options.formats.includes(format)) {
      return
    }

    const parsed = v.safeParse(DownloadRequestSchema, request)
    const spec =
      format === 'photo' || format === 'poster'
        ? 'orig'
        : task.source === 'local'
          ? 'local'
          : format === 'animated_gif'
            ? task.settings.gifDownloadFormat
            : task.settings.quality
    const key = `${task.profile.userId}:${await digest([format, id, spec].join(':'))}`
    const item: Media = {
      schemaVersion: 1,
      taskId: task.id,
      postId: post.id,
      sourcePostId: post.originalId,
      index,
      format,
      sort: `${post.sort}:${String(index).padStart(2, '0')}:${format}`,
      directory: directory(task, post, format),
      key,
      status:
        parsed.success || task.source === 'local' ? 'waiting' : 'unavailable',
      attempts: 0,
      actual,
      broadcastId: format === 'replay' ? post.broadcastId : undefined,
    }

    outputs.push({
      item,
      request: parsed.success ? parsed.output : undefined,
      preview: format === 'replay' ? undefined : media[index - 1]?.imageUrl,
    })
  }

  const base = {
    postId: post.originalId ?? post.id,
    author: post.author,
    createdAt: post.createdAt,
    sourcePostId: post.originalId,
    sourceAuthor: post.originalAuthor,
  }

  for (const [i, entry] of media.entries()) {
    const index = i + 1
    const common = {
      ...base,
      mediaIndex: index,
      sourcePostId: entry.sourcePostId ?? base.sourcePostId,
      sourceAuthor: entry.sourceAuthor ?? base.sourceAuthor,
    }
    const id = normalizeMediaId(entry.id) ?? `${base.postId}/${index}`
    const available = entry.unavailableReason === undefined

    if (entry.kind !== 'photo') {
      const variant = selectPreferredVariant(
        entry.variants,
        task.settings.quality,
      )
      const kind = entry.kind ?? 'video'
      const request = variant
        ? {
            ...common,
            type: 'download-video',
            kind,
            url: variant.url,
            mediaId: normalizeMediaId(entry.id),
          }
        : entry.hasHls && kind === 'video'
          ? {
              ...common,
              type: 'download-hls',
              kind,
              mediaId: entry.id,
              quality: task.settings.quality,
            }
          : undefined

      await add({
        index,
        format: kind,
        id,
        request: available ? request : undefined,
        actual: variant?.height
          ? `${variant.width}x${variant.height}`
          : undefined,
      })
    }

    if (entry.kind === 'photo' || entry.imageUrl) {
      const kind = entry.kind === 'photo' ? 'photo' : 'poster'

      await add({
        index,
        format: kind,
        id: entry.imageUrl ?? id,
        request: available
          ? { ...common, type: 'download-image', kind, url: entry.imageUrl }
          : undefined,
      })
    }
  }

  if (post.broadcastId && task.source === 'page') {
    await add({
      index: 1,
      format: 'replay',
      id: post.broadcastId,
      request: {
        ...base,
        mediaIndex: 1,
        type: 'download-hls',
        kind: 'video',
        mediaId: `broadcast-${post.broadcastId}`,
        quality: task.settings.quality,
      },
    })
  }

  return {
    post,
    outputs,
  }
}
