import * as v from 'valibot'
import { LOCALES } from '~/constants/languages'
import { THEME_PRESETS } from '~/constants/theme'
import { MIXED_MEDIA_PRIORITY_OPTIONS } from '~/features/preferences/constants/download'
import {
  DownloadButtonPositionSchema,
  GifDownloadFormatSchema,
  QualityPreferenceSchema,
} from '~/schemas/preference/download'
import { PLAYER_RATES } from '~/schemas/preference/player'

/**
 * Bound both plaintext files and encrypted remote objects.
 */
export const MAX_BACKUP_BYTES = 512 * 1024

/**
 * Only explicitly saved, portable preferences participate in a merge.
 */
const FIELDS = {
  downloadButtonPosition: DownloadButtonPositionSchema,
  gifDownloadFormat: GifDownloadFormatSchema,
  mixedMediaPriority: v.picklist(
    MIXED_MEDIA_PRIORITY_OPTIONS.map(item => item.value),
  ),
  quality: QualityPreferenceSchema,
  useNewUi: v.boolean(),
  'player.defaultRate': v.picklist(PLAYER_RATES),
  'player.loopVideo': v.boolean(),
  'player.pauseOffscreen': v.boolean(),
  'player.showToolsButton': v.boolean(),
  theme: v.picklist(THEME_PRESETS.map(item => item.id)),
  language: v.picklist(['auto', ...LOCALES]),
}

/**
 * Exact keys requested from extension storage.
 */
export const PREFERENCE_KEYS = Object.keys(FIELDS) as (keyof typeof FIELDS)[]

/**
 * Preserve large X identifiers as canonical decimal strings.
 */
const UserIdSchema = v.pipe(v.string(), v.regex(/^[1-9]\d{0,19}$/))

/**
 * Reject unknown partitions and duplicates before showing a preview.
 */
const ConfigSchema = v.strictObject({
  format: v.literal('x-toolkit.config'),
  version: v.literal(1),
  // Encrypted sync snapshots retain tombstones. Plaintext files omit this metadata.
  edits: v.optional(
    v.record(
      UserIdSchema,
      v.record(UserIdSchema, v.pipe(v.string(), v.uuid())),
    ),
  ),
  preferences: v.partial(v.strictObject(FIELDS)),
  accounts: v.pipe(
    v.unknown(),
    v.check(
      value =>
        !!value
        && typeof value === 'object'
        && !Array.isArray(value)
        && Object.keys(value).length <= 100
        && Object.keys(value).every(id => v.is(UserIdSchema, id)),
    ),
    v.record(
      UserIdSchema,
      v.pipe(
        v.array(UserIdSchema),
        v.maxLength(20000),
        v.check(ids => new Set(ids).size === ids.length),
        v.transform(ids => ids.sort()),
      ),
    ),
  ),
})

/**
 * Shared, validated snapshot for local files and remote providers.
 */
export type Config = v.InferOutput<typeof ConfigSchema>

/**
 * Parse untrusted files and check generated output before any write.
 * @param value - Decoded JSON.
 * @returns A canonical snapshot with sorted membership.
 */
export function parseConfig(value: unknown) {
  const config = v.parse(ConfigSchema, value)

  if (
    Object.keys(config.edits ?? {}).some(
      id => !Object.hasOwn(config.accounts, id),
    )
  ) {
    throw new Error('partition')
  }

  if (new Blob([JSON.stringify(config)]).size > MAX_BACKUP_BYTES) {
    throw new Error('size')
  }

  return orderConfig(config)
}

/**
 * Normalize key order across JSON, IndexedDB and browser storage before comparing snapshots.
 * @param config - Validated partitions.
 * @returns Stable preference and account ordering.
 */
function orderConfig(config: Config): Config {
  const edits = Object.fromEntries(
    Object.entries(config.edits ?? {})
      .filter(([, values]) => Object.keys(values).length)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([viewer, values]) => [
        viewer,
        Object.fromEntries(
          Object.entries(values).sort(([a], [b]) => a.localeCompare(b)),
        ),
      ]),
  )

  return {
    ...createConfig(),
    ...(Object.keys(edits).length ? { edits } : {}),
    preferences: Object.fromEntries(
      PREFERENCE_KEYS.filter(key => Object.hasOwn(config.preferences, key)).map(
        key => [key, config.preferences[key]],
      ),
    ),
    accounts: Object.fromEntries(
      Object.entries(config.accounts).sort(([a], [b]) => a.localeCompare(b)),
    ),
  } satisfies Config
}

