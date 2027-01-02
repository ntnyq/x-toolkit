import { getModels, getPermissions } from './model'
import type { Credentials, Provider, Settings } from '../types'

/**
 * Normalize references to removed models and profiles before authorizing a save.
 * @param settings - Current editable preferences.
 * @param secrets - Credentials indexed by connection ID.
 * @param provider - Specific endpoint being tested, when applicable.
 * @returns Required host permissions or a validation error.
 */
export function validateSettingsDraft(
  settings: Settings,
  secrets: Record<string, Credentials>,
  provider?: Provider,
) {
  const all = [settings.defaults, ...settings.accounts.map(a => a.preferences)]
  const available = getModels(settings.providers)

  if (
    all.some(item =>
      item.vocabulary.some(
        row =>
          !row.term.trim()
          || (row.rule !== 'preserve' && !row.translation.trim()),
      ),
    )
  ) {
    return {
      error: 'incomplete' as const,
    }
  }

  if (
    settings.profiles.some(
      (p, i, profiles) =>
        !p.name.trim()
        || profiles.findIndex(other => other.name === p.name) !== i,
    )
  ) {
    return {
      error: 'profileError' as const,
    }
  }

  for (const item of all) {
    if (item.model && !available.some(m => m.key === item.model)) {
      item.model = ''
    }

    if (item.profile && !settings.profiles.some(p => p.name === item.profile)) {
      item.profile = ''
    }
  }

  const active = provider
    ? [provider]
    : settings.providers.filter(p => p.enabled)
  const permissions = active.map(getPermissions)

  for (const p of settings.providers) {
    const secret = secrets[p.id]!

    for (const raw of [secret.headers, secret.params]) {
      if (raw.trim() && !/^\s*\{/.test(raw)) {
        throw new Error('params')
      }

      JSON.parse(raw || '{}')
    }

    if (
      !Number.isFinite(p.timeout)
      || p.timeout < 1
      || (p.temperature !== '' && !Number.isFinite(Number(p.temperature)))
      || (p.tokens !== ''
        && (!Number.isInteger(Number(p.tokens)) || Number(p.tokens) < 1))
      || new Set(p.models.map(m => m.id)).size !== p.models.length
      || p.timeout > 600
      || p.models.some(m => !m.id.trim())
    ) {
      throw new Error('params')
    }
  }

  return {
    permissions,
  }
}
