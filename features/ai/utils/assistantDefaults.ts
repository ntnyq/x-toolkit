import { browser } from '#imports'
import type { AssistantProps, Preferences, Settings } from '../types'

/**
 * Update the active account against the latest stored settings revision.
 * @param props - Editor identity and persistence adapter.
 * @param next - Detached preferences without draft text.
 * @returns Whether the revision was still current.
 */
export async function persistAssistantDefaults(
  props: AssistantProps,
  next: Preferences,
) {
  const { aiSettings, aiRevision } = await browser.storage.local.get([
    'aiSettings',
    'aiRevision',
  ])
  const settings = aiSettings as Settings
  const account = settings.accounts.find(a => a.account === props.handle)

  if (account) {
    account.preferences = next
  } else {
    settings.defaults = next
  }

  return props.persistDefaults(
    settings,
    typeof aiRevision === 'string' ? aiRevision : '',
  )
}
