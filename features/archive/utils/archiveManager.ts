import * as v from 'valibot'
import { browser } from '#imports'
import { readDownloadPreferences } from '~/features/preferences/utils/downloadPreferences'
import { ARCHIVE_MEDIA_ACTIONS } from '~/schemas/archive/mediaActions'
import { ArchiveRequestSchema } from '~/schemas/archive/messages'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { ARCHIVE_TASK_ACTIONS } from '~/schemas/archive/taskActions'
import { isXUrl } from '~/utils/video/identity'
import {
  createArchiveLifecycle,
  isApiArchive,
  isArchiveTaskActive,
  isOfficialSource,
} from './archiveLifecycle'
import { createArchivePagination } from './archivePagination'
import { readTabProfile } from './archiveProfile'
import {
  commitMediaChanges,
  finishDownloads,
  finishScan,
  ingestArchivePosts,
  listTasks,
  openArchiveDatabase,
  parseMediaRecord,
  readArchivePage,
  readTask,
  readWaitingMedia,
  saveTask,
  setMediaStatus,
  setPageMediaSelection,
} from './archiveRepository'
import { createArchiveScheduler } from './archiveScheduler'
import {
  pruneSessionSources,
  readPreviews,
  readSources,
  storeSessionSources,
} from './session'
import { extractProfileHandleFromUrl } from './sources/pageCapture'
import { createTask } from './task'
import type {
  ArchiveRequest,
  ArchiveResponse,
} from '~/schemas/archive/messages'
import type { ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveDatabase } from '../types'

/**
 * Runtime sender fields used to identify the extension surface and owning tab.
 */
type Sender = {
  id?: string
  url?: string
  frameId?: number
  tab?: { id?: number; url?: string }
}

/**
 * Session key linking an archive tab to its originating profile tab.
 *
 * @param id - Browser tab ID of the archive page.
 */
const getPageKey = (id: number) => `archivePage:${id}`

/**
 * Chromium can retain the injection URL after a same-document navigation.
 * @param sender - Browser-provided tab and frame identity.
 * @returns Current profile handle only for a same-origin X route.
 */
function resolveProfileRoute(sender: Sender) {
  const route = sender.tab?.url ?? sender.url

  if (
    sender.tab?.id === undefined
    || !isXUrl(sender.url)
    || !isXUrl(route)
    || new URL(sender.url).origin !== new URL(route).origin
  ) {
    return
  }

  return extractProfileHandleFromUrl(route)
}

/**
 * Checks whether the sending surface may issue this archive command.
 *
 * @param type - Requested command before payload validation.
 * @param sender - Browser-provided origin, tab and frame information.
 * @param options - Expected extension identity and page URLs.
 * @param options.extensionId - Extension ID required for every command.
 * @param options.archiveUrl - URL of the archive page.
 * @param options.popupUrl - URL of the extension popup.
 * @returns Whether the command is permitted from this surface.
 */
export function isArchiveCommandAllowed(
  type: string,
  sender: Sender,
  {
    extensionId,
    archiveUrl,
    popupUrl,
  }: {
    extensionId: string
    archiveUrl: string
    popupUrl: string
  },
) {
  if (sender.id !== extensionId || (sender.frameId && sender.frameId !== 0)) {
    return false
  }

  if (type === ARCHIVE_MESSAGES.open) {
    return sender.url === popupUrl || !!resolveProfileRoute(sender)
  }

  if (type === ARCHIVE_MESSAGES.detach) {
    return sender.tab?.id !== undefined && isXUrl(sender.url)
  }

  if (type === ARCHIVE_MESSAGES.capturePosts) {
    return !!resolveProfileRoute(sender)
  }

  return (
    (sender.url === archiveUrl && sender.tab?.id !== undefined)
    || (type === ARCHIVE_MESSAGES.getTasks && sender.url === popupUrl)
  )
}

/**
 * Serializes archive changes and coordinates source tabs, API scans and downloads.
 *
 * @param queue - Shared download manager used by the scheduler.
 * @param warn - Reports asynchronous failures outside the request response path.
 * @returns The message handler, scheduler trigger and source disconnection handler.
 */
