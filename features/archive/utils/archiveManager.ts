import * as v from 'valibot'
import { browser } from '#imports'
import { DOWNLOAD_ACTIONS } from '~/features/downloads/constants'
import { readDownloadPreferences } from '~/features/preferences/utils/downloadPreferences'
import { ARCHIVE_MEDIA_ACTIONS } from '~/schemas/archive/mediaActions'
import { ArchiveRequestSchema } from '~/schemas/archive/messages'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { ArchiveProfileSchema } from '~/schemas/archive/model'
import { ARCHIVE_TASK_ACTIONS } from '~/schemas/archive/taskActions'
import { resolveSavedFileInfo } from '~/utils/download/savedFile'
import { isXUrl } from '~/utils/video/identity'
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
  removeTask,
  saveTask,
  setMediaStatus,
  setPageMediaSelection,
} from './archiveRepository'
import { createArchiveScheduler } from './archiveScheduler'
import {
  cleanSources,
  pruneSessionSources,
  readPreviews,
  readSources,
  releaseSessionSources,
  storeSessionSources,
} from './session'
import { advanceCheckpoint, fetchApiPage } from './sources/officialApi'
import { extractProfileHandleFromUrl } from './sources/pageCapture'
import { createTask } from './task'
import type {
  ArchiveRequest,
  ArchiveResponse,
} from '~/schemas/archive/messages'
import type {
  ArchiveMediaRecord,
  ArchiveSource,
  ArchiveTask,
} from '~/schemas/archive/model'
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
 * Identifies sources that collect posts through the official API.
 *
 * @param source - Collection method selected for the archive.
 */
const isOfficialSource = (source: ArchiveSource) =>
  source === 'timeline' || source === 'search'
/**
 * Checks whether a task needs API pagination and authorization.
 *
 * @param task - Archive task whose source determines the collection method.
 */
const isApi = (task: ArchiveTask) => isOfficialSource(task.source)
/**
 * Session key linking an archive tab to its originating profile tab.
 *
 * @param id - Browser tab ID of the archive page.
 */
const getPageKey = (id: number) => `archivePage:${id}`
/**
 * Blocks deletion during collection, active downloads or outstanding submissions.
 *
 * @param task - Archive task being checked for outstanding work.
 */
const isTaskActive = (task: ArchiveTask) =>
  task.scan === 'scanning'
  || task.download === 'downloading'
  || task.counts.queued > 0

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
 * Reads the top frame's profile and checks it against the tab URL when available.
 *
 * @param tabId - Browser tab expected to display the profile.
 * @returns The validated profile, or undefined for an unavailable or mismatched tab.
 */
async function profileAt(tabId?: number) {
  if (tabId === undefined) {
    return
  }

  const tab = await browser.tabs.get(tabId).catch(() => undefined)
  const route = extractProfileHandleFromUrl(tab?.url)

  if (!tab || (tab.url && !route)) {
    return
  }

  const raw: unknown = await browser.tabs
    .sendMessage(tabId, { type: ARCHIVE_MESSAGES.getProfile }, { frameId: 0 })
    .catch(() => undefined)
  const parsed = v.safeParse(ArchiveProfileSchema, raw)

  if (
    parsed.success
    && (!route || parsed.output.author.toLowerCase() === route)
  ) {
    return parsed.output
  }
}

/**
 * Binds the current scan run to a profile tab after verifying its account.
 *
 * @param task - Archive task whose account must match the displayed profile.
 * @param tabId - Profile tab to associate with the scan.
 * @throws A closed error if the profile is missing, mismatched or declines the binding.
 */
async function bind(task: ArchiveTask, tabId?: number) {
  const profile = await profileAt(tabId)

  if (
    tabId === undefined
    || !profile
    || task.profile.userId !== profile.userId
  ) {
    throw new Error('closed')
  }

  task.profile = profile
  task.tabId = tabId
  const bound: unknown = await browser.tabs.sendMessage(
    tabId,
    {
      type: ARCHIVE_MESSAGES.bindProfile,
      profile,
      id: task.id,
      run: task.run,
      text: task.options.text,
    },
    { frameId: 0 },
  )

  if (bound !== true) {
    throw new Error('closed')
  }
}

