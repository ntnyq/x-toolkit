import * as v from 'valibot'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import {
  MAX_ALIAS_UTF16_LENGTH,
  MAX_ALIASES_PER_COMMAND,
} from '../constants/aliases'
import { BINDABLE_COMMANDS } from '../constants/shortcuts'
import { parseAliases } from './aliases'
import { isShortcut } from './shortcut'

/**
 * Accept only identifiers that belong to the installed command catalog.
 */
export const CommandIdSchema = v.picklist(
  BINDABLE_COMMANDS.map(item => item.id),
)

/**
 * Reject malformed alias arrays instead of silently dropping individual names.
 */
export const AliasListSchema = v.pipe(
  v.array(v.pipe(v.string(), v.maxLength(MAX_ALIAS_UTF16_LENGTH))),
  v.maxLength(MAX_ALIASES_PER_COMMAND),
  v.check(
    names =>
      JSON.stringify(parseAliases(names.join(','))) === JSON.stringify(names),
  ),
)

/**
 * The trigger cannot be cleared. An empty binding clears one command.
 */
const ShortcutSchema = v.pipe(
  v.string(),
  v.check(value => isShortcut(value)),
)

/**
 * Restrict content scripts to targeted edits and fixed usage scope identifiers.
 */
export const CommandChangeSchema = v.variant('action', [
  v.strictObject({
    action: v.literal('pin'),
    id: CommandIdSchema,
    value: v.boolean(),
  }),
  v.strictObject({
    action: v.literal('hide'),
    id: CommandIdSchema,
    value: v.boolean(),
  }),
  v.strictObject({
    action: v.literal('alias'),
    id: CommandIdSchema,
    names: AliasListSchema,
  }),
  v.strictObject({
    action: v.literal('bind'),
    previous: v.union([ShortcutSchema, v.literal('')]),
    id: CommandIdSchema,
    value: v.union([ShortcutSchema, v.literal('')]),
  }),
  v.strictObject({
    action: v.literal('trigger'),
    previous: ShortcutSchema,
    value: ShortcutSchema,
  }),
  v.strictObject({
    action: v.literal('record'),
    id: CommandIdSchema,
    scope: v.picklist([
      'general',
      'profile',
      'post',
      'focused',
      'player',
      'photo',
    ]),
  }),
])

/**
 * Reject arbitrary storage fields and unknown operation types at the boundary.
 */
export const CommandRequestSchema = v.strictObject({
  type: v.literal(PREFERENCE_MESSAGES.updateCommand),
  change: CommandChangeSchema,
})
