import { computed, onScopeDispose, reactive, ref, toRaw, watch } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { label } from '../client'
import { createSettings } from '../utils/model'
import { validateSettingsDraft } from '../utils/settingsDraft'
import { readAiSnapshot, saveAiSettings } from '../utils/storage'
import type { Ref } from 'vue'
import type { AiUsage, Credentials, Provider } from '../types'

/**
 * Editor state shared across saved drafts and transient provider probes.
 */
interface UseAiSettingsPersistenceOptions {
  /**
   * Publish validation and storage feedback.
   */
  status: Ref<string>
  /**
   * Active probe, read only when handling a user action.
   */
  getPendingProviderTest: () => AbortController | undefined
  /**
   * Reset transient fields after all credential reads succeed.
   */
  onReload: (usage: AiUsage) => void
}

/**
 * Serialize permission prompts, draft commits and full reloads.
 * @param options - Probe state and editor callbacks.
 * @returns Current draft, load status and guarded actions.
 */
export function useAiSettingsPersistence(
  options: UseAiSettingsPersistenceOptions,
) {
  const { status, getPendingProviderTest, onReload } = options
  /**
   * Editable options draft, committed explicitly.
   */
  const settings = ref(createSettings())
  /**
   * Empty for configurations saved before revision tracking.
   */
  const revision = ref('')
  /**
   * Prevent overlapping writes and reloads across both settings and provider tests.
   */
  const isSaving = ref(false)
  // Keep cleanup feedback visible across probe results and validation failures.
  const hasPendingSessionCleanup = ref(false)
  let isLoading = false
  let isDisposed = false
  // Compare edits before permission approval and after the serialized storage write.
  let draftVersion = 0
  /**
   * Credentials are never serialized with writing preferences.
   */
  const secrets = reactive<Record<string, Credentials>>({})

  /**
   * Wait for credentials before allowing changes.
   */
  const loadState = ref<'loading' | 'ready' | 'error'>('loading')
  const isReady = computed(() => loadState.value === 'ready')

  onScopeDispose(() => {
    isDisposed = true
  })

  /**
   * Request host access directly from a save gesture, then reconcile both stores.
   * @param provider - Optional connection to authorize for a test.
   */
  async function save(provider?: Provider) {
    if (
      !isReady.value
      || isSaving.value
      || isDisposed
      || (!provider && getPendingProviderTest())
    ) {
      return false
    }

    isSaving.value = true
    // Track out-of-form edits only during a write, avoiding deep traversal on every keystroke.
    const stopTracking = watch(
      [settings, secrets],
      () => {
        draftVersion++
      },
      { deep: true, flush: 'sync' },
    )

    status.value = ''

    try {
      const validation = validateSettingsDraft(
        settings.value,
        secrets,
        provider,
      )

      if (validation.error) {
        status.value = label(validation.error)

        return false
      }

      const { permissions } = validation
      // Persist exactly the draft validated before the permission prompt.
      const snapshot = structuredClone(toRaw(settings.value))
      const credentials = structuredClone(toRaw(secrets))
      const expectedRevision = revision.value
      const version = draftVersion

      if (
        permissions.length
        && !(await browser.permissions.request({
          ...permissions[0],
          origins: [...new Set(permissions.flatMap(p => p.origins))],
        }))
      ) {
        throw new Error('permission')
      }

      if (
        isDisposed
        || version !== draftVersion
        || getPendingProviderTest()?.signal.aborted
      ) {
        status.value = label('settingsChanged')

        return false
      }

      const result = await saveAiSettings(
        snapshot,
        credentials,
        expectedRevision,
      )

      if (!result) {
        status.value = label('settingsChanged')

        return false
      }

      revision.value = result.revision
      hasPendingSessionCleanup.value = result.hasPendingSessionCleanup

      if (isDisposed || version !== draftVersion) {
        status.value = label('settingsChanged')

        return false
      }

      for (const provider of snapshot.providers) {
        const secret = secrets[provider.id]

        // A credential entered during the permission prompt belongs to the next save.
        if (
          provider.storage === 'none'
          && secret
          && secret.key === credentials[provider.id]?.key
          && secret.url === provider.url
        ) {
          secret.key = ''
        }
      }

      status.value = result.hasPendingSessionCleanup ? '' : label('saved')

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
    } finally {
      stopTracking()
      isSaving.value = false
    }
  }

  /**
   * Reload all fields together so canceled secret edits cannot leak into a later save.
   */
  async function reload() {
    if (isSaving.value || isLoading || getPendingProviderTest() || isDisposed) {
      return
    }

    isLoading = true
    loadState.value = 'loading'
    status.value = ''

    try {
      const {
        draft,
        credentials,
        counters,
        revision: storedRevision,
        hasPendingSessionCleanup: cleanupPending,
      } = await readAiSnapshot()

      if (isDisposed) {
        return
      }

      // Publish only complete snapshots so a failed credential read cannot erase saved keys.
      onReload(counters)

      for (const key of Object.keys(secrets)) {
        delete secrets[key]
      }

      hasPendingSessionCleanup.value = cleanupPending

      revision.value = storedRevision
      settings.value = draft

      Object.assign(secrets, credentials)
      loadState.value = 'ready'
    } catch {
      loadState.value = 'error'
    } finally {
      isLoading = false
    }
  }

  return {
    settings,
    secrets,
    hasPendingSessionCleanup,
    isReady,
    isSaving,
    loadState,
    save,
    reload,
  }
}
