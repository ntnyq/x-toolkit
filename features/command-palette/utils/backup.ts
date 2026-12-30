import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import {
  COMMAND_BACKUP_FORMAT,
  COMMAND_BACKUP_VERSION,
} from '../constants/backup'
import { DEFAULT_SHORTCUT, PALETTE_COMMAND_ID } from '../constants/shortcuts'
import { COMMAND_LOCK, CONFIG_KEYS } from '../constants/storage'
import { getCommandAliases } from './aliases'
import { getCommandBindings } from './bindings'
import { AliasListSchema, CommandIdSchema } from './changes'
import { getCommandIds, getPinHistory } from './pins'
import { isShortcut } from './shortcut'
import { getCommandTitle } from './title'
import { getCommandKey } from './toggles'
import type { CommandBackupPreview, CommandConfig } from '../types'

/**
 * Ordered lists cannot contain duplicates or obsolete toggle directions.
 */
const IdListSchema = v.pipe(
  v.array(CommandIdSchema),
  v.check(
    ids =>
      new Set(ids.map(getCommandKey)).size === ids.length
      && ids.every(id => getCommandKey(id) === id),
  ),
)

/**
 * Reject unknown fields instead of passing user-selected JSON to storage.
 */
export const ConfigSchema = v.strictObject({
  commandEnabled: v.boolean(),
  commandShortcut: v.string(),
  commandBindings: v.record(CommandIdSchema, v.string()),
  pinnedCommands: IdListSchema,
  commandPinHistory: IdListSchema,
  hiddenCommands: IdListSchema,
  commandAliases: v.record(CommandIdSchema, AliasListSchema),
})

/**
 * Identify this feature's files independently of the extension release.
 */
const BackupSchema = v.strictObject({
  format: v.literal(COMMAND_BACKUP_FORMAT),
  version: v.literal(COMMAND_BACKUP_VERSION),
  config: ConfigSchema,
})

/**
 * Export only portable, validated preferences. Counts and history stay local.
 * @returns A deterministic snapshot for export or stale-preview checks.
 */
export async function readConfig(): Promise<CommandConfig> {
  const values = await browser.storage.local.get(CONFIG_KEYS)
  const trigger = values['commandShortcut']
  const commandShortcut = isShortcut(trigger) ? trigger : DEFAULT_SHORTCUT
  const ids = (value: unknown) =>
    getCommandIds(value).filter(id => v.is(CommandIdSchema, id))
  const pinnedCommands = ids(values['pinnedCommands'])

  return {
    commandEnabled: values['commandEnabled'] !== false,
    commandShortcut,
    commandBindings: getCommandBindings(
      values['commandBindings'],
      commandShortcut,
    ),
    pinnedCommands,
    commandPinHistory: getPinHistory(
      pinnedCommands,
      values['commandPinHistory'],
    ),
    hiddenCommands: ids(values['hiddenCommands']),
    commandAliases: getCommandAliases(values['commandAliases']),
  }
}

/**
 * Build a versioned file with no other extension data.
 * @param config - Normalized preferences from local storage.
 * @returns Human-readable JSON.
 */
export function encodeBackup(config: CommandConfig) {
  return JSON.stringify(
    { format: COMMAND_BACKUP_FORMAT, version: COMMAND_BACKUP_VERSION, config },
    null,
    2,
  )
}

/**
 * Validate the complete file, including metadata and pin chronology.
 * @param input - Parsed JSON, never trusted as an extension storage patch.
 * @returns Validated configuration or undefined if the file cannot be restored.
 */
export function parseBackup(input: unknown) {
  const result = v.safeParse(BackupSchema, input)

  if (!result.success) {
    return
  }

  const { config } = result.output
  const {
    commandPinHistory: history,
    pinnedCommands: pins,
    commandAliases,
    commandBindings,
  } = config

  if (
    history.length !== pins.length
    || !history.every(id => pins.includes(id))
    || Object.keys(commandAliases).some(
      id =>
        !v.is(CommandIdSchema, id)
        || getCommandKey(id) !== id
        || !commandAliases[id]?.length,
    )
    || Object.keys(commandBindings).some(id => !v.is(CommandIdSchema, id))
  ) {
    return
  }

  return config
}

