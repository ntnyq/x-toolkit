import * as v from 'valibot'
import { ViewerSchema } from '~/schemas/browsing-history/model'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'

/**
 * The page supplies public identifiers only. The editor runs in extension storage's origin.
 */
export const NoteTargetSchema = v.strictObject({
  ...ViewerSchema.entries,
  userId: PostIdSchema,
  author: AuthorSchema,
})

/**
 * A signed-in viewer and the profile being annotated.
 */
export type NoteTarget = v.InferOutput<typeof NoteTargetSchema>

/**
 * Shared limits for form controls and stored values.
 */
export const NOTE_LIMITS = { identity: 80, reason: 2000, groups: 12, group: 32 }

/**
 * Reject empty notes, including drafts containing only whitespace and separators.
 */
export const NoteFieldsSchema = v.pipe(
  v.strictObject({
    identity: v.pipe(v.string(), v.trim(), v.maxLength(NOTE_LIMITS.identity)),
    reason: v.pipe(v.string(), v.trim(), v.maxLength(NOTE_LIMITS.reason)),
    groups: v.pipe(
      v.array(
        v.pipe(
          v.string(),
          v.trim(),
          v.nonEmpty(),
          v.maxLength(NOTE_LIMITS.group),
          v.regex(/^[^,，、]+$/),
        ),
      ),
      v.maxLength(NOTE_LIMITS.groups),
    ),
  }),
  v.check(
    fields => !!(fields.identity || fields.reason || fields.groups.length),
  ),
)

/**
 * Private fields excluded from the page bridge and following exports.
 */
export type NoteFields = v.InferOutput<typeof NoteFieldsSchema>

/**
 * Stored revision for detecting stale edits in another options tab.
 */
export const NoteSchema = v.strictObject({
  ...NoteTargetSchema.entries,
  fields: NoteFieldsSchema,
  revision: v.pipe(v.string(), v.uuid()),
  updatedAt: v.pipe(v.number(), v.safeInteger()),
})

/**
 * A private record identified by the pair of numeric IDs.
 */
export type Note = v.InferOutput<typeof NoteSchema>

/**
 * Keep the first spelling of each group and support East Asian separators.
 * @param input - Comma-separated group editor text.
 * @returns Unique nonempty names in input order.
 */
export function parseGroups(input: string) {
  const groups = new Map<string, string>()

  for (const item of input.split(/[,，、]/)) {
    const name = item.trim()
    const key = name.toLowerCase()

    if (name && !groups.has(key)) {
      groups.set(key, name)
    }
  }

  return [...groups.values()]
}

/**
 * Search the selected viewer's notes without mixing group names with substrings.
 * @param notes - Records for one viewer.
 * @param query - Free text including an optional @ before a handle.
 * @param group - Exact case-insensitive group name or empty for all.
 * @returns Matching notes in their original order.
 */
export function filterNotes(notes: Note[], query: string, group: string) {
  const text = query.trim().toLowerCase()

  return notes.filter(
    ({ author, fields }) =>
      (!group
        || fields.groups.some(
          name => name.toLowerCase() === group.toLowerCase(),
        ))
      && [`@${author}`, fields.identity, fields.reason, ...fields.groups].some(
        value => value.toLowerCase().includes(text),
      ),
  )
}

/**
 * Validate the source tab and expected handle before opening an editor.
 * @param hash - Options page fragment from the background.
 * @returns One-time source reference for a profile shortcut.
 */
export function parseNoteSource(hash: string) {
  const match = /^#notes\/(\d+)\/(\w{1,30})$/.exec(hash)

  if (match?.[2] && Number.isSafeInteger(Number(match[1]))) {
    return {
      tabId: Number(match[1]),
      author: match[2].toLowerCase(),
    }
  }
}
