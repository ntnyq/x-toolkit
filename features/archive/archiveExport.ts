import * as v from 'valibot'
import {
  ArchiveMediaRecordSchema,
  ArchiveTaskSchema,
  StoredArchivePostSchema,
} from '~/schemas/archive/model'
import { saveBlob } from '~/utils/download/saveBlob'
import { send } from './client'
import { offlineFooter, offlineHeader, offlineRow } from './offline'
import type { Media, Task } from '~/schemas/archive/model'

const publicTask = v.omit(ArchiveTaskSchema, [
  'run',
  'retrySort',
  'tabId',
  'checkpoint',
])
const publicItem = v.omit(ArchiveMediaRecordSchema, [
  'queueId',
  'submission',
  'force',
  'retryAt',
])

export const ArchiveManifestSchema = v.pipe(
  v.object({
    schemaVersion: v.literal(1),
    task: publicTask,
    coverage: v.object({
      earliest: v.optional(v.string()),
      latest: v.optional(v.string()),
      used: v.number(),
      windows: v.number(),
    }),
    posts: v.pipe(v.array(StoredArchivePostSchema), v.maxLength(250000)),
    media: v.pipe(v.array(publicItem), v.maxLength(500000)),
  }),
  v.check(value => {
    const ids = new Set(value.posts.map(post => post.id))

    return (
      ids.size === value.posts.length
      && value.posts.every(
        post =>
          post.taskId === value.task.id
          && post.userId === value.task.profile.userId,
      )
      && value.media.every(
        item =>
          ids.has(item.postId)
          && item.taskId === value.task.id
          && item.key.startsWith(`${value.task.profile.userId}:`)
          && (!item.file || item.file.key === item.key),
      )
    )
  }),
)

export function csv(values: unknown[]) {
  return `${values
    .map(value => {
      const text = String(value ?? '')

      return `"${/^\s*[=+@-]/.test(text) ? "'" : ''}${text.replaceAll(
        '"',
        '""',
      )}"`
    })
    .join(',')}\r\n`
}

export { offlineRow } from './offline'

export async function exportTask(task: Task) {
  const { id, checkpoint } = task
  const prefix = `X-Toolkit/${task.profile.author.replace(/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i, '_$&')}/manifests/${id}/`
  const signal = new AbortController().signal
  const save = (name: string, chunks: BlobPart[]) =>
    saveBlob(new Blob(chunks), {
      filename: prefix + name,
      saveAs: false,
      signal,
    })
  const coverage = {
    earliest: checkpoint.earliest,
    latest: checkpoint.latest,
    used: checkpoint.used,
    windows: checkpoint.windows,
  }
  const manifest = [
    '{"schemaVersion":1,"task":',
    JSON.stringify(v.parse(publicTask, task)),
    ',"coverage":',
    JSON.stringify(coverage),
    ',"media":[',
  ]
  const header = csv([
    'post',
    'index',
    'type',
    'quality',
    'path',
    'bytes',
    'status',
    'error',
    'action',
    'url',
  ])
  const media = [header]
  const failed = [header]
  const posts: string[] = []
  const html = [offlineHeader(task)]
  const grouped = new Map<string, Media[]>()

  for (let offset = 0; ; offset += 50) {
    const page = await send({ type: 'archive-page', id, offset })

    for (const item of page.items ?? []) {
      const row = csv([
        item.postId,
        item.index,
        item.format,
        item.file?.actual,
        item.file?.path,
        item.file?.bytes,
        item.status,
        item.error,
        item.status === 'unavailable'
          ? 'revisit'
          : item.status === 'review'
            ? 'verify'
            : item.status === 'failed'
              ? 'retry'
              : item.status === 'duplicate'
                ? 'confirm'
                : '',
        `https://x.com/i/status/${item.postId}`,
      ])

      media.push(row)

      if (
        ['review', 'unavailable', 'failed', 'duplicate'].includes(item.status)
      ) {
        failed.push(row)
      }

      const projected = v.parse(publicItem, item)

      if (projected.file) {
        delete projected.file.nativeId
      }

      manifest.push((media.length > 2 ? ',' : '') + JSON.stringify(projected))
      const group = grouped.get(item.postId) ?? []

      group.push(item)
      grouped.set(item.postId, group)
    }

    if (offset + 50 >= (page.total ?? 0)) {
      break
    }
  }

  manifest.push('],"posts":[')

  for (let offset = 0; ; offset += 50) {
    const page = await send({ type: 'archive-page', id, offset, posts: true })

    for (const post of page.posts ?? []) {
      if (!post.eligible) {
        continue
      }

      const items = grouped.get(post.id) ?? []
      const json = JSON.stringify({
        ...post,
        url: `https://x.com/i/status/${post.id}`,
        media: items.map(item => item.key),
      })

      manifest.push((posts.length ? ',' : '') + json)
      posts.push(`${json}\n`)
      html.push(offlineRow(post, items))
      grouped.delete(post.id)
    }

    if (offset + 50 >= (page.total ?? 0)) {
      break
    }
  }

  manifest.push(']}')
  html.push(offlineFooter)
  await save('archive.json', manifest)
  await save('posts.jsonl', posts)
  await save('media.csv', media)
  await save('failed.csv', failed)
  await save('index.html', html)
}