/**
 * Start a new space without introducing default values.
 * @returns Empty versioned document.
 */
export function createConfig(): Config {
  return {
    format: 'x-toolkit.config',
    version: 1,
    preferences: {},
    accounts: {},
  }
}

/**
 * Select the requested fields and viewer partitions without inventing missing values.
 * @param config - Complete document.
 * @param selection - Preference keys and numeric viewer IDs.
 * @returns Selected data only.
 */
export function selectConfig(config: Config, selection: string[]) {
  const selected = new Set(selection)
  const filter = (values: object) =>
    Object.fromEntries(
      Object.entries(values).filter(([key]) => selected.has(key)),
    )

  return orderConfig({
    ...createConfig(),
    edits: filter(config.edits ?? {}),
    preferences: filter(config.preferences),
    accounts: filter(config.accounts),
  })
}

/**
 * Merge each ID independently. Without a common ancestor only additions are safe.
 * @param local - Reviewed local values.
 * @param remote - File or decrypted remote snapshot.
 * @param base - Last common values, absent for a one-time import.
 * @param choices - Explicit decisions for divergent fields.
 * @returns Proposed values and unresolved preference conflicts.
 */
export function mergeConfig(
  local: Config,
  remote: Config,
  base: Config | undefined,
  choices: Record<string, 'local' | 'remote'>,
) {
  const next = structuredClone(local)
  const conflicts: string[] = []
  const membershipConflicts: {
    viewer: string
    id: string
    key: string
    local: boolean
  }[] = []

  for (const key of PREFERENCE_KEYS) {
    const current = local.preferences[key]
    const incoming = remote.preferences[key]

    if (incoming === undefined || incoming === current) {
      continue
    }

    if (base && current !== undefined && current !== base.preferences[key]) {
      if (incoming === base.preferences[key]) {
        continue
      }

      conflicts.push(key)

      if (choices[key] !== 'remote') {
        continue
      }
    }

    Object.assign(next.preferences, { [key]: incoming })
  }

  for (const viewer of Object.keys({ ...local.accounts, ...remote.accounts })) {
    const here = new Set(local.accounts[viewer])
    const there = new Set(remote.accounts[viewer])
    const previous = new Set(base?.accounts[viewer])
    const left = local.edits?.[viewer] ?? {}
    const right = remote.edits?.[viewer] ?? {}
    const ancestor = base?.edits?.[viewer] ?? {}
    const result = new Set<string>()
    const versions: Record<string, string> = {}
    const targets = new Set([
      ...here,
      ...there,
      ...previous,
      ...Object.keys(left),
      ...Object.keys(right),
    ])

    for (const id of targets) {
      const present = here.has(id)
      const incoming = there.has(id)

      if (!base) {
        if (present || incoming) {
          result.add(id)
        }

        continue
      }

      // An absent partition has never expressed a deletion. An edit ID with
      // no member is an explicit removal, even when the base was also empty.
      const localChanged =
        !!local.accounts[viewer]
        && (present !== previous.has(id) || left[id] !== ancestor[id])
      const remoteChanged =
        !!remote.accounts[viewer]
        && (incoming !== previous.has(id) || right[id] !== ancestor[id])
      let useRemote = remoteChanged || !local.accounts[viewer]

      if (present !== incoming && localChanged && remoteChanged) {
        const key = `${viewer}/${id}`

        membershipConflicts.push({ viewer, id, key, local: present })
        conflicts.push(key)
        useRemote = choices[key] ? choices[key] === 'remote' : incoming
      }

      const version = useRemote ? right[id] : left[id]

      if (version) {
        versions[id] = version
      }

      if (useRemote ? incoming : present) {
        result.add(id)
      }
    }

    if (base) {
      next.edits ??= {}
      next.edits[viewer] = versions
    }

    next.accounts[viewer] = [...result].sort()
  }

  return {
    membershipConflicts,
    next: orderConfig(next),
    conflicts,
  }
}
