import { computed, onUnmounted, reactive, ref, toRaw } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { activeLocale } from '~/utils/language'
import { label } from '../client'
import { AI_MESSAGES } from '../constants/messages'
import { ASSISTANT_MODES } from '../constants/modes'
import {
  buildPrompt,
  createProvider,
  createSettings,
  createUsage,
  detectLanguage,
  getModels,
  getPermissions,
  resolveLanguage,
  resolveSettings,
} from '../utils/model'
import { readProviderCredentials, saveAiSettings } from '../utils/storage'
import { useProviderTest } from './useProviderTest'
import { useWritingAccounts } from './useWritingAccounts'
import type { AiUsage, Credentials, Provider } from '../types'

/**
 * Keep secrets, connection tests and account preferences on the same draft revision.
 * @returns Editable state and explicit load, test and save operations.
 */
export function useAiSettingsDraft() {
  /**
   * Editable options draft, committed explicitly.
   */
  const settings = ref(createSettings())
  /**
   * Empty for configurations saved before revision tracking.
   */
  const revision = ref('')
  /**
   * Credentials are never serialized with writing preferences.
   */
  const secrets = reactive<Record<string, Credentials>>({})

  const { account, handle, prefs, addAccount, removeAccount } =
    useWritingAccounts(settings)
  /**
   * Service template for the next connection.
   */
  const preset = ref(0)
  /**
   * Local counters contain no text.
   */
  const usage = ref(createUsage())
  /**
   * Latest action feedback.
   */
  const status = ref('')

  const { pending, choices, testProvider } = useProviderTest({
    save,
    status,
    getPrompt,
    getCount,
  })

  /**
   * Sample for previewing and testing the selected prompt.
   */
  const sample = ref('Hello!')
  /**
   * Test custom post and language placeholders without retrieving any live data.
   */
  const samplePost = ref('')

  /**
   * Wait for credentials before allowing changes.
   */
  const isReady = ref(false)
  /**
   * Per-connection reveal state, never persisted.
   */
  const revealed = reactive<Record<string, boolean>>({})

  /**
   * Show the selected model or the first available model for automatic selection.
   */
  const selectedModel = computed(() => {
    const models = getModels(settings.value.providers)

    return prefs.value.model
      ? models.find(m => m.key === prefs.value.model)
      : models[0]
  })

  /**
   * Build the same prompt used in the editor.
   */
  const prompt = computed(() =>
    buildPrompt(prefs.value, {
      input: sample.value,
      targetLanguage: resolveLanguage(prefs.value, [
        { id: '', language: '', text: samplePost.value },
      ]).target,
      post: prefs.value.context === 'input' ? '' : samplePost.value,
      postLanguage:
        prefs.value.context === 'input' ? '' : detectLanguage(samplePost.value),
      conversation: [],
      quotedPost: '',
      profile:
        settings.value.profiles.find(p => p.name === prefs.value.profile)?.text
        || '',
      instruction: '',
      task: ASSISTANT_MODES.rewrite,
      previous: '',
      locale: activeLocale.value,
    }),
  )

  /**
   * @returns Preview built from the latest sample when the connection is saved.
   */
  function getPrompt() {
    return prompt.value
  }

  /**
   * @returns Candidate count for the selected account.
   */
  function getCount() {
    return prefs.value.count
  }

  /**
   * Forget credentials, consent and local model history for removed connections.
   * @param provider - Configuration being removed.
   */
  async function clearConsent(provider: Provider) {
    await browser.storage.local.remove(`aiConsent:${provider.id}`)
    status.value = label('cleared')
  }

  /**
   * Clear language history and local counters without changing any API keys.
   */
  async function clearData() {
    if (
      !(await browser.runtime
        .sendMessage({ type: AI_MESSAGES.clearHistory })
        .catch(() => false))
    ) {
      status.value = i18n.t('settings.saveFailed')

      return
    }

    usage.value = createUsage()
    status.value = label('cleared')
  }

  /**
   * Refresh counters after testing or generating replies in another tab.
   * @param changes - Changed local storage entries.
   * @param area - Storage area reported by the browser.
   */
  function handleUsage(
    changes: Record<string, { newValue?: unknown }>,
    area: string,
  ) {
    const { aiUsage } = changes

    if (area === 'local' && aiUsage) {
      usage.value = {
        ...createUsage(),
        ...(aiUsage.newValue as AiUsage),
      }
    }
  }

  /**
   * Preview the account template with its selected model.
   */
  function testTemplate() {
    const model = selectedModel.value

    if (!model) {
      status.value = label('model')

      return
    }

    testProvider(model.provider, model.id)
  }

  /**
   * Initialize a new connection with a distinct credential slot.
   */
  function addProvider() {
    const provider = createProvider(preset.value)

    settings.value.providers.push(provider)
    secrets[provider.id] = {
      key: '',
      headers: '',
      params: '',
      url: provider.url,
    }
  }

  /**
   * Avoid reusing credentials after changing the service destination.
   * @param provider - Connection being edited.
   */
  function resetCredentials(provider: Provider) {
    delete choices[provider.id]
    secrets[provider.id] = {
      key: '',
      headers: '',
      params: '',
      url: provider.url,
    }
  }

  /**
   * Request host access directly from a save gesture, then reconcile both stores.
   * @param provider - Optional connection to authorize for a test.
   */
  async function save(provider?: Provider) {
    status.value = ''

    try {
      const all = [
        settings.value.defaults,
        ...settings.value.accounts.map(a => a.preferences),
      ]
      const available = getModels(settings.value.providers)

      if (
        all.some(item =>
          item.vocabulary.some(
            row =>
              !row.term.trim()
              || (row.rule !== 'preserve' && !row.translation.trim()),
          ),
        )
      ) {
        status.value = label('incomplete')

        return false
      }

      if (
        settings.value.profiles.some(
          (p, i, profiles) =>
            !p.name.trim()
            || profiles.findIndex(other => other.name === p.name) !== i,
        )
      ) {
        status.value = label('profileError')

        return false
      }

      for (const item of all) {
        if (item.model && !available.some(m => m.key === item.model)) {
          item.model = ''
        }

        if (
          item.profile
          && !settings.value.profiles.some(p => p.name === item.profile)
        ) {
          item.profile = ''
        }
      }

      const active = provider
        ? [provider]
        : settings.value.providers.filter(p => p.enabled)
      const permissions = active.map(getPermissions)

      for (const p of settings.value.providers) {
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

      if (
        permissions.length
        && !(await browser.permissions.request({
          ...permissions[0],
          origins: [...new Set(permissions.flatMap(p => p.origins))],
        }))
      ) {
        throw new Error('permission')
      }

      const result = await saveAiSettings(
        structuredClone(toRaw(settings.value)),
        structuredClone(toRaw(secrets)),
        revision.value,
      )

      if (!result) {
        status.value = label('settingsChanged')

        return false
      }

      revision.value = result.revision

      for (const provider of settings.value.providers) {
        if (provider.storage === 'none') {
          secrets[provider.id]!.key = ''
        }
      }

      status.value = label(
        result.hasPendingSessionCleanup ? 'savedCleanupPending' : 'saved',
      )

      return true
    } catch (error) {
      status.value =
        error instanceof SyntaxError
          ? label('params')
          : error instanceof Error
              && ['address', 'permission', 'params'].includes(error.message)
            ? label(error.message)
            : i18n.t('settings.saveFailed')

      return false
    }
  }

  /**
   * Reload all fields together so canceled secret edits cannot leak into a later save.
   */
  async function reload() {
    isReady.value = false
    account.value = ''
    status.value = ''

    for (const key of Object.keys(secrets)) {
      delete secrets[key]
      delete revealed[key]
      delete choices[key]
    }

    const { aiSettings, aiUsage, aiRevision } = await browser.storage.local.get(
      ['aiSettings', 'aiUsage', 'aiRevision'],
    )

    revision.value = typeof aiRevision === 'string' ? aiRevision : ''
    settings.value = resolveSettings(aiSettings as typeof settings.value)

    usage.value = { ...createUsage(), ...(aiUsage as typeof usage.value) }

    Object.assign(
      secrets,
      await readProviderCredentials(settings.value.providers),
    )
    isReady.value = true
  }

  browser.storage.onChanged.addListener(handleUsage)
  onUnmounted(() => {
    return browser.storage.onChanged.removeListener(handleUsage)
  })

  return {
    settings,
    secrets,
    account,
    handle,
    prefs,
    addAccount,
    removeAccount,
    preset,
    usage,
    status,
    pending,
    choices,
    testProvider,
    sample,
    samplePost,
    isReady,
    revealed,
    selectedModel,
    prompt,
    clearConsent,
    clearData,
    testTemplate,
    addProvider,
    resetCredentials,
    save,
    reload,
  }
}
