import { computed, onScopeDispose, reactive, ref, watch } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { activeLocale } from '~/utils/language'
import { label } from '../client'
import { AI_MESSAGES } from '../constants/messages'
import { ASSISTANT_MODES } from '../constants/modes'
import {
  buildPrompt,
  createProvider,
  createUsage,
  detectLanguage,
  getModels,
  resolveLanguage,
} from '../utils/model'
import { useAiSettingsPersistence } from './useAiSettingsPersistence'
import { useProviderTest } from './useProviderTest'
import { useWritingAccounts } from './useWritingAccounts'
import type { AiUsage, Provider } from '../types'

/**
 * Keep secrets, connection tests and account preferences on the same draft revision.
 * @returns Editable state and explicit load, test and save operations.
 */
export function useAiSettingsDraft() {
  const status = ref('')
  const probeStatus = ref('')
  const feedback = computed(() => probeStatus.value || status.value)
  const {
    settings,
    secrets,
    hasPendingSessionCleanup,
    isReady,
    isSaving,
    loadState,
    save,
    reload,
  } = useAiSettingsPersistence({
    status,
    getPendingProviderTest,
    onReload: resetEditor,
  })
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

  const { pending, modelsByProviderId, testProvider } = useProviderTest({
    save,
    status: probeStatus,
    isCurrent: provider => settings.value.providers.includes(provider),
    getPrompt,
    getCount,
  })

  // A new save, reload or editor action supersedes the previous test response.
  watch(
    [isSaving, loadState, status],
    () => {
      probeStatus.value = ''
    },
    { flush: 'sync' },
  )

  // Model discovery belongs to one endpoint and protocol, even after the request settles.
  watch(
    () =>
      settings.value.providers.map(({ id, url, protocol }) => ({
        id,
        url,
        protocol,
      })),
    (current, previous) => {
      const providers = new Map(current.map(item => [item.id, item]))

      for (const old of previous) {
        const next = providers.get(old.id)

        if (!next || next.url !== old.url || next.protocol !== old.protocol) {
          delete modelsByProviderId[old.id]
        }
      }
    },
    { flush: 'sync' },
  )
  /**
   * Sample for previewing and testing the selected prompt.
   */
  const sample = ref('Hello!')
  /**
   * Test custom post and language placeholders without retrieving any live data.
   */
  const samplePost = ref('')

  /**
   * Per-connection reveal state, never persisted.
   */
  const revealed = reactive<Record<string, boolean>>({})

  /**
   * @returns Active probe at save time.
   */
  function getPendingProviderTest() {
    return pending.value
  }

  /**
   * Drop transient UI state only after loading a complete snapshot.
   * @param counters - Usage recorded for the loaded revision.
   */
  function resetEditor(counters: AiUsage) {
    account.value = ''
    usage.value = counters

    for (const key of Object.keys(revealed)) {
      delete revealed[key]
    }

    for (const key of Object.keys(modelsByProviderId)) {
      delete modelsByProviderId[key]
    }
  }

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
   * Remove stored consent for the selected connection.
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
    delete modelsByProviderId[provider.id]
    secrets[provider.id] = {
      key: '',
      headers: '',
      params: '',
      url: provider.url,
    }
  }

  /**
   * Drop transient secrets immediately. The committed settings retain IDs for storage cleanup.
   * @param provider - Connection removed from this draft.
   */
  function removeProvider(provider: Provider) {
    const index = settings.value.providers.findIndex(
      item => item.id === provider.id,
    )

    if (index === -1) {
      return
    }

    settings.value.providers.splice(index, 1)
    delete secrets[provider.id]
    delete revealed[provider.id]
    delete modelsByProviderId[provider.id]
    probeStatus.value = ''
  }

  browser.storage.onChanged.addListener(handleUsage)
  onScopeDispose(() => {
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
    status: feedback,
    hasPendingSessionCleanup,
    pending,
    modelsByProviderId,
    testProvider,
    sample,
    samplePost,
    isReady,
    isSaving,
    loadState,
    revealed,
    selectedModel,
    prompt,
    clearConsent,
    clearData,
    testTemplate,
    addProvider,
    removeProvider,
    resetCredentials,
    save,
    reload,
  }
}
