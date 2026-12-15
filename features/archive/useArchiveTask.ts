import { useIntervalFn } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { ArchiveManifestSchema, exportTask } from './archiveExport'
import { send } from './client'
import { runLocal } from './localJob'
import { readLocal } from './sources/localArchive'
import { apiPermission } from './sources/officialApi'
import type { actions } from '~/schemas/archive/messages'
import type {
  ArchiveOptions,
  Media,
  Profile,
  Task,
} from '~/schemas/archive/model'
import type { LocalData } from './sources/localArchive'

export function useArchiveTask() {
  const tasks = shallowRef<Task[]>([])
  const selected = shallowRef('')
  const task = computed(() => tasks.value.find(t => t.id === selected.value))
  const profile = shallowRef<Profile>()
  const tabId = shallowRef<number>()
  const source = shallowRef<Task['source']>('page')
  const local = shallowRef<LocalData>()
  const imported = shallowRef<v.InferOutput<typeof ArchiveManifestSchema>>()
  const target = computed(() =>
    source.value === 'local' ? local.value?.profile : profile.value,
  )
  const access = shallowRef('')
  const budget = shallowRef(10)
  const error = shallowRef('')
  const busy = shallowRef(false)
  const runs = new Map<string, AbortController>()
  let sequence = 0
  let loading = false

  function fail(cause: unknown) {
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

    loading = true

    try {
      const result = await send({ type: 'archive-get-tasks' })

      if (token !== sequence) {
        return
      }

      tasks.value = result.tasks ?? []
      profile.value = result.profile
      tabId.value = result.tabId
    } catch (error_) {
      fail(error_)
    } finally {
      if (token === sequence) {
        loading = false
      }
    }
  }

  async function perform(operation: () => Promise<void>) {
    if (busy.value) {
      return
    }

    busy.value = true
    error.value = ''

    try {
      await operation()
    } catch (error_) {
      fail(error_)
    } finally {
      await refresh()
      busy.value = false
    }
  }

  function run(task: Task) {
    selected.value = task.id

    if (task.source !== 'local' || !local.value) {
      return
    }

    const controller = new AbortController()

    runs.get(task.id)?.abort()
    runs.set(task.id, controller)
    runLocal(task, local.value, controller.signal)
      .catch(error_ => {
        if (!controller.signal.aborted) {
          fail(error_)
        }
      })
      .finally(() => {
        if (runs.get(task.id) === controller) {
          runs.delete(task.id)
        }

        refresh()
      })
  }

  async function authorize(source: Task['source']) {
    if (source === 'timeline' || source === 'search') {
      if (
        !access.value
        || !(await browser.permissions.request(apiPermission))
      ) {
        throw new Error('auth')
      }

      return access.value
    }
  }

  function create(options: ArchiveOptions) {
    return perform(async () => {
      if (!target.value) {
        return
      }

      const credential = await authorize(source.value)
      const result = await send({
        type: 'archive-create',
        options,
        source: source.value,
        profile: target.value,
        access: credential,
        budget: budget.value,
        tabId: tabId.value,
        fingerprint:
          source.value === 'local' ? local.value?.fingerprint : undefined,
      })

      access.value = ''

      if (result.task) {
        run(result.task)
      }
    })
  }

  function action(name: (typeof actions)[number]) {
    const current = task.value

    if (!current) {
      return
    }

    const id = current.id

    return perform(async () => {
      const attach = name === 'resume' || name === 'refill'
      const credential = attach ? await authorize(current.source) : undefined

      if (['cancel', 'pause', 'suspend', 'finish'].includes(name)) {
        runs.get(id)?.abort()
      }

      const result = await send({
        type: 'archive-action',
        id,
        action: name,
        access: credential,
        tabId:
          profile.value?.userId === current.profile.userId
            ? tabId.value
            : undefined,
        budget: budget.value,
        fingerprint: local.value?.fingerprint,
      })

      access.value = ''

      if (name === 'delete' || name === 'deleteAccount') {
        selected.value = ''
      } else if (
        result.task
        && (attach || name === 'start' || name === 'retry')
      ) {
        run(result.task)
      }
    })
  }

  function select(item: Media, action: 'toggle' | 'retry' | 'force') {
    return perform(async () => {
      const { task: updated } = await send({
        type: 'archive-select',
        id: item.taskId,
        sort: item.sort,
        action,
        fingerprint: local.value?.fingerprint,
      })

      if (updated && action !== 'toggle') {
        run(updated)
      }
    })
  }

  function selectPage(sorts: string[], checked: boolean) {
    const id = selected.value

    return perform(async () => {
      await send({ type: 'archive-select-page', id, sorts, selected: checked })
    })
  }

  function focus() {
    const id = selected.value

    return perform(async () => {
      await send({ type: 'archive-focus', id })
    })
  }

  function load(event: Event, manifest = false) {
    const input = event.target

    if (!(input instanceof HTMLInputElement) || !input.files?.length) {
      return
    }

    const files = [...input.files]

    input.value = ''

    return perform(async () => {
      if (manifest) {
        const file = files[0]

        if (!file || file.size > 128 * 1024 * 1024) {
          throw new Error('limit')
        }

        imported.value = v.parse(
          ArchiveManifestSchema,
          JSON.parse(await file.text()),
        )
      } else {
        local.value = undefined
        local.value = await readLocal(files)
      }
    })
  }

  function forget() {
    return perform(async () => {
      access.value = ''
      await send({ type: 'archive-forget' })
      await browser.permissions.remove(apiPermission)
    })
  }

  function downloadManifest() {
    return perform(async () => {
      if (task.value) {
        await exportTask(task.value)
      }
    })
  }

  useIntervalFn(
    () => {
      if (!loading && !busy.value && !document.hidden) {
        refresh()
      }
    },
    1500,
    { immediateCallback: true },
  )
  onScopeDispose(() => {
    sequence++

    for (const controller of runs.values()) {
      controller.abort()
    }
  })

  return {
    source,
    task,
    tasks,
    target,
    local,
    imported,
    selected,
    budget,
    access,
    error,
    busy,
    load,
    create,
    select,
    selectPage,
    focus,
    profile,
    action,
    forget,
    downloadManifest,
    fail,
  }
}
