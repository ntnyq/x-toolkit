import { isDeepEqual } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { KeywordFilterSchema } from '~/features/browsing/utils/keywords'
import { ReadingSchema } from '~/features/browsing/utils/model'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { isRecord } from '~/utils/isRecord'
import { isXUrl } from '~/utils/video/identity'
import type { Sender } from './historyTabs'

/**
 * Each editor sends one field and its original value. The field's own
 * schema checks both values before the background opens storage.
 */
const EditSchema = v.strictObject({
  type: v.literal(PREFERENCE_MESSAGES.saveReading),
  key: v.keyof(ReadingSchema),
  previous: v.unknown(),
  value: v.unknown(),
})

/**
 * Serialize changes to the shared reading object across options and X tabs.
 */
let pending = Promise.resolve()

/**
 * Preserve concurrent edits to other layout and filter fields. Reject a
 * stale replacement of an edited list so a newer rule is never discarded.
 *
 * @param current - Most recent stored settings.
 * @param previous - Snapshot used to render the editor.
 * @param next - Snapshot containing the user's edit.
 * @returns Merged settings.
 */
function mergeFields(
  current: Record<string, unknown>,
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
) {
  const merged = { ...current }

  for (const key of Object.keys(next)) {
    if (isDeepEqual(previous[key], next[key])) {
      continue
    }

    if (
      Array.isArray(next[key])
      && !isDeepEqual(previous[key], current[key])
      && !isDeepEqual(next[key], current[key])
    ) {
      throw new Error('Conflicting reading preferences')
    }

    merged[key] = next[key]
  }

  return merged
}

/**
 * Accept settings edits from the options page and only the reader and keyword
 * editors from top-level X documents. No stored preferences are returned.
 *
 * @param message - Untrusted extension message.
 * @param sender - Browser-supplied extension and document identity.
 * @returns Whether the edit was validated and stored.
 */
export async function saveReadingPreference(message: unknown, sender: Sender) {
  const options =
    sender.url?.split('#')[0] === browser.runtime.getURL('/options.html')
  const content =
    sender.frameId === 0 && sender.tab?.id !== undefined && isXUrl(sender.url)
  const edit = v.safeParse(EditSchema, message)

  if (
    sender.id !== browser.runtime.id
    || sender.frameId
    || !edit.success
    || (!options
      && (!content || !['layout', 'filter'].includes(edit.output.key)))
  ) {
    return false
  }

  const { key, previous, value } = edit.output
  const schema = ReadingSchema.entries[key]
  const before = v.parse(schema, previous)
  const next = v.parse(schema, value)

  // Fallbacks repair legacy storage but must never turn an invalid edit into a reset.
  if (!isDeepEqual(before, previous) || !isDeepEqual(next, value)) {
    return false
  }

  // The shortcut on X only appends rules. Replacing lists or changing
  // account exceptions requires the full editor on the options page.
  if (!options && key === 'filter') {
    if (
      !v.is(KeywordFilterSchema, before)
      || !v.is(KeywordFilterSchema, next)
    ) {
      return false
    }

    const count = before.rules.length

    if (
      next.rules.length <= count
      || !isDeepEqual(before, { ...next, rules: next.rules.slice(0, count) })
    ) {
      return false
    }
  }

  const task = pending.then(async () => {
    const stored = await browser.storage.local.get('reading')
    const raw = stored['reading']
    const reading = v.parse(ReadingSchema, isRecord(raw) ? raw : {})
    const current = reading[key]
    const updated =
      isRecord(current) && isRecord(before) && isRecord(next)
        ? mergeFields(current, before, next)
        : next

    await browser.storage.local.set({ reading: { ...reading, [key]: updated } })
  })

  pending = task.catch(() => undefined)
  await task

  return true
}