/**
 * Requeues a status group or verifies files against browser download records.
 *
 * @param db - Archive connection for persisting each batch.
 * @param task - Owner of the records and byte totals.
 * @param status - Media state to process.
 * @param check - When true, flag missing or unverifiable files for review.
 */
async function resetItems(
  db: ArchiveDatabase,
  task: ArchiveTask,
  status: ArchiveMediaRecord['status'],
  check = false,
) {
  const rows = await db.getAllFromIndex('media', 'status', [task.id, status])

  for (let offset = 0; offset < rows.length; offset += 50) {
    const items = rows.slice(offset, offset + 50).map(parseMediaRecord)

    for (const item of items) {
      if (check) {
        const id = item.file?.nativeId
        const bytes = item.file?.bytes ?? 0
        const result =
          id === undefined
            ? undefined
            : (await browser.downloads.search({ id }).catch(() => []))[0]

        if (
          result
          && result.byExtensionId === browser.runtime.id
          && result.filename
          && item.file
        ) {
          const { savedPath } = resolveSavedFileInfo(
            item.file.path,
            result.filename,
          )

          if (savedPath === item.file.path) {
            if (result.exists) {
              continue
            }

            item.error = 'missing'
          } else {
            item.error = 'unverified'
          }

          // A later archive may already have replaced this file's receipt.
          const indexed = await db.get('files', item.key)

          if (
            indexed
            && indexed.nativeId === id
            && indexed.path === item.file.path
          ) {
            await db.delete('files', item.key)
          }

          delete item.file
        } else {
          item.error = 'unverified'
        }

        if (item.status === 'saved') {
          task.bytes = Math.max(0, task.bytes - bytes)
        }

        setMediaStatus(task, item, 'review')
      } else {
        setMediaStatus(task, item, 'waiting')
      }
    }

    await commitMediaChanges(db, task, items)
  }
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
  function scheduleArchiveUpdate(delay = 20) {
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
            && isApi(task)
            && !fetching.has(task.id)
          ) {
            await requestPage(db, task)
          }
        }
      }).catch(warn)
    }, delay)
  }

  function stop(task: ArchiveTask, reason: ArchiveTask['reason']) {
    fetching.get(task.id)?.abort()
    secrets.delete(task.id)
    task.run = crypto.randomUUID()
    task.reason = reason
    task.scan = 'paused'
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

  /**
   * Reserve a request and keep the task out of subsequent ticks until the next page is due.
   * @param db - Archive database for the serialized budget update.
   * @param task - Current API scan with a validated checkpoint.
   */
  async function requestPage(db: ArchiveDatabase, task: ArchiveTask) {
    const { id, run, checkpoint: cp } = task
    const access = secrets.get(id)

    if (!access || cp.used >= cp.budget || cp.before <= cp.after) {
      stop(
        task,
        access ? (cp.used >= cp.budget ? 'budget' : 'invalid') : 'auth',
      )
      await saveTask(db, task)

      return
    }

    cp.upper ??= cp.before
    // Persist the request charge before starting I/O so an interrupted fetch still counts.
    cp.used++
    await saveTask(db, task)
    const controller = new AbortController()

    fetching.set(id, controller)
    // Cancel an API page request after 25 seconds.
    const timeout = setTimeout(() => controller.abort(), 25000)

    let hasNextPage = false

    fetchApiPage(task, access, controller.signal)
      .then(result =>
        serial(async current => {
          const live = await readTask(current, id)

          // A pause or rebind can invalidate this response while the request is in flight.
          if (live.run !== run || live.scan !== 'scanning') {
            return
          }

          if ('reason' in result) {
            stop(live, result.reason)
            live.checkpoint.retryAt = result.retryAt
            await saveTask(current, live)

            return
          }

          const reason = await advanceCheckpoint(live, result.next)

          if (reason === 'cursor') {
            stop(live, reason)
          }

          await store(current, live, result.posts)

          const scope = live.options.scope
          const reached =
            (scope.mode === 'latest' && live.checkpoint.selected >= scope.limit)
            || (live.source === 'timeline' && live.checkpoint.position >= 3200)

          if (reason === 'end' || reached) {
            secrets.delete(id)
            const removed = await finishScan(
              current,
              live,
              reached ? 'limit' : reason,
            )

            await releaseSessionSources(removed).catch(warn)
          } else {
            hasNextPage = live.scan === 'scanning'
          }
        }),
      )
      .catch(() =>
        serial(async current => {
          const live = await readTask(current, id)

          if (live.run === run && live.scan === 'scanning') {
            stop(live, 'network')
            await saveTask(current, live)
          }
        }),
      )
      .catch(warn)
      .finally(() => {
        clearTimeout(timeout)
        // Keep this task reserved across unrelated queue ticks. Other tasks
        // can still run during the half-second delay between API pages.
        const release = () => {
          fetching.delete(id)
          scheduleArchiveUpdate()
        }

        if (hasNextPage) {
          setTimeout(release, 500)
        } else {
          release()
        }
      })
  }

  async function attach(
    db: ArchiveDatabase,
    task: ArchiveTask,
    request: Extract<
      ArchiveRequest,
      { type: typeof ARCHIVE_MESSAGES.create | typeof ARCHIVE_MESSAGES.action }
    >,
    owner: number,
  ) {
    if (task.source === 'local' && task.options.stream) {
      throw new Error('invalid')
    }

    if (
      request.type === ARCHIVE_MESSAGES.action
      && request.action === ARCHIVE_TASK_ACTIONS.refill
      && isApi(task)
    ) {
      const cp = task.checkpoint

      cp.before = cp.upper ?? cp.before
      cp.windows = 0
      delete cp.cursor
      cp.seen = []
    }

    if (task.reason === 'cursor') {
      delete task.checkpoint.cursor
      task.checkpoint.seen = []
    }

    task.run = crypto.randomUUID()
    task.scan = 'scanning'
    task.reason = 'running'

    if (task.source === 'page') {
      await bind(task, request.tabId ?? task.tabId)

      for (const other of await listTasks(db)) {
        if (
          other.id !== task.id
          && other.source === 'page'
          && other.scan === 'scanning'
          && other.tabId === task.tabId
        ) {
          stop(other, 'closed')
          await saveTask(db, other)
        }
      }
    } else if (task.source === 'local') {
      if (
        !request.fingerprint
        || request.fingerprint !== task.checkpoint.fingerprint
      ) {
        throw new Error('invalid')
      }

      task.tabId = owner
    } else {
      if (!request.access || Date.now() < (task.checkpoint.retryAt ?? 0)) {
        throw new Error('auth')
      }

      if (
        request.type === ARCHIVE_MESSAGES.action
        && task.checkpoint.used >= task.checkpoint.budget
      ) {
        task.checkpoint.budget += request.budget ?? 1
      }

      delete task.checkpoint.retryAt
      secrets.set(task.id, request.access)
      delete task.tabId
    }

    await saveTask(db, task)
    scheduleArchiveUpdate()
  }

  async function action(
    db: ArchiveDatabase,
    task: ArchiveTask,
    request: Extract<ArchiveRequest, { type: typeof ARCHIVE_MESSAGES.action }>,
    owner: number,
  ) {
    const { action } = request

    if (
      action === ARCHIVE_TASK_ACTIONS.delete
      || action === ARCHIVE_TASK_ACTIONS.deleteAccount
    ) {
      const targets =
        action === ARCHIVE_TASK_ACTIONS.delete
          ? [task]
          : (await listTasks(db)).filter(
              t => t.profile.userId === task.profile.userId,
            )

      if (targets.some(isTaskActive)) {
        throw new Error('running')
      }

      for (const target of targets) {
        await removeTask(db, target)
        await cleanSources(target.id)
      }

      return
    }

    if (task.scan === 'cancelled') {
      return
    }

    if (
      task.source === 'local'
      && (action === ARCHIVE_TASK_ACTIONS.start
        || action === ARCHIVE_TASK_ACTIONS.retry)
      && (!request.fingerprint
        || request.fingerprint !== task.checkpoint.fingerprint)
    ) {
      throw new Error('invalid')
    }

    if (action === ARCHIVE_TASK_ACTIONS.cancel) {
      stop(task, 'cancelled')
      task.scan = 'cancelled'
      task.download = 'cancelled'
      await saveTask(db, task)
      await scheduler.control(db, task, DOWNLOAD_ACTIONS.cancel)

      if (task.source === 'local') {
        for (const raw of await db.getAllFromIndex('media', 'status', [
          task.id,
          'queued',
        ])) {
          const item = parseMediaRecord(raw)

          setMediaStatus(task, item, 'review')
          await commitMediaChanges(db, task, [item])
        }
      }

      await cleanSources(task.id)
    } else if (
      action === ARCHIVE_TASK_ACTIONS.finish
      && (task.scan === 'scanning' || task.scan === 'paused')
    ) {
      if (task.source !== 'local') {
        stop(task, 'user')
      }

      const removed = await finishScan(db, task, 'user')

      await releaseSessionSources(removed).catch(warn)
    } else if (
      action === ARCHIVE_TASK_ACTIONS.pause
      && task.scan === 'scanning'
    ) {
      stop(task, 'user')
    } else if (
      action === ARCHIVE_TASK_ACTIONS.resume
      || action === ARCHIVE_TASK_ACTIONS.refill
    ) {
      if (
        task.scan !== 'paused'
        && (action !== ARCHIVE_TASK_ACTIONS.refill
          || task.scan !== 'completed'
          || (task.options.scope.mode === 'latest' && isTaskActive(task)))
      ) {
        throw new Error('invalid')
      }

      await attach(db, task, request, owner)
    } else if (
      action === ARCHIVE_TASK_ACTIONS.suspend
      && task.download === 'downloading'
    ) {
      task.download = 'paused'
      await saveTask(db, task)
      await scheduler.control(db, task, DOWNLOAD_ACTIONS.pause)
    } else if (
      action === ARCHIVE_TASK_ACTIONS.start
      || action === ARCHIVE_TASK_ACTIONS.retry
    ) {
      if (task.scan !== 'completed' && !task.options.stream) {
        throw new Error('invalid')
      }

      if (action === ARCHIVE_TASK_ACTIONS.retry) {
        delete task.retrySort
        await resetItems(db, task, 'failed')
        await resetItems(db, task, 'unavailable')
      }

      if (task.source === 'local') {
        task.tabId = owner
      }

      if (task.download === 'paused') {
        await scheduler.control(db, task, DOWNLOAD_ACTIONS.resume)
      }

      task.download = 'downloading'
    } else if (action === ARCHIVE_TASK_ACTIONS.check && !isTaskActive(task)) {
      await resetItems(db, task, 'saved', true)
      await resetItems(db, task, 'skipped', true)
    } else {
      throw new Error('invalid')
    }

    await saveTask(db, task)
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
        profile: await profileAt(tabId),
      }
    }

    if (request.type === ARCHIVE_MESSAGES.forget) {
      for (const task of await listTasks(db)) {
        if (isApi(task) && task.scan === 'scanning') {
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
        const profile = await profileAt(request.tabId)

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

      await attach(db, task, request, owner)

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
      await action(db, task, request, owner)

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
        || (await profileAt(tabId))?.userId !== task.profile.userId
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
        || (await profileAt(owner))?.userId !== task.profile.userId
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
        if (isApi(task) || (tabId !== undefined && task.tabId !== tabId)) {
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
            && (await profileAt(task.tabId))?.userId === task.profile.userId
          ) {
            continue
          }

          stop(task, 'closed')
        } else if (task.source === 'local' && isTaskActive(task)) {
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
