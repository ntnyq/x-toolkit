import * as v from 'valibot'
import { browser } from '#imports'
import { FOLLOWING_WRITE_LOCK } from '~/features/relationships/constants/sync'
import {
  applyAllowlists,
  readAllowlistState,
} from '~/features/relationships/services/followingStore'
import { readPlan, SYNC_LOCK } from './automation'
import {
  createConfig,
  parseConfig,
  PREFERENCE_KEYS,
  selectConfig,
} from './config'
import { decryptConfig, encryptConfig } from './encryption'
import type { SyncProvider } from '../types'
import type { Config } from './config'

/**
 * Read only the portable keys. Absent defaults stay absent.
 * @returns Current local data.
 */
export async function readLocal() {
  // A large unselected account must not prevent a smaller export.
  const state = await readAllowlistState()
  const config = parseConfig({
    ...createConfig(),
    preferences: await browser.storage.local.get([...PREFERENCE_KEYS]),
  })

  config.accounts = state.accounts
  config.edits = state.edits

  return config
}

/**
 * Validate device-local metadata and normalize property order for comparisons.
 * @param binding - Provider-specific storage key.
 * @returns The encrypted common ancestor, if bound.
 */
async function readBinding(binding: string) {
  return v.parse(
    v.optional(v.strictObject({ identity: v.string(), base: v.string() })),
    (await browser.storage.local.get(binding))[binding],
  )
}

/**
 * Bind a reviewed remote version to its provider and common ancestor.
 * @param provider - Connected storage.
 * @param binding - Device-local key tied to the requested destination.
 * @param secret - Recovery key.
 * @returns Immutable inputs for preview and conditional commit.
 */
export async function inspectRemote(
  provider: SyncProvider,
  binding: string,
  secret: string,
) {
  const saved = await readBinding(binding)

  if (saved && saved.identity !== provider.identity) {
    throw new Error('identity')
  }

  // A provider may reuse a mutable result object across reads.
  const file = structuredClone(await provider.read())

  if (!file && saved) {
    throw new Error('missing')
  }

  const { space, config } = file
    ? await decryptConfig(file.content, secret)
    : { space: crypto.randomUUID(), config: createConfig() }

  const ancestor = saved ? await decryptConfig(saved.base, secret) : undefined

  if (ancestor && ancestor.space !== space) {
    throw new Error('identity')
  }

  return {
    provider,
    binding,
    secret,
    space,
    config,
    file,
    saved,
    base: ancestor?.config ?? createConfig(),
  }
}

/**
 * Review inputs remain in extension-page memory only.
 */
export interface Review {
  /**
   * Full local snapshot used for stale preview checks.
   */
  local: Config
  /**
   * Imported file or decrypted remote.
   */
  incoming: Config
  /**
   * Absent for a local import.
   */
  remote?: Awaited<ReturnType<typeof inspectRemote>>
}

/**
 * Overlay only selected partitions; keep the rest of the destination intact.
 * @param source - Remote data or previous common ancestor.
 * @param patch - Confirmed selected values.
 * @returns New document.
 */
function overlay(source: Config, patch: Config) {
  return parseConfig({
    ...source,
    preferences: { ...source.preferences, ...patch.preferences },
    accounts: { ...source.accounts, ...patch.accounts },
    edits: {
      ...source.edits,
      ...Object.fromEntries(
        Object.keys(patch.accounts).map(id => [id, patch.edits?.[id] ?? {}]),
      ),
    },
  })
}

/**
 * Serialize confirmations across settings tabs. Never advance the common
 * ancestor until both destinations agree with the reviewed result.
 * @param review - Original snapshots.
 * @param selection - Checked preference keys and viewer IDs.
 * @param next - Resolved values for the selection.
 * @param planId - Reject unattended writes if the user revoked or replaced the plan.
 */
export async function commitReview(
  review: Review,
  selection: string[],
  next: Config,
  planId?: string,
) {
  await navigator.locks.request(SYNC_LOCK, async () => {
    if (planId && (await readPlan())?.id !== planId) {
      throw new Error('revoked')
    }

    parseConfig(next)
    const { remote, local } = review
    const before = selectConfig(local, selection)

    async function checkLocal() {
      if (
        JSON.stringify(selectConfig(await readLocal(), selection))
        !== JSON.stringify(before)
      ) {
        throw new Error('stale')
      }
    }

    await checkLocal()

    if (remote) {
      const { saved, binding, provider, config, space, secret, file } = remote
      const current = await readBinding(binding)

      if (
        JSON.stringify(saved) !== JSON.stringify(current)
        || (await provider.read())?.revision !== file?.revision
      ) {
        throw new Error('stale')
      }

      const merged = overlay(config, next)

      if (JSON.stringify(merged) !== JSON.stringify(config)) {
        const content = await encryptConfig(merged, space, secret)

        await checkLocal()
        await provider.write(content, file?.revision)
      }

      await checkLocal()
    }

    const changes = Object.fromEntries(
      Object.entries(next.preferences).filter(
        ([key, value]) => Reflect.get(before.preferences, key) !== value,
      ),
    )

    if (Object.keys(changes).length) {
      await browser.storage.local.set(changes)
    }

    try {
      if (
        Object.keys(next.accounts).length
        && (JSON.stringify(before.accounts) !== JSON.stringify(next.accounts)
          || JSON.stringify(before.edits) !== JSON.stringify(next.edits))
      ) {
        // Serialize membership changes with the final eligibility check before unfollow.
        await navigator.locks.request(FOLLOWING_WRITE_LOCK, () =>
          applyAllowlists(before.accounts, next.accounts, {
            previous: before.edits ?? {},
            next: remote ? (next.edits ?? {}) : undefined,
          }),
        )
      }
    } catch (error) {
      // Roll back only fields still holding our own write.
      const actual = await browser.storage.local.get(Object.keys(changes))

      for (const [key, value] of Object.entries(changes)) {
        if (actual[key] !== value) {
          continue
        }

        if (Object.hasOwn(before.preferences, key)) {
          await browser.storage.local.set({
            [key]: Reflect.get(before.preferences, key),
          })
        } else {
          await browser.storage.local.remove(key)
        }
      }

      throw error
    }

    const after = selectConfig(await readLocal(), selection)

    if (!remote) {
      // JSON imports create fresh local operations in the same IndexedDB transaction.
      delete after.edits
      next = { ...next }
      delete next.edits
    }

    if (JSON.stringify(after) !== JSON.stringify(next)) {
      throw new Error('stale')
    }

    if (
      remote
      && (!remote.saved
        || JSON.stringify(overlay(remote.base, next))
          !== JSON.stringify(remote.base))
    ) {
      await browser.storage.local.set({
        [remote.binding]: {
          identity: remote.provider.identity,
          base: await encryptConfig(
            overlay(remote.base, next),
            remote.space,
            remote.secret,
          ),
        },
      })
    }
  })
}

/**
 * Ignore preference notifications produced by a completed merge. Compare against
 * the durable ancestor so worker restarts do not create feedback uploads.
 * @param binding - Repository binding.
 * @param secret - User-approved local recovery key.
 * @param selection - Approved fields and viewer IDs.
 * @returns Whether selected local data diverges from the last successful merge.
 */
export async function hasLocalChanges(
  binding: string,
  secret: string,
  selection: string[],
) {
  const saved = await readBinding(binding)

  if (!saved) {
    throw new Error('missing')
  }

  const { config } = await decryptConfig(saved.base, secret)

  return (
    JSON.stringify(selectConfig(config, selection))
    !== JSON.stringify(selectConfig(await readLocal(), selection))
  )
}
