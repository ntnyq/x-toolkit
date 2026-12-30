import { useIntervalFn } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { ARCHIVE_MEDIA_ACTIONS } from '~/schemas/archive/mediaActions'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { ARCHIVE_TASK_ACTIONS } from '~/schemas/archive/taskActions'
import { ARCHIVE_API_PERMISSION } from '../constants'
import { ArchiveManifestSchema, exportTask } from '../utils/archiveExport'
import { sendArchiveRequest } from '../utils/client'
import { runLocalArchiveTask } from '../utils/localJob'
import { readLocalArchive } from '../utils/sources/localArchive'
import type { ArchiveMediaAction } from '~/schemas/archive/mediaActions'
import type {
  ArchiveMediaRecord,
  ArchiveOptions,
  ArchiveProfile,
  ArchiveSource,
  ArchiveTask,
} from '~/schemas/archive/model'
import type { ArchiveTaskAction } from '~/schemas/archive/taskActions'
import type {
  ArchiveExportFailure,
  ArchiveManifest,
  LocalArchiveData,
} from '../types'

/**
 * Commands that stop the current local import before the background request.
 */
const IMPORT_STOP_ACTIONS: ReadonlySet<ArchiveTaskAction> = new Set([
  ARCHIVE_TASK_ACTIONS.cancel,
  ARCHIVE_TASK_ACTIONS.pause,
  ARCHIVE_TASK_ACTIONS.suspend,
  ARCHIVE_TASK_ACTIONS.finish,
])

/**
 * Coordinates archive actions, local imports and polling while the page is visible.
 *
 * @returns Task and source state, operation feedback and controls for the archive page.
 */
