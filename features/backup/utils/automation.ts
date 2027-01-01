import { openDB } from 'idb'
import * as v from 'valibot'
import { browser } from '#imports'
import { SYNC_PROVIDERS } from '../constants'
import { PREFERENCE_KEYS } from './config'
import { ConnectionSchema } from './connection'

/**
 * Manual and unattended writes share a single lock with revocation.
 */
export const SYNC_LOCK = 'xtk-config'

/**
 * Only change signals and non-sensitive status are exposed to storage listeners.
 */
export const AUTOMATION_KEY = 'backup.automation'
/**
 * Wake the worker for IndexedDB membership edits outside remote synchronization.
 */
export const LIST_CHANGE_KEY = 'backup.membership'
/**
 * Display the most recent background result in the settings view.
 */
export const STATUS_KEY = 'backup.status'

/**
 * Only these non-sensitive results can be rendered in settings.
 */
export const AUTOMATION_RESULTS = [
  'backup.conflict',
  'backup.done',
  'backup.failed',
] as const

/**
 * Independent triggers. A missing plan is always disabled.
 */
export const DEFAULT_TRIGGERS = {
  startup: false,
  changes: false,
  periodic: false,
}

/**
 * Only a confirmed destination with a nonempty scope can run unattended.
 */
const PlanSchema = v.strictObject({
  id: v.pipe(v.string(), v.uuid()),
  connection: ConnectionSchema,
  secret: v.pipe(v.string(), v.nonEmpty()),
  selection: v.pipe(
    v.array(
      v.union([
        v.picklist(PREFERENCE_KEYS),
        v.pipe(v.string(), v.regex(/^[1-9]\d{0,19}$/)),
      ]),
    ),
    v.nonEmpty(),
  ),
  triggers: v.strictObject({
    startup: v.boolean(),
    changes: v.boolean(),
    periodic: v.boolean(),
  }),
})

/**
 * Device-specific approval, never serialized with user data.
 */
export type AutomationPlan = v.InferOutput<typeof PlanSchema>

/**
 * Keep credentials outside extension storage accessible to content scripts.
 * @returns Extension-origin database shared by settings and the worker.
 */
async function openAutomation() {
  return openDB('xtk-automation', 1, {
    upgrade(db) {
      db.createObjectStore('plans')
    },
  })
}

/**
 * Load the approved destination, including pre-WebDAV GitHub plans.
 * @returns Current plan or undefined when disabled.
 */
export async function readPlan(): Promise<AutomationPlan | undefined> {
  const db = await openAutomation()

  try {
    const tx = db.transaction('plans')
    const [plan, legacy] = await Promise.all([
      tx.store.get('active'),
      tx.store.get('github'),
    ])

    if (!plan && legacy) {
      const { repository, token, ...rest } = legacy

      return v.parse(PlanSchema, {
        ...rest,
        connection: { kind: SYNC_PROVIDERS.github, repository, token },
      })
    }

    return v.parse(v.optional(PlanSchema), plan)
  } finally {
    db.close()
  }
}

/**
 * Replace or revoke a plan only if this view still owns the reviewed generation.
 * @param expected - Last generation loaded by the settings view.
 * @param plan - Confirmed scope and credentials, omitted for revocation.
 * @returns Newly saved generation, or undefined once disabled.
 */
export async function savePlan(
  expected: string | undefined,
  plan?: Omit<AutomationPlan, 'id'>,
) {
  return navigator.locks.request(SYNC_LOCK, async () => {
    const active = await readPlan()

    if (active?.id !== expected) {
      throw new Error('stale')
    }

    const next =
      plan && Object.values(plan.triggers).some(Boolean)
        ? v.parse(PlanSchema, { ...plan, id: crypto.randomUUID() })
        : undefined
    const db = await openAutomation()

    try {
      // Retire legacy credentials atomically on the first change or revocation.
      const tx = db.transaction('plans', 'readwrite')

      await tx.store.delete('github')

      if (next) {
        await tx.store.put(next, 'active')
      } else {
        await tx.store.delete('active')
      }

      await tx.done
    } finally {
      db.close()
    }

    await browser.storage.local.set({
      [AUTOMATION_KEY]: next?.id ?? null,
      [STATUS_KEY]: null,
    })

    return next
  })
}

/**
 * Stop syncing a cleared account before the local list disappears.
 * @param viewerId - Account removed by the user, never a remote deletion.
 */
export async function detachViewer(viewerId: string) {
  const plan = await readPlan()

  if (!plan?.selection.includes(viewerId)) {
    return
  }

  const selection = plan.selection.filter(key => key !== viewerId)

  await savePlan(plan.id, selection.length ? { ...plan, selection } : undefined)
}

/**
 * Wake change-based sync after a local import or an explicit membership edit.
 * @param viewers - Edited account IDs.
 */
export async function notifyListChanges(viewers: string[]) {
  if (!viewers.length) {
    return
  }

  const plan = await readPlan()

  if (
    plan?.triggers.changes
    && viewers.some(id => plan.selection.includes(id))
  ) {
    await browser.storage.local.set({ [LIST_CHANGE_KEY]: crypto.randomUUID() })
  }
}
