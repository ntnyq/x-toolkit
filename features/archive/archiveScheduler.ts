import * as v from 'valibot'
import { MAX_OUTSTANDING_DOWNLOADS } from '~/features/downloads/constants'
import { ArchiveFileRecordSchema, RelativePath } from '~/schemas/archive/model'
import {
  DownloadRequestSchema,
  DownloadRequestsSchema,
} from '~/schemas/download/request'
import { DownloadBatchResultSchema } from '~/schemas/download/response'
import {
  commitItems,
  finishDownloads,
  listTasks,
  parseItem,
  transition,
  waitingItems,
} from './archiveRepository'
import type { createDownloadManager } from '~/entrypoints/background/downloadManager'
import type {
  DownloadRecord,
  DownloadRequest,
} from '~/features/downloads/types'
import type { Media, Task } from '~/schemas/archive/model'
import type { ArchiveDB } from './archiveRepository'

type Queue = Pick<
  ReturnType<typeof createDownloadManager>,
  'archiveSnapshot' | 'acknowledge' | 'enqueueArchive' | 'performAction'
>
export const sourceKey = (item: Media) =>
  `archive:${item.taskId}:${item.key}:${item.postId}:${item.index}`
const outstanding = (record: DownloadRecord) =>
  ['queued', 'paused', 'in_progress'].includes(record.state ?? '')

export function capacity(total: number, active: number) {
  return Math.max(
    0,
    Math.min(50, 100 - active, MAX_OUTSTANDING_DOWNLOADS - total),
  )
}

function complete(task: Task, item: Media, record: DownloadRecord) {
  const basename = record.displayFilename?.split(/[\\/]/).at(-1)
  const path =
    (record.directory ?? item.directory)
    + (basename || record.filename.split('/').at(-1))

  if (record.state === 'complete' && v.is(RelativePath, path)) {
    transition(task, item, 'saved')
    const bytes = Math.max(0, record.bytesReceived ?? 0)

    task.bytes += bytes
    item.file = {
      schemaVersion: 1,
      key: item.key,
      path,
      bytes,
      actual: record.imageSize ?? item.actual,
      savedAt: Date.now(),
      nativeId: record.id >= 0 ? record.id : record.savedId,
    }

    return
  }

  item.error = record.error?.replace(/[^\w-]/g, '').slice(0, 80) || record.state

  if (
    item.attempts < 3
    && record.state === 'interrupted'
    && [
      'NETWORK_FAILED',
      'NETWORK_TIMEOUT',
      'NETWORK_DISCONNECTED',
      'SERVER_DOWN',
    ].includes(record.error ?? '')
  ) {
    transition(task, item, 'waiting')
    item.retryAt = Date.now() + 1000 * 2 ** item.attempts

    return
  }

  const uncertain =
    record.state === 'missing'
    || record.state === 'complete'
    || record.error === 'START_INTERRUPTED'

  transition(
    task,
    item,
    uncertain
      ? 'review'
      : record.error === 'sourceUnavailable'
        ? 'unavailable'
        : 'failed',
  )
}

