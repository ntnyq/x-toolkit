import * as v from 'valibot'
import { browser } from '#imports'
import { AI_SETTINGS_LOCK } from '~/features/ai/constants/editor'
import { AI_MESSAGES } from '~/features/ai/constants/messages'
import { createPreferences } from '~/features/ai/utils/model'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import {
  normalizePostBarPreferences,
  POST_ACTIONS,
} from '~/schemas/preference/postBar'
import type { Preferences, Settings } from '~/features/ai/types'

/**
 * Only one validated setting or a relative move can be submitted at once.
 */
export const PostBarUpdateSchema = v.union([
  v.strictObject({
    type: v.literal(PREFERENCE_MESSAGES.updatePostBar),
    move: v.picklist(POST_ACTIONS),
    offset: v.picklist([-1, 1]),
    standalone: v.boolean(),
  }),
  v.strictObject({
    type: v.literal(PREFERENCE_MESSAGES.updatePostBar),
    changes: v.pipe(
      v.record(v.string(), v.union([v.string(), v.boolean()])),
      v.check(changes => {
        const entries = Object.entries(changes)
        const entry = entries[0]

        if (entries.length !== 1 || !entry || entry[0] === 'order') {
          return false
        }

        const normalized = normalizePostBarPreferences(changes)

        return (
          Object.hasOwn(normalized, entry[0])
          && normalized[entry[0] as keyof typeof normalized] === entry[1]
        )
      }),
    ),
  }),
])

/**
 * Apply edits against the latest persisted layout on the background origin.
 * @param edit - Validated field update or move relative to the visible rows.
 */
export function updatePostBar(edit: v.InferOutput<typeof PostBarUpdateSchema>) {
  return navigator.locks.request('x-toolkit:post-bar', async () => {
    const area = browser.storage.local
    const bar = normalizePostBarPreferences(
      (await area.get('postBar'))['postBar'],
    )

    if ('move' in edit) {
      const actions = bar.order.filter(
        action => !edit.standalone || action !== 'download',
      )
      const index = actions.indexOf(edit.move)
      const other = actions[index + edit.offset]

      if (index === -1 || !other) {
        return
      }

      const start = bar.order.indexOf(edit.move)
      const end = bar.order.indexOf(other)

      bar.order[start] = other
      bar.order[end] = edit.move
    } else {
      Object.assign(bar, edit.changes)
    }

    await area.set({ postBar: bar })
  })
}

/**
 * Validate editor preferences against the supported fields. The background
 * reads provider and account configuration only from extension storage.
 */
const PreferencesSchema = v.strictObject({
  ...Object.fromEntries(
    Object.entries(createPreferences()).map(([key, value]) => [
      key,
      typeof value === 'boolean'
        ? v.boolean()
        : typeof value === 'number'
          ? v.number()
          : v.string(),
    ]),
  ),
  annotations: v.array(v.string()),
  vocabulary: v.array(
    v.strictObject({
      term: v.string(),
      translation: v.string(),
      rule: v.string(),
    }),
  ),
  regions: v.record(v.string(), v.string()),
  bindings: v.record(v.string(), v.string()),
})

/**
 * Only the current account's writing preferences can be replaced.
 */
export const DefaultsSchema = v.strictObject({
  type: v.literal(AI_MESSAGES.saveDefaults),
  account: v.pipe(v.string(), v.regex(/^\w{0,15}$/)),
  preferences: PreferencesSchema,
  revision: v.string(),
})

/**
 * Serialize composer changes with options saves, rejecting stale versions.
 * @param edit - Validated preferences and the revision captured by the editor.
 * @returns Whether the edit was committed.
 */
export function saveDefaults(edit: v.InferOutput<typeof DefaultsSchema>) {
  return navigator.locks.request(AI_SETTINGS_LOCK, async () => {
    const area = browser.storage.local
    const { aiSettings, aiRevision } = await area.get([
      'aiSettings',
      'aiRevision',
    ])
    const settings = aiSettings as Settings | undefined

    if (!settings?.enabled || (aiRevision ?? '') !== edit.revision) {
      return false
    }

    const account = settings.accounts.find(
      item => item.account === edit.account,
    )
    const preferences = edit.preferences as Preferences

    if (account) {
      account.preferences = preferences
    } else {
      settings.defaults = preferences
    }

    await area.set({ aiSettings: settings, aiRevision: crypto.randomUUID() })

    return true
  })
}