/**
 * Include the trigger when identifying shortcut reassignment and collisions.
 * @param config - Current or imported bindings.
 * @returns Command-to-key mapping including the palette itself.
 */
function getBindings(config: CommandConfig): Record<string, string> {
  return {
    [PALETTE_COMMAND_ID]: config.commandShortcut,
    ...config.commandBindings,
  }
}

/**
 * Compare user-visible settings and separate invalid bindings from reassignments.
 * @param current - Configuration at preview time.
 * @param next - Imported preferences.
 * @returns Localized changes, blocking problems and keys with new owners.
 */
export function previewBackup(current: CommandConfig, next: CommandConfig) {
  const before = getBindings(current)
  const after = getBindings(next)
  const owners = new Map<string, string>()
  const conflicts: string[] = []
  const moved: string[] = []
  const changes: Array<{
    /**
     * Setting or command being replaced.
     */
    label: string
    /**
     * Display value before restoration.
     */
    previous: string
    /**
     * Value from the reviewed file.
     */
    replacement: string
  }> = []
  const add = (label: string, previous = '', replacement = '') => {
    if (previous !== replacement) {
      changes.push({
        label,
        previous: previous || '—',
        replacement: replacement || '—',
      })
    }
  }
  const title = (id: string) =>
    id === PALETTE_COMMAND_ID
      ? i18n.t('commandPalette.record')
      : getCommandTitle(id)
  const state = (on: boolean) =>
    i18n.t(on ? 'commandPalette.backupOn' : 'commandPalette.backupOff')

  add(
    i18n.t('commandPalette.enabled'),
    state(current.commandEnabled),
    state(next.commandEnabled),
  )

  for (const [id, key] of Object.entries(after)) {
    const owner = owners.get(key)
    const prior = Object.keys(before).find(command => before[command] === key)

    if (!isShortcut(key) || owner) {
      conflicts.push(
        [key, title(id), owner && title(owner)].filter(Boolean).join(' · '),
      )
    } else if (prior && prior !== id) {
      moved.push(`${key} · ${title(prior)} → ${title(id)}`)
    }

    owners.set(key, id)
  }

  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    add(title(id), before[id], after[id])
  }

  const list = (ids: string[]) => ids.map(title).join(' · ')

  add(
    i18n.t('commandPalette.backupOrder'),
    list(current.pinnedCommands),
    list(next.pinnedCommands),
  )

  if (
    current.commandPinHistory.join(',') !== current.pinnedCommands.join(',')
    || next.commandPinHistory.join(',') !== next.pinnedCommands.join(',')
  ) {
    add(
      i18n.t('theme.resetOrder'),
      list(current.commandPinHistory),
      list(next.commandPinHistory),
    )
  }

  add(
    i18n.t('commandPalette.hidden'),
    list(current.hiddenCommands),
    list(next.hiddenCommands),
  )

  for (const id of new Set([
    ...Object.keys(current.commandAliases),
    ...Object.keys(next.commandAliases),
  ])) {
    add(
      `${i18n.t('commandPalette.backupAliases')} · ${title(id)}`,
      current.commandAliases[id]?.join(', '),
      next.commandAliases[id]?.join(', '),
    )
  }

  return {
    current,
    next,
    conflicts,
    moved,
    changes,
  }
}

/**
 * Recheck the displayed snapshot under the same lock as individual edits.
 * @param preview - Reviewed changes from the file picker.
 * @returns False if another tab edited preferences while the preview was open.
 */
export function restoreBackup(preview: CommandBackupPreview) {
  return navigator.locks.request(COMMAND_LOCK, async () => {
    if (
      preview.conflicts.length
      || encodeBackup(await readConfig()) !== encodeBackup(preview.current)
    ) {
      return false
    }

    await browser.storage.local.set(preview.next)

    return true
  })
}