export function createScheduler(
  queue: Queue,
  {
    read,
    wake,
    release,
  }: {
    read: (keys: string[]) => Promise<Record<string, unknown>>
    wake: (delay?: number) => void
    release?: (items: Media[]) => Promise<void>
  },
) {
  let last = ''

  async function control(
    db: ArchiveDB,
    task: Task,
    action: 'cancel' | 'pause' | 'resume',
  ) {
    const snapshot = await queue.archiveSnapshot()
    const refs = new Set(
      (await db.getAllFromIndex('media', 'status', [task.id, 'queued'])).map(
        item => parseItem(item).submission,
      ),
    )

    for (const record of snapshot.records) {
      const id = record.archiveRefs?.[0]

      if (
        !id
        || !refs.has(id)
        || !outstanding(record)
        || (action !== 'cancel' && record.request.type !== 'download-video')
      ) {
        continue
      }

      await queue
        .performAction(record.queueId ?? record.id, action, { submission: id })
        .catch(() => undefined)
    }
  }

  async function tick(db: ArchiveDB) {
    // A progress update changes updatedAt. Rotate by a stable order to avoid starving older accounts.
    const tasks = (await listTasks(db)).sort(
      (a, b) => a.created - b.created || a.id.localeCompare(b.id),
    )
    const snapshot = await queue.archiveSnapshot()
    const records = new Map(
      snapshot.records.flatMap(record =>
        (record.archiveRefs ?? []).map(id => [id, record] as const),
      ),
    )
    const ack = new Set(records.keys())
    const activeKeys = new Set<string>()
    let active = 0
    let gif = false

    for (const task of tasks) {
      if (task.source === 'local') {
        continue
      }

      const changed: Media[] = []

      if (task.counts.queued) {
        for (const raw of await db.getAllFromIndex('media', 'status', [
          task.id,
          'queued',
        ])) {
          const item = parseItem(raw)
          const record = records.get(item.submission ?? '')

          if (
            record
            && outstanding(record)
            && item.submission
            && task.download !== 'cancelled'
          ) {
            ack.delete(item.submission)
            activeKeys.add(item.key)
            active++

            if (
              record.request.kind === 'animated_gif'
              && record.request.type === 'file-task'
            ) {
              gif = true
            }

            continue
          }

          if (record && !outstanding(record)) {
            complete(task, item, record)
          } else {
            transition(
              task,
              item,
              task.download === 'cancelled' ? 'excluded' : 'review',
            )
          }

          changed.push(item)
        }
      }

      if (changed.length) {
        await commitItems(db, task, changed)
        await release?.(changed)
      }

      if (
        task.download === 'downloading'
        && task.scan === 'completed'
        && !task.counts.queued
        && (!task.counts.waiting
          || (task.retrySort && !(await waitingItems(db, task, 1)).length))
      ) {
        await finishDownloads(db, task)
      }
    }

    if (ack.size) {
      await queue.acknowledge(ack)
    }

    const available = capacity(snapshot.outstanding, active)

    if (!available) {
      return
    }

    const next =
      (tasks.findIndex(task => task.id === last) + 1)
      % Math.max(tasks.length, 1)

    for (const task of [...tasks.slice(next), ...tasks.slice(0, next)]) {
      if (
        task.source === 'local'
        || task.download !== 'downloading'
        || !task.counts.waiting
      ) {
        continue
      }

      const rows = await waitingItems(db, task, available)

      if (!rows.length) {
        continue
      }

      const sources = await read(rows.map(sourceKey))
      const requests: DownloadRequest[] = []
      const items: Media[] = []
      const changed: Media[] = []
      const positions = new Set<string>()
      const keys = new Set<string>()

      for (const item of rows) {
        const parsed = v.safeParse(
          DownloadRequestSchema,
          sources[sourceKey(item)],
        )

        if (activeKeys.has(item.key)) {
          continue
        }

        if (item.retryAt && item.retryAt > Date.now()) {
          setTimeout(wake, item.retryAt - Date.now())
          continue
        }

        const known = await db.get('files', item.key)

        if (known && task.options.skip && !item.force) {
          item.file = v.parse(ArchiveFileRecordSchema, known)
          transition(task, item, 'skipped')
          changed.push(item)
          continue
        }

        if (
          !parsed.success
          || parsed.output.mediaIndex !== item.index
          || parsed.output.postId !== (item.sourcePostId ?? item.postId)
          || (item.format === 'replay'
            ? parsed.output.type !== 'download-hls'
              || parsed.output.mediaId !== `broadcast-${item.broadcastId}`
            : parsed.output.kind !== item.format)
        ) {
          transition(task, item, 'unavailable')
          changed.push(item)
          continue
        }

        const request = parsed.output
        const position = `${request.postId}/${request.mediaIndex}`

        if (
          (gif
            && request.kind === 'animated_gif'
            && task.settings.gifDownloadFormat === 'gif')
          || positions.has(position)
          || keys.has(item.key)
        ) {
          continue
        }

        if (
          items.length
          && (!!items[0]?.force !== !!item.force
            || requests[0]?.kind !== request.kind
            || requests[0]?.type !== request.type)
        ) {
          continue
        }

        positions.add(position)
        keys.add(item.key)
        delete item.retryAt
        transition(task, item, 'queued')
        item.submission = crypto.randomUUID()
        item.attempts++
        items.push(item)
        requests.push(request)
        changed.push(item)
      }

      if (!changed.length) {
        continue
      }

      last = task.id
      await commitItems(db, task, changed)

      if (items.length) {
        const results = await queue
          .enqueueArchive(
            task,
            items,
            v.parse(DownloadRequestsSchema, requests),
          )
          .catch(() => undefined)

        if (!results) {
          // Reconcile durable submissions before making another attempt.
          wake()

          return
        }

        for (const [index, item] of items.entries()) {
          const parsed = v.safeParse(DownloadBatchResultSchema, results[index])
          const result =
            parsed.success
            && parsed.output.postId === requests[index]?.postId
            && parsed.output.mediaIndex === item.index
              ? parsed.output.result
              : undefined

          if (result?.ok) {
            item.queueId = result.downloadId
            continue
          }

          if (result?.error === 'queueFull') {
            transition(task, item, 'waiting')
            continue
          }

          if (result?.error === 'duplicateDownload') {
            transition(task, item, 'duplicate')
            continue
          }

          // An immediate start failure may already have a durable queue receipt.
          if (!result) {
            transition(task, item, 'review')
          }
        }

        await commitItems(db, task, items)
      }

      wake()
      break
    }
  }

  return {
    tick,
    control,
  }
}
