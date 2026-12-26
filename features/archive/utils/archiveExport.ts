import * as v from 'valibot'
import {
  ArchiveMediaRecordSchema,
  ArchiveTaskSchema,
  StoredArchivePostSchema,
} from '~/schemas/archive/model'
import { BlobSaveCancelledError } from '~/utils/download/blobSaveErrors'
import { saveBlob } from '~/utils/download/saveBlob'
import { sendArchiveRequest } from './client'
import {
  buildOfflineHeaderHtml,
  buildOfflinePostHtml,
  offlineFooter,
} from './offline'
import type { ArchiveMediaRecord, ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveExportFailure } from '../types'

/**
 * Exported task fields with live scan and retry state removed.
 */
const publicTask = v.omit(ArchiveTaskSchema, [
  'run',
  'retrySort',
  'tabId',
  'checkpoint',
])
/**
 * Manifest media fields independent of the current download queue.
 */
const publicItem = v.omit(ArchiveMediaRecordSchema, [
  'queueId',
  'submission',
  'force',
  'retryAt',
])

/**
 * Versioned manifest with bounded collections and task, post and file identity checks.
 */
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

/**
 * Quotes one CSV record and prefixes formula-like values for spreadsheet readers.
 *
 * @param values - Columns in output order, with nullish values written as empty cells.
 * @returns A comma-separated row terminated by CRLF.
 */
export function formatCsvRow(values: unknown[]) {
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

export { buildOfflinePostHtml } from './offline'

/**
 * Writes the manifest, post stream, media and issue reports, and offline index.
 *
 * @param task - Supplies the destination account, task ID and scan coverage.
 * @param previous - Confirmed filenames from earlier attempts at this revision.
 * @returns The interrupted file and completed saves, or undefined on success.
 */
export async function exportTask(
  task: ArchiveTask,
  previous: Record<string, string> = {},
): Promise<ArchiveExportFailure | undefined> {
  const { id, checkpoint } = task
  const prefix = `X-Toolkit/${task.profile.author.replace(/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i, '_$&')}/manifests/${id}/`
  const signal = new AbortController().signal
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
  const header = formatCsvRow([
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
  const html = [buildOfflineHeaderHtml(task)]
  const grouped = new Map<string, ArchiveMediaRecord[]>()

  // Both export loops advance by the 50 records returned per repository page.
  for (let offset = 0; ; offset += 50) {
    const page = await sendArchiveRequest({ type: 'archive-page', id, offset })

    for (const item of page.items ?? []) {
      const row = formatCsvRow([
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

      // The first CSV row is the header, so the second row starts the JSON array.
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
    const page = await sendArchiveRequest({
      type: 'archive-page',
      id,
      offset,
      posts: true,
    })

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
      html.push(buildOfflinePostHtml(post, items))
      grouped.delete(post.id)
    }

    if (offset + 50 >= (page.total ?? 0)) {
      break
    }
  }

  manifest.push(']}')
  html.push(offlineFooter)
  const files = {
    'archive.json': manifest,
    'posts.jsonl': posts,
    'media.csv': media,
    'failed.csv': failed,
    'index.html': html,
  }
  const saved = { ...previous }
  const remaining = Object.entries(files).filter(([name]) => !saved[name])

  for (const [index, [name, chunks]] of remaining.entries()) {
    try {
      const result = await saveBlob(new Blob(chunks), {
        filename: prefix + name,
        saveAs: false,
        signal,
      })

      saved[name] = result.filename ?? name
    } catch (error) {
      return {
        updated: task.updated,
        saved,
        failed: name,
        cancelled: error instanceof BlobSaveCancelledError,
        remaining: remaining.length - index,
      }
    }
  }
}
