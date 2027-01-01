import { computed, ref, toRaw } from 'vue'
import type { Ref } from 'vue'
import type { Settings } from '../types'

/**
 * Keep account overrides separate from the global writing defaults.
 * @param settings - Editable settings, replaced whenever the user reloads.
 * @returns Account selection, effective preferences and editing operations.
 */
export function useWritingAccounts(settings: Ref<Settings>) {
  /**
   * Selected account, with the empty string targeting global defaults.
   */
  const account = ref('')
  /**
   * Pending account handle.
   */
  const handle = ref('')
  /**
   * Active account preferences.
   */
  const prefs = computed(
    () =>
      settings.value.accounts.find(a => a.account === account.value)
        ?.preferences ?? settings.value.defaults,
  )

  /**
   * Clone current defaults for a new account without sharing subsequent edits.
   */
  function addAccount() {
    const value = handle.value.trim().replace(/^@/, '').toLowerCase()

    if (!/^\w{1,15}$/.test(value)) {
      return
    }

    if (!settings.value.accounts.some(a => a.account === value)) {
      settings.value.accounts.push({
        account: value,
        preferences: structuredClone(toRaw(settings.value.defaults)),
      })
    }

    account.value = value
    handle.value = ''
  }

  /**
   * Remove the selected account override and return to global defaults.
   */
  function removeAccount() {
    settings.value.accounts = settings.value.accounts.filter(
      a => a.account !== account.value,
    )
    account.value = ''
  }

  return {
    account,
    handle,
    prefs,
    addAccount,
    removeAccount,
  }
}