export function createArchiveManager(
  queue: Parameters<typeof createArchiveScheduler>[0],
  warn: (error: unknown) => void,
) {
  let database: Promise<ArchiveDatabase> | undefined
  let pending = Promise.resolve()
  const secrets = new Map<string, string>()
  const fetching = new Map<string, AbortController>()

  const scheduler = createArchiveScheduler(queue, {
    read: readSources,
    scheduleArchiveUpdate,
    release(items) {
      return pruneSessionSources(items).catch(warn)
    },
  })
  let isScheduled = false
  const { stop, attachArchiveSource, applyTaskAction } = createArchiveLifecycle(
    {
      secrets,
      fetching,
      scheduler,
      scheduleArchiveUpdate,
      warn,
    },
  )
  const requestPage = createArchivePagination({
    secrets,
    fetching,
    serial,
    stop,
    store,
    scheduleArchiveUpdate,
    warn,
  })

  const url = () => browser.runtime.getURL('/archive.html')
  const popup = () => browser.runtime.getURL('/popup.html')

  function serial<T>(fn: (db: ArchiveDatabase) => Promise<T>) {
    const result = pending.then(async () =>
      fn(await (database ??= openArchiveDatabase())),
    )

    // Keep later operations runnable while returning the original rejection to this caller.
    pending = result.then(() => undefined).catch(() => undefined)

    return result
  }

  // Coalesce queue updates into one pass after a short delay in milliseconds.
  function scheduleArchiveUpdate(delayMs = 20) {
    if (isScheduled || typeof indexedDB === 'undefined') {
      return
    }

    isScheduled = true
    setTimeout(() => {
      isScheduled = false
      serial(async db => {
        await scheduler.tick(db)

        for (const task of await listTasks(db)) {
          if (
            task.scan === 'scanning'
            && isApiArchive(task)
            && !fetching.has(task.id)
          ) {
            await requestPage(db, task)
          }
        }
      }).catch(warn)
    }, delayMs)
  }

  async function store(
    db: ArchiveDatabase,
    task: ArchiveTask,
    posts: Extract<
      ArchiveRequest,
      { type: typeof ARCHIVE_MESSAGES.capturePosts }
    >['posts'],
  ) {
    try {
      const skipped = await ingestArchivePosts(
        db,
        task,
        posts,
        task.source === 'local' ? async () => {} : storeSessionSources,
      )

      if (task.source !== 'local' && skipped.length) {
        await storeSessionSources(skipped, { disposable: true }).catch(warn)
      }
    } catch (error) {
      const previous = await readTask(db, task.id)

      stop(previous, 'storage')
      await saveTask(db, previous)

      throw error
    }

    scheduleArchiveUpdate()
  }

  async function dispatch(
    db: ArchiveDatabase,
    request: ArchiveRequest,
    sender: Sender,
  ): Promise<ArchiveResponse> {
    const owner = sender.tab?.id ?? -1

    if (request.type === ARCHIVE_MESSAGES.open) {
      const tab =
        sender.url === popup()
          ? (await browser.tabs.query({ active: true, currentWindow: true }))[0]
          : sender.tab
      const page = await browser.tabs.create({ url: 'about:blank' })

      if (page.id === undefined) {
        throw new Error('closed')
      }

      if (
        tab?.id !== undefined
        && extractProfileHandleFromUrl(tab.url ?? sender.url)
      ) {
        await browser.storage.session.set({ [getPageKey(page.id)]: tab.id })
      }

      await browser.tabs.update(page.id, { url: url() })

      return {
        ok: true,
      }
    }

    if (request.type === ARCHIVE_MESSAGES.getTasks) {
      const tasks = (await listTasks(db)).map(task => ({
        ...task,
        checkpoint: { ...task.checkpoint, cursor: undefined, seen: [] },
      }))

      if (sender.url === popup()) {
        return {
          ok: true,
          tasks,
        }
      }

      const id: unknown = (
        await browser.storage.session.get(getPageKey(owner))
      )[getPageKey(owner)]
      const tabId = typeof id === 'number' ? id : undefined

      return {
        ok: true,
        tasks,
        tabId,
        profile: await readTabProfile(tabId),
      }
    }

    if (request.type === ARCHIVE_MESSAGES.forget) {
      for (const task of await listTasks(db)) {
        if (isApiArchive(task) && task.scan === 'scanning') {
          stop(task, 'auth')
          await saveTask(db, task)
        }
      }

      secrets.clear()

      return {
        ok: true,
      }
    }

    if (request.type === ARCHIVE_MESSAGES.create) {
      if (isOfficialSource(request.source)) {
        const profile = await readTabProfile(request.tabId)

        if (
          !profile
          || profile.userId !== request.profile.userId
          || profile.author.toLowerCase()
            !== request.profile.author.toLowerCase()
        ) {
          throw new Error('closed')
        }
      }

      const scope = request.options.scope
      const previous =
        scope.mode === 'incremental'
          ? await readTask(db, scope.previousTaskId)
          : undefined
      const task = createTask(
        request,
        await readDownloadPreferences(),
        previous,
      )

      await attachArchiveSource(db, task, request, owner)

      return {
        ok: true,
        task,
      }
    }

    if (request.type === ARCHIVE_MESSAGES.selectPage) {
      await setPageMediaSelection(db, request)

      return {
        ok: true,
      }
    }

    if (request.type === ARCHIVE_MESSAGES.page) {
      const page = await readArchivePage(db, request)

      return {
        ok: true,
        ...page,
        previews:
          request.previews && page.items.length
            ? await readPreviews(page.items)
            : undefined,
      }
    }

    if (
      request.type === ARCHIVE_MESSAGES.action
      && request.action === ARCHIVE_TASK_ACTIONS.delete
      && !(await db.get('tasks', request.id))
    ) {
      return {
        ok: true,
      }
    }

    const task = await readTask(db, request.id)

    if (request.type === ARCHIVE_MESSAGES.action) {
      await applyTaskAction(db, task, request, owner)

      return {
        ok: true,
        task,
      }
    }

    if (request.type === ARCHIVE_MESSAGES.focus) {
      const { tabId } = task

      if (
        task.source !== 'page'
        || tabId === undefined
        || (await readTabProfile(tabId))?.userId !== task.profile.userId
      ) {
        throw new Error('closed')
      }

      try {
        const tab = await browser.tabs.update(tabId, { active: true })

        if (!tab) {
          throw new Error('closed')
        }

        await browser.windows.update(tab.windowId, { focused: true })
      } catch (error) {
        throw new Error('closed', { cause: error })
      }

      return {
        ok: true,
      }
    }

    if (request.type === ARCHIVE_MESSAGES.select) {
      const item = parseMediaRecord(
        await db.get('media', [task.id, request.sort]),
      )

      if (
        task.scan !== 'completed'
        || task.download === 'downloading'
        || task.download === 'paused'
        || task.counts.queued
      ) {
        throw new Error('invalid')
      }

      if (
        request.action === ARCHIVE_MEDIA_ACTIONS.toggle
        && (item.status === 'waiting' || item.status === 'excluded')
      ) {
        setMediaStatus(
          task,
          item,
          item.status === 'waiting' ? 'excluded' : 'waiting',
        )
      } else if (
        request.action === ARCHIVE_MEDIA_ACTIONS.force
        && ['duplicate', 'skipped', 'review'].includes(item.status)
      ) {
        item.force = true
        delete item.file
        setMediaStatus(task, item, 'waiting')
      } else if (
        request.action === ARCHIVE_MEDIA_ACTIONS.retry
        && ['failed', 'unavailable'].includes(item.status)
      ) {
        setMediaStatus(task, item, 'waiting')
      } else {
        throw new Error('invalid')
      }

      if (request.action !== ARCHIVE_MEDIA_ACTIONS.toggle) {
        if (task.source === 'local') {
          if (
            !request.fingerprint
            || request.fingerprint !== task.checkpoint.fingerprint
          ) {
            throw new Error('invalid')
          }

          task.tabId = owner
        }

        task.retrySort = item.sort
        task.download = 'downloading'
        item.attempts = 0
      } else if (task.download === 'completed') {
        task.download = 'pending'
      }

      await commitMediaChanges(db, task, [item])
      scheduleArchiveUpdate()

      return {
        ok: true,
        task,
      }
    }

    // Source updates must still belong to the tab and run that received the binding.
    if (request.run !== task.run || owner !== task.tabId) {
      throw new Error('closed')
    }

    if (request.type === ARCHIVE_MESSAGES.detach) {
      if (task.source !== 'page' || task.scan !== 'scanning') {
        throw new Error('invalid')
      }

      stop(task, 'closed')
      await saveTask(db, task)

      return {
        ok: true,
      }
    }

    if (request.type === ARCHIVE_MESSAGES.capturePosts) {
      if (
        task.scan !== 'scanning'
        || task.source !== 'page'
        || resolveProfileRoute(sender) !== task.profile.author.toLowerCase()
        || (await readTabProfile(owner))?.userId !== task.profile.userId
        || request.posts.some(post => post.userId !== task.profile.userId)
      ) {
        throw new Error('closed')
      }

      await store(db, task, request.posts)

      return {
        ok: true,
      }
    }

    if (task.source !== 'local') {
      throw new Error('invalid')
    }

    if (request.type === ARCHIVE_MESSAGES.local) {
      if (
        task.scan !== 'scanning'
        || request.position !== task.checkpoint.position
        || request.posts.some(post => post.userId !== task.profile.userId)
      ) {
        throw new Error('invalid')
      }

      await store(db, task, request.posts)

      if (request.end) {
        await finishScan(db, task, 'end')
      }

      return {
        ok: true,
        task,
      }
    }

    if (request.type === ARCHIVE_MESSAGES.claim) {
      if (
        task.download !== 'downloading'
        || task.checkpoint.fingerprint !== request.fingerprint
        || task.counts.queued
      ) {
        throw new Error('invalid')
      }

      const [raw] = await readWaitingMedia(db, task, 1)

      if (!raw) {
        if (task.scan === 'completed') {
          await finishDownloads(db, task)
        }

        return {
          ok: true,
          items: [],
        }
      }

      const item = parseMediaRecord(raw)
      const saved = await db.get('files', item.key)

      if (saved && task.options.skip && !item.force) {
        item.file = saved
        setMediaStatus(task, item, 'skipped')
        await commitMediaChanges(db, task, [item])

        return {
          ok: true,
          items: [item],
        }
      }

      setMediaStatus(task, item, 'queued')
      item.submission = crypto.randomUUID()
      item.attempts++
      await commitMediaChanges(db, task, [item])

      return {
        ok: true,
        items: [item],
      }
    }

    const item = parseMediaRecord(
      await db.getFromIndex('media', 'submission', request.submission),
    )

    if (item.taskId !== task.id || item.status !== 'queued') {
      throw new Error('invalid')
    }

    const path = request.result?.path

    if (
      request.result
      && path
      && path.slice(0, path.lastIndexOf('/') + 1) === item.directory
    ) {
      item.file = {
        schemaVersion: 1,
        key: item.key,
        savedAt: Date.now(),
        ...request.result,
        path,
      }
      task.bytes += request.result.bytes
      setMediaStatus(task, item, 'saved')
    } else {
      setMediaStatus(
        task,
        item,
        request.result ? 'review' : request.missing ? 'unavailable' : 'failed',
      )
    }

    await commitMediaChanges(db, task, [item])

    return {
      ok: true,
    }
  }

  function handleArchiveMessage(message: unknown, sender: Sender) {
    if (
      !v.is(v.object({ type: v.string() }), message)
      || !isArchiveCommandAllowed(message.type, sender, {
        extensionId: browser.runtime.id,
        archiveUrl: url(),
        popupUrl: popup(),
      })
    ) {
      return Promise.resolve({ ok: false, error: 'invalidSender' })
    }

    const parsed = v.safeParse(ArchiveRequestSchema, message)

    if (!parsed.success) {
      return Promise.resolve({ ok: false, error: 'invalid' })
    }

    return serial(db => dispatch(db, parsed.output, sender)).catch(
      (error: unknown) => ({
        ok: false,
        error:
          error instanceof Error
          && ['auth', 'closed', 'running', 'invalid'].includes(error.message)
            ? error.message
            : 'storage',
      }),
    )
  }

  function pauseDisconnectedTasks(tabId?: number, route?: string) {
    if (typeof indexedDB === 'undefined') {
      return
    }

    serial(async db => {
      for (const task of await listTasks(db)) {
        if (
          isApiArchive(task)
          || (tabId !== undefined && task.tabId !== tabId)
        ) {
          continue
        }

        if (task.source === 'page' && task.scan === 'scanning') {
          if (
            route
            && extractProfileHandleFromUrl(route)
              === task.profile.author.toLowerCase()
          ) {
            continue
          }

          if (
            tabId === undefined
            && (await readTabProfile(task.tabId))?.userId
              === task.profile.userId
          ) {
            continue
          }

          stop(task, 'closed')
        } else if (task.source === 'local' && isArchiveTaskActive(task)) {
          if (
            tabId === undefined
            && task.tabId !== undefined
            && (await browser.tabs.get(task.tabId).catch(() => undefined))?.url
              === url()
          ) {
            continue
          }

          if (task.scan === 'scanning') {
            stop(task, 'closed')
          }

          if (task.download === 'downloading') {
            task.download = 'paused'
          }

          // A disconnected local tab may have saved the file before reporting the result.
          for (const raw of await db.getAllFromIndex('media', 'status', [
            task.id,
            'queued',
          ])) {
            const item = parseMediaRecord(raw)

            setMediaStatus(task, item, 'review')
            await commitMediaChanges(db, task, [item])
          }
        } else {
          continue
        }

        await saveTask(db, task)
      }
    }).catch(warn)
  }

  return {
    handleArchiveMessage,
    scheduleArchiveUpdate,
    pauseDisconnectedTasks,
  }
}
