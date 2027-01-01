import { browser } from '#imports'
import {
  AUTOMATION_KEY,
  LIST_CHANGE_KEY,
  readPlan,
  STATUS_KEY,
} from './utils/automation'
import { mergeConfig, PREFERENCE_KEYS, selectConfig } from './utils/config'
import {
  connectProvider,
  getBinding,
  syncPermissions,
} from './utils/connection'
import {
  commitReview,
  hasLocalChanges,
  inspectRemote,
  readLocal,
} from './utils/sync'
import type { AutomationPlan } from './utils/automation'

/**
 * Keep existing alarm names across upgrades. Both providers share one schedule.
 */
const PERIODIC_ALARM = 'backup.github.periodic'
/**
 * Replacing this alarm coalesces edits across open extension views.
 */
const CHANGE_ALARM = 'backup.github.changes'
/**
 * Low-frequency check for edits from other devices.
 */
const POLL_MINUTES = 15
/**
 * Chrome 111 supports one-minute alarms. A later edit replaces this deadline.
 */
const CHANGE_DELAY_MINUTES = 1
/**
 * Bound contention retries across complete read, merge and conditional write cycles.
 */
const MAX_ATTEMPTS = 3

/**
 * Re-read both sides on contention. An automatic run never creates a file,
 * invents a common ancestor or resolves divergent operations on its own.
 * @param plan - Locally authorized credentials and scope.
 * @returns A localized status key, without repository or account identifiers.
 */
export async function syncAutomatically(plan: AutomationPlan) {
  const { connection, secret, selection } = plan
  const binding = await getBinding(connection)

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (
      (await readPlan())?.id !== plan.id
      || !(await browser.permissions.contains(syncPermissions(connection)))
    ) {
      throw new Error('permission')
    }

    const provider = await connectProvider(connection)
    const remote = await inspectRemote(provider, binding, secret)

    if (!remote.saved || !remote.file) {
      throw new Error('missing')
    }

    const local = await readLocal()
    const before = selectConfig(local, selection)
    const incoming = selectConfig(remote.config, selection)
    const base = selectConfig(remote.base, selection)

    // Clearing an account or dropping a partition cannot authorize mass removal.
    if (
      Object.keys(base.accounts).some(
        id => !before.accounts[id] || !incoming.accounts[id],
      )
    ) {
      return 'backup.conflict'
    }

    if (
      JSON.stringify(before) === JSON.stringify(base)
      && JSON.stringify(incoming) === JSON.stringify(base)
    ) {
      return 'backup.done'
    }

    const result = mergeConfig(before, incoming, base, {})

    if (result.conflicts.length) {
      return 'backup.conflict'
    }

    try {
      await commitReview(
        { local, incoming: remote.config, remote },
        selection,
        result.next,
        plan.id,
      )

      return 'backup.done'
    } catch (error) {
      // A stale revision requires a fresh merge, never a blind PUT retry.
      if (!(error instanceof Error) || error.message !== 'stale') {
        throw error
      }
    }
  }

  return 'backup.conflict'
}

/**
 * Register listeners synchronously so a sleeping worker receives the waking event.
 */
export function registerBackupService() {
  let queue = Promise.resolve()

  function enqueue(task: () => Promise<void>) {
    queue = queue.then(task).catch(() => undefined)

    return queue
  }

  async function reconcile() {
    const plan = await readPlan()

    if (!plan?.triggers.changes) {
      await browser.alarms.clear(CHANGE_ALARM)
    } else if (
      !(await browser.alarms.get(CHANGE_ALARM))
      && (await hasLocalChanges(
        await getBinding(plan.connection),
        plan.secret,
        plan.selection,
      ))
    ) {
      // Recover a pending local edit if a restart discarded its one-shot alarm.
      await browser.alarms.create(CHANGE_ALARM, {
        delayInMinutes: CHANGE_DELAY_MINUTES,
      })
    }

    if (!plan?.triggers.periodic) {
      await browser.alarms.clear(PERIODIC_ALARM)
    } else if (!(await browser.alarms.get(PERIODIC_ALARM))) {
      await browser.alarms.create(PERIODIC_ALARM, {
        periodInMinutes: POLL_MINUTES,
      })
    }
  }

  async function run(trigger: keyof AutomationPlan['triggers']) {
    const plan = await readPlan()

    if (!plan?.triggers[trigger]) {
      return
    }

    const previous = (await browser.storage.local.get(STATUS_KEY))[STATUS_KEY]

    if (previous === 'backup.conflict') {
      return
    }

    let status = 'backup.failed'

    try {
      if (
        trigger === 'changes'
        && !(await hasLocalChanges(
          await getBinding(plan.connection),
          plan.secret,
          plan.selection,
        ))
      ) {
        return
      }

      status = await syncAutomatically(plan)
    } catch {
      // Never include raw provider responses or credentials in logs or status.
    }

    if ((await readPlan())?.id === plan.id) {
      await browser.storage.local.set({ [STATUS_KEY]: status })
    }
  }

  // Updates can discard extension alarms without a browser startup event.
  browser.runtime.onInstalled?.addListener(() => enqueue(reconcile))
  browser.runtime.onStartup?.addListener(() =>
    enqueue(async () => {
      await reconcile()
      const plan = await readPlan()

      if (plan?.triggers.startup) {
        await run('startup')
      }
    }),
  )
  browser.alarms.onAlarm.addListener(({ name }) => {
    if (name === CHANGE_ALARM) {
      return enqueue(() => run('changes'))
    }

    if (name === PERIODIC_ALARM) {
      return enqueue(() => run('periodic'))
    }
  })
  browser.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local') {
      return
    }

    if (AUTOMATION_KEY in changes) {
      return enqueue(reconcile)
    }

    const keys = Object.keys(changes).filter(
      key => changes[key]?.newValue !== changes[key]?.oldValue,
    )

    if (
      !keys.includes(LIST_CHANGE_KEY)
      && !PREFERENCE_KEYS.some(key => keys.includes(key))
    ) {
      return
    }

    return enqueue(async () => {
      const plan = await readPlan()

      if (
        plan?.triggers.changes
        && (keys.includes(LIST_CHANGE_KEY)
          || keys.some(key => plan.selection.includes(key)))
      ) {
        await browser.alarms.create(CHANGE_ALARM, {
          delayInMinutes: CHANGE_DELAY_MINUTES,
        })
      }
    })
  })
}