export function useArchiveTask() {
  const tasks = shallowRef<ArchiveTask[]>([])
  const selectedTaskId = shallowRef('')
  const selectedTask = computed(() =>
    tasks.value.find(task => task.id === selectedTaskId.value),
  )
  const profile = shallowRef<ArchiveProfile>()
  const tabId = shallowRef<number>()
  const source = shallowRef<ArchiveSource>('page')
  const localArchive = shallowRef<LocalArchiveData>()
  const importedManifest = shallowRef<ArchiveManifest>()
  const target = computed(() =>
    source.value === 'local' ? localArchive.value?.profile : profile.value,
  )
  const access = shallowRef('')
  const budget = shallowRef(10)
  const error = shallowRef('')
  const isBusy = shallowRef(false)
  // Keep only filenames between attempts, never the generated archive contents.
  const exportFailures = shallowReactive(
    new Map<string, ArchiveExportFailure>(),
  )
  const exportFailure = computed(() => {
    const failure = exportFailures.get(selectedTaskId.value)

    return failure?.updated === selectedTask.value?.updated
      ? failure
      : undefined
  })
  const abortControllerByTaskId = new Map<string, AbortController>()
  let sequence = 0
  let isLoading = false

  function setArchiveError(cause: unknown) {
    const reason = v.safeParse(
      v.picklist(['auth', 'invalid', 'closed', 'storage', 'limit', 'running']),
      cause instanceof Error ? cause.message : '',
    )

    error.value = i18n.t(
      `archive.${reason.success ? reason.output : 'invalid'}`,
    )
  }

  async function refresh() {
    const token = ++sequence

    isLoading = true

    try {
      const result = await sendArchiveRequest({
        type: ARCHIVE_MESSAGES.getTasks,
      })

      if (token !== sequence) {
        return
      }

      tasks.value = result.tasks ?? []
      profile.value = result.profile
      tabId.value = result.tabId
    } catch (error_) {
      setArchiveError(error_)
    } finally {
      if (token === sequence) {
        isLoading = false
      }
    }
  }

  async function perform(operation: () => Promise<void>) {
    if (isBusy.value) {
      return
    }

    isBusy.value = true
    error.value = ''

    try {
      await operation()
    } catch (error_) {
      setArchiveError(error_)
    } finally {
      await refresh()
      isBusy.value = false
    }
  }

  /**
   * Select the returned task and restart local processing when files are available.
   * @param task - Updated snapshot returned by the archive manager.
   */
  function selectAndRunLocalTask(task: ArchiveTask) {
    selectedTaskId.value = task.id

    if (task.source !== 'local' || !localArchive.value) {
      return
    }

    const controller = new AbortController()

    abortControllerByTaskId.get(task.id)?.abort()
    abortControllerByTaskId.set(task.id, controller)
    runLocalArchiveTask(task, localArchive.value, controller.signal)
      .catch(error_ => {
        if (!controller.signal.aborted) {
          setArchiveError(error_)
        }
      })
      .finally(() => {
        if (abortControllerByTaskId.get(task.id) === controller) {
          abortControllerByTaskId.delete(task.id)
        }

        refresh()
      })
  }

  async function authorize(source: ArchiveSource) {
    if (source === 'timeline' || source === 'search') {
      if (
        !access.value
        || !(await browser.permissions.request(ARCHIVE_API_PERMISSION))
      ) {
        throw new Error('auth')
      }

      return access.value
    }
  }

  function createArchiveTask(options: ArchiveOptions) {
    return perform(async () => {
      if (!target.value) {
        return
      }

      const credential = await authorize(source.value)
      const result = await sendArchiveRequest({
        type: ARCHIVE_MESSAGES.create,
        options,
        source: source.value,
        profile: target.value,
        access: credential,
        budget: budget.value,
        tabId: tabId.value,
        fingerprint:
          source.value === 'local'
            ? localArchive.value?.fingerprint
            : undefined,
      })

      access.value = ''

      if (result.task) {
        selectAndRunLocalTask(result.task)
      }
    })
  }

  function performTaskAction(name: ArchiveTaskAction) {
    const current = selectedTask.value

    if (!current) {
      return
    }

    const id = current.id

    return perform(async () => {
      const shouldAttach =
        name === ARCHIVE_TASK_ACTIONS.resume
        || name === ARCHIVE_TASK_ACTIONS.refill
      const credential = shouldAttach
        ? await authorize(current.source)
        : undefined

      if (IMPORT_STOP_ACTIONS.has(name)) {
        abortControllerByTaskId.get(id)?.abort()
      }

      const result = await sendArchiveRequest({
        type: ARCHIVE_MESSAGES.action,
        id,
        action: name,
        access: credential,
        tabId:
          profile.value?.userId === current.profile.userId
            ? tabId.value
            : undefined,
        budget: budget.value,
        fingerprint: localArchive.value?.fingerprint,
      })

      access.value = ''

      if (
        name === ARCHIVE_TASK_ACTIONS.delete
        || name === ARCHIVE_TASK_ACTIONS.deleteAccount
      ) {
        selectedTaskId.value = ''
      } else if (
        result.task
        && (shouldAttach
          || name === ARCHIVE_TASK_ACTIONS.start
          || name === ARCHIVE_TASK_ACTIONS.retry)
      ) {
        selectAndRunLocalTask(result.task)
      }
    })
  }

  function performMediaAction(
    item: ArchiveMediaRecord,
    action: ArchiveMediaAction,
  ) {
    return perform(async () => {
      const { task: updated } = await sendArchiveRequest({
        type: ARCHIVE_MESSAGES.select,
        id: item.taskId,
        sort: item.sort,
        action,
        fingerprint: localArchive.value?.fingerprint,
      })

      if (updated && action !== ARCHIVE_MEDIA_ACTIONS.toggle) {
        selectAndRunLocalTask(updated)
      }
    })
  }

  function setPageMediaSelection(sorts: string[], checked: boolean) {
    const id = selectedTaskId.value

    return perform(async () => {
      await sendArchiveRequest({
        type: ARCHIVE_MESSAGES.selectPage,
        id,
        sorts,
        selected: checked,
      })
    })
  }

  function focusSourceTab() {
    const id = selectedTaskId.value

    return perform(async () => {
      await sendArchiveRequest({ type: ARCHIVE_MESSAGES.focus, id })
    })
  }

  function handleArchiveFileChange(event: Event, manifest = false) {
    const input = event.target

    if (!(input instanceof HTMLInputElement) || !input.files?.length) {
      return
    }

    const files = [...input.files]

    input.value = ''

    return perform(async () => {
      if (manifest) {
        const file = files[0]

        // Cap manifests at 128 MiB before reading the entire JSON document into memory.
        if (!file || file.size > 128 * 1024 * 1024) {
          throw new Error('limit')
        }

        importedManifest.value = v.parse(
          ArchiveManifestSchema,
          JSON.parse(await file.text()),
        )
      } else {
        localArchive.value = undefined
        localArchive.value = await readLocalArchive(files)
      }
    })
  }

  function revokeArchiveApiAccess() {
    return perform(async () => {
      access.value = ''
      await sendArchiveRequest({ type: ARCHIVE_MESSAGES.forget })
      await browser.permissions.remove(ARCHIVE_API_PERMISSION)
    })
  }

  function exportArchiveFiles() {
    return perform(async () => {
      const current = selectedTask.value

      if (!current) {
        return
      }

      const failure = await exportTask(current, exportFailure.value?.saved)

      if (failure) {
        exportFailures.set(current.id, failure)
      } else {
        exportFailures.delete(current.id)
      }
    })
  }

  // Poll every 1.5 seconds while visible and idle.
  useIntervalFn(
    () => {
      if (!isLoading && !isBusy.value && !document.hidden) {
        refresh()
      }
    },
    1500,
    { immediateCallback: true },
  )
  onScopeDispose(() => {
    sequence++

    for (const controller of abortControllerByTaskId.values()) {
      controller.abort()
    }
  })

  return {
    source,
    selectedTask,
    tasks,
    target,
    localArchive,
    importedManifest,
    selectedTaskId,
    budget,
    access,
    error,
    isBusy,
    handleArchiveFileChange,
    createArchiveTask,
    performMediaAction,
    setPageMediaSelection,
    focusSourceTab,
    profile,
    performTaskAction,
    revokeArchiveApiAccess,
    exportArchiveFiles,
    exportFailure,
    setArchiveError,
  }
}
