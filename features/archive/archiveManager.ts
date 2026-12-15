import * as v from 'valibot'
import { browser } from '#imports'
import { readDownloadPreferences } from '~/features/preferences/downloadPreferences'
import { ArchiveRequestSchema } from '~/schemas/archive/messages'
import { ArchiveProfileSchema } from '~/schemas/archive/model'
import { isXUrl } from '~/utils/video/identity'
import {
  commitItems,
  finishDownloads,
  finishScan,
  ingest,
  listTasks,
  openArchive,
  parseItem,
  readPage,
  readTask,
  removeTask,
  saveTask,
  selectPage,
  transition,
  waitingItems,
} from './archiveRepository'
import { createScheduler } from './archiveScheduler'
import {
  cleanSources,
  readPreviews,
  readSources,
  releaseSaved,
  remember,
} from './session'
import { advance, fetchPage } from './sources/officialApi'
import { profileRoute } from './sources/pageCapture'
import { createTask } from './task'
import type {
  ArchiveRequest,
  ArchiveResponse,
} from '~/schemas/archive/messages'
import type { Media, Task } from '~/schemas/archive/model'
import type { ArchiveDB } from './archiveRepository'

type Sender = {
  id?: string
  url?: string
  frameId?: number
  tab?: { id?: number; url?: string }
}
const isOfficialSource = (source: Task['source']) =>
  source === 'timeline' || source === 'search'
const isApi = (task: Task) => isOfficialSource(task.source)
const pageKey = (id: number) => `archivePage:${id}`
const active = (task: Task) =>
  task.scan === 'scanning'
  || task.download === 'downloading'
  || task.counts.queued > 0

export function allowed(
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

  const page = sender.tab?.id !== undefined && !!profileRoute(sender.url)

  if (type === 'open-archive') {
    return page || sender.url === popupUrl
  }

  if (type === 'archive-detach') {
    return sender.tab?.id !== undefined && isXUrl(sender.url)
  }

  if (type === 'archive-capture-posts') {
    return page
  }

  return (
    (sender.url === archiveUrl && sender.tab?.id !== undefined)
    || (type === 'archive-get-tasks' && sender.url === popupUrl)
  )
}

async function profileAt(tabId?: number) {
  if (tabId === undefined) {
    return
  }

  const tab = await browser.tabs.get(tabId).catch(() => undefined)
  const route = profileRoute(tab?.url)

  if (!tab || (tab.url && !route)) {
    return
  }

  const raw: unknown = await browser.tabs
    .sendMessage(tabId, { type: 'get-profile' }, { frameId: 0 })
    .catch(() => undefined)
  const parsed = v.safeParse(ArchiveProfileSchema, raw)

  if (
    parsed.success
    && (!route || parsed.output.author.toLowerCase() === route)
  ) {
    return parsed.output
  }
}

async function bind(task: Task, tabId?: number) {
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
      type: 'bind-profile',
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

async function resetItems(
  db: ArchiveDB,
  task: Task,
  status: Media['status'],
  check = false,
) {
  const rows = await db.getAllFromIndex('media', 'status', [task.id, status])

  for (let offset = 0; offset < rows.length; offset += 50) {
    const items = rows.slice(offset, offset + 50).map(parseItem)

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
          && result.filename.split(/[\\/]/).at(-1)
            === item.file?.path.split('/').at(-1)
        ) {
          if (result.exists) {
            continue
          }

          await db.delete('files', item.key)
          item.file = undefined
          item.error = 'missing'
        } else {
          item.error = 'unverified'
        }

        if (item.status === 'saved') {
          task.bytes = Math.max(0, task.bytes - bytes)
        }

        transition(task, item, 'review')
      } else {
        transition(task, item, 'waiting')
      }
    }

    await commitItems(db, task, items)
  }
}

export function createArchiveManager(
  queue: Parameters<typeof createScheduler>[0],
  warn: (error: unknown) => void,
) {
  let database: Promise<ArchiveDB> | undefined
  let pending = Promise.resolve()
  const secrets = new Map<string, string>()
  const fetching = new Map<string, AbortController>()
  const scheduler = createScheduler(queue, {
    read: readSources,
    wake,
    release(items) {
      return releaseSaved(items).catch(warn)
    },
  })
  let scheduled = false
  const url = () => browser.runtime.getURL('/archive.html')
  const popup = () => browser.runtime.getURL('/popup.html')

  function serial<T>(fn: (db: ArchiveDB) => Promise<T>) {
    const result = pending.then(async () =>
      fn(await (database ??= openArchive())),
    )

    pending = result.then(() => undefined).catch(() => undefined)

    return result
  }

  function wake(delay = 20) {
    if (scheduled || typeof indexedDB === 'undefined') {
      return
    }

    scheduled = true
    setTimeout(() => {
      scheduled = false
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

  function stop(task: Task, reason: Task['reason']) {
    fetching.get(task.id)?.abort()
    secrets.delete(task.id)
    task.run = crypto.randomUUID()
    task.reason = reason
    task.scan = 'paused'
  }

  async function store(
    db: ArchiveDB,
    task: Task,
    posts: Extract<ArchiveRequest, { type: 'archive-capture-posts' }>['posts'],
  ) {
    try {
      await ingest(
        db,
        task,
        posts,
        task.source === 'local' ? async () => {} : remember,
      )
    } catch (error) {
      const previous = await readTask(db, task.id)

      stop(previous, 'storage')
      await saveTask(db, previous)

      throw error
    }

    wake()
  }

  async function requestPage(db: ArchiveDB, task: Task) {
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
    cp.used++
    await saveTask(db, task)
    const controller = new AbortController()

    fetching.set(id, controller)
    const timeout = setTimeout(() => controller.abort(), 25000)

    fetchPage(task, access, controller.signal)
      .then(result =>
        serial(async current => {
          const live = await readTask(current, id)

          if (live.run !== run || live.scan !== 'scanning') {
            return
          }

          if ('reason' in result) {
            stop(live, result.reason)
            live.checkpoint.retryAt = result.retryAt
            await saveTask(current, live)

            return
          }

          const reason = await advance(live, result.next)

          if (reason === 'cursor') {
            stop(live, reason)
          }

          await store(current, live, result.posts)

          const scope = live.options.scope
          const reached =
            scope.mode === 'latest' && live.checkpoint.selected >= scope.limit

          if (reason === 'end' || reason === 'limit' || reached) {
            secrets.delete(id)
            await finishScan(current, live, reached ? 'limit' : reason)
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
        fetching.delete(id)
        wake(500)
      })
  }

  async function attach(
    db: ArchiveDB,
    task: Task,
    request: Extract<
      ArchiveRequest,
      { type: 'archive-create' | 'archive-action' }
    >,
    owner: number,
  ) {
    if (task.source === 'local' && task.options.stream) {
      throw new Error('invalid')
    }

    if (
      request.type === 'archive-action'
      && request.action === 'refill'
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
        request.type === 'archive-action'
        && task.checkpoint.used >= task.checkpoint.budget
      ) {
        task.checkpoint.budget += request.budget ?? 1
      }

      delete task.checkpoint.retryAt
      secrets.set(task.id, request.access)
      delete task.tabId
    }

    await saveTask(db, task)
    wake()
  }

  async function action(
    db: ArchiveDB,
    task: Task,
    request: Extract<ArchiveRequest, { type: 'archive-action' }>,
    owner: number,
  ) {
    const { action } = request

    if (action === 'delete' || action === 'deleteAccount') {
      const targets =
        action === 'delete'
          ? [task]
          : (await listTasks(db)).filter(
              t => t.profile.userId === task.profile.userId,
            )

      if (targets.some(active)) {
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
      && ['start', 'retry'].includes(action)
      && (!request.fingerprint
        || request.fingerprint !== task.checkpoint.fingerprint)
    ) {
      throw new Error('invalid')
    }

    if (action === 'cancel') {
      stop(task, 'cancelled')
      task.scan = 'cancelled'
      task.download = 'cancelled'
      await saveTask(db, task)
      await scheduler.control(db, task, 'cancel')

      if (task.source === 'local') {
        for (const raw of await db.getAllFromIndex('media', 'status', [
          task.id,
          'queued',
        ])) {
          const item = parseItem(raw)

          transition(task, item, 'review')
          await commitItems(db, task, [item])
        }
      }

      await cleanSources(task.id)
    } else if (
      action === 'finish'
      && (task.scan === 'scanning' || task.scan === 'paused')
    ) {
      if (task.source !== 'local') {
        stop(task, 'user')
      }

      await finishScan(db, task, 'user')
    } else if (action === 'pause' && task.scan === 'scanning') {
      stop(task, 'user')
    } else if (action === 'resume' || action === 'refill') {
      if (
        task.scan !== 'paused'
        && (action !== 'refill'
          || task.scan !== 'completed'
          || (task.options.scope.mode === 'latest' && active(task)))
      ) {
        throw new Error('invalid')
      }

      await attach(db, task, request, owner)
    } else if (action === 'suspend' && task.download === 'downloading') {
      task.download = 'paused'
      await saveTask(db, task)
      await scheduler.control(db, task, 'pause')
    } else if (action === 'start' || action === 'retry') {
      if (task.scan !== 'completed' && !task.options.stream) {
        throw new Error('invalid')
      }

      if (action === 'retry') {
        delete task.retrySort
        await resetItems(db, task, 'failed')
        await resetItems(db, task, 'unavailable')
      }

      if (task.source === 'local') {
        task.tabId = owner
      }

      if (task.download === 'paused') {
        await scheduler.control(db, task, 'resume')
      }

      task.download = 'downloading'
    } else if (action === 'check' && !active(task)) {
      await resetItems(db, task, 'saved', true)
      await resetItems(db, task, 'skipped', true)
    } else {
      throw new Error('invalid')
    }

    await saveTask(db, task)
    wake()
  }

  async function dispatch(
    db: ArchiveDB,
    request: ArchiveRequest,
    sender: Sender,
  ): Promise<ArchiveResponse> {
    const owner = sender.tab?.id ?? -1

    if (request.type === 'open-archive') {
      const tab =
        sender.url === popup()
          ? (await browser.tabs.query({ active: true, currentWindow: true }))[0]
          : sender.tab
      const page = await browser.tabs.create({ url: 'about:blank' })

      if (page.id === undefined) {
        throw new Error('closed')
      }

      if (tab?.id !== undefined && profileRoute(tab.url ?? sender.url)) {
        await browser.storage.session.set({ [pageKey(page.id)]: tab.id })
      }

      await browser.tabs.update(page.id, { url: url() })

      return {
        ok: true,
      }
    }

    if (request.type === 'archive-get-tasks') {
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

      const id: unknown = (await browser.storage.session.get(pageKey(owner)))[
        pageKey(owner)
      ]
      const tabId = typeof id === 'number' ? id : undefined

      return {
        ok: true,
        tasks,
        tabId,
        profile: await profileAt(tabId),
      }
    }

    if (request.type === 'archive-forget') {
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

    if (request.type === 'archive-create') {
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

    if (request.type === 'archive-select-page') {
      await selectPage(db, request)

      return {
        ok: true,
      }
    }

    if (request.type === 'archive-page') {
      const page = await readPage(db, request)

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
      request.type === 'archive-action'
      && request.action === 'delete'
      && !(await db.get('tasks', request.id))
    ) {
      return {
        ok: true,
      }
    }

    const task = await readTask(db, request.id)

    if (request.type === 'archive-action') {
      await action(db, task, request, owner)

      return {
        ok: true,
        task,
      }
    }

    if (request.type === 'archive-focus') {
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

    if (request.type === 'archive-select') {
      const item = parseItem(await db.get('media', [task.id, request.sort]))

      if (
        task.scan !== 'completed'
        || task.download === 'downloading'
        || task.download === 'paused'
        || task.counts.queued
      ) {
        throw new Error('invalid')
      }

      if (
        request.action === 'toggle'
        && (item.status === 'waiting' || item.status === 'excluded')
      ) {
        transition(
          task,
          item,
          item.status === 'waiting' ? 'excluded' : 'waiting',
        )
      } else if (
        request.action === 'force'
        && ['duplicate', 'skipped', 'review'].includes(item.status)
      ) {
        item.force = true
        delete item.file
        transition(task, item, 'waiting')
      } else if (
        request.action === 'retry'
        && ['failed', 'unavailable'].includes(item.status)
      ) {
        transition(task, item, 'waiting')
      } else {
        throw new Error('invalid')
      }

      if (request.action !== 'toggle') {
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

      await commitItems(db, task, [item])
      wake()

      return {
        ok: true,
        task,
      }
    }

    if (request.run !== task.run || owner !== task.tabId) {
      throw new Error('closed')
    }

    if (request.type === 'archive-detach') {
      if (task.source !== 'page' || task.scan !== 'scanning') {
        throw new Error('invalid')
      }

      stop(task, 'closed')
      await saveTask(db, task)

      return {
        ok: true,
      }
    }

    if (request.type === 'archive-capture-posts') {
      if (
        task.scan !== 'scanning'
        || task.source !== 'page'
        || profileRoute(sender.url) !== task.profile.author.toLowerCase()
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

    if (request.type === 'archive-local') {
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

    if (request.type === 'archive-claim') {
      if (
        task.download !== 'downloading'
        || task.checkpoint.fingerprint !== request.fingerprint
        || task.counts.queued
      ) {
        throw new Error('invalid')
      }

      const [raw] = await waitingItems(db, task, 1)

      if (!raw) {
        if (task.scan === 'completed') {
          await finishDownloads(db, task)
        }

        return {
          ok: true,
          items: [],
        }
      }

      const item = parseItem(raw)
      const saved = await db.get('files', item.key)

      if (saved && task.options.skip && !item.force) {
        item.file = saved
        transition(task, item, 'skipped')
        await commitItems(db, task, [item])

        return {
          ok: true,
          items: [item],
        }
      }

      transition(task, item, 'queued')
      item.submission = crypto.randomUUID()
      item.attempts++
      await commitItems(db, task, [item])

      return {
        ok: true,
        items: [item],
      }
    }

    const item = parseItem(
      await db.getFromIndex('media', 'submission', request.submission),
    )

    if (item.taskId !== task.id || item.status !== 'queued') {
      throw new Error('invalid')
    }

    if (request.result) {
      item.file = {
        schemaVersion: 1,
        key: item.key,
        savedAt: Date.now(),
        ...request.result,
      }
      task.bytes += request.result.bytes
      transition(task, item, 'saved')
    } else {
      transition(task, item, request.missing ? 'unavailable' : 'failed')
    }

    await commitItems(db, task, [item])

    return {
      ok: true,
    }
  }

  function handle(message: unknown, sender: Sender) {
    if (
      !v.is(v.object({ type: v.string() }), message)
      || !allowed(message.type, sender, {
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

  function disconnect(tabId?: number, route?: string) {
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
            && profileRoute(route) === task.profile.author.toLowerCase()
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
        } else if (task.source === 'local' && active(task)) {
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

          for (const raw of await db.getAllFromIndex('media', 'status', [
            task.id,
            'queued',
          ])) {
            const item = parseItem(raw)

            transition(task, item, 'review')
            await commitItems(db, task, [item])
          }
        } else {
          continue
        }

        await saveTask(db, task)
      }
    }).catch(warn)
  }

  return {
    handle,
    wake,
    disconnect,
  }
}
