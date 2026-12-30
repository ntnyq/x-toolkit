<script lang="ts" setup>
import { i18n } from '#i18n'
import { browser } from '#imports'
import LabeledField from '~/components/shared/LabeledField.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import {
  Combobox,
  ComboboxAnchor,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxViewport,
} from '~/components/ui/combobox'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { Slider } from '~/components/ui/slider'
import { Switch } from '~/components/ui/switch'
import { Textarea } from '~/components/ui/textarea'
import { activeLocale } from '~/utils/language'
import { label, languageName, runRequest } from '../client'
import { AI_ACTIONS, AI_MESSAGES } from '../constants/messages'
import { ASSISTANT_MODES } from '../constants/modes'
import { PRESETS } from '../constants/presets'
import { DEFAULT_TEMPLATE, SYSTEM_PROMPT } from '../constants/prompts'
import { REGIONS } from '../constants/regions'
import { getShortcut } from '../utils/actions'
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
import { saveAiSettings } from '../utils/storage'
import AiSelect from './AiSelect.vue'
import Personalization from './Personalization.vue'
import PreferenceGroup from './PreferenceGroup.vue'
import ShortcutFields from './ShortcutFields.vue'
import WritingFields from './WritingFields.vue'
import type { AiUsage, Credentials, Provider } from '../types'

/**
 * Keep the privacy panel accessible from the first-use prompt.
 */
const privacyRef = useTemplateRef('privacyRef')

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
/**
 * Selected account, with the empty string targeting global defaults.
 */
const account = ref('')
/**
 * Pending account handle.
 */
const handle = ref('')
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
/**
 * Optional generated model choices.
 */
const choices = reactive<Record<string, string[]>>({})
/**
 * Sample for previewing and testing the selected prompt.
 */
const sample = ref('Hello!')
/**
 * Test custom post and language placeholders without retrieving any live data.
 */
const samplePost = ref('')

/**
 * Pending model probe, aborted on navigation.
 */
const pending = shallowRef<AbortController>()
/**
 * Wait for credentials before allowing changes.
 */
const isReady = ref(false)
/**
 * Per-connection reveal state, never persisted.
 */
const revealed = reactive<Record<string, boolean>>({})

/**
 * Active account preferences.
 */
const prefs = computed(
  () =>
    settings.value.accounts.find(a => a.account === account.value)?.preferences
    ?? settings.value.defaults,
)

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
 * Open the privacy group before scrolling to the consent controls.
 */
const isPrivacyRequested = new URLSearchParams(location.search).has('privacy')

/**
 * Supported API dialects.
 */
const PROTOCOLS = ['OpenAI', 'Anthropic', 'Gemini', 'Azure OpenAI']
/**
 * Credential locations.
 */
const STORAGE_MODES = ['session', 'local', 'none']
/**
 * Expression rules with selectable levels.
 */
const TEXT_RULES = ['emoji', 'slang', 'abbreviations'] as const
/**
 * Language variants may also be entered as free text.
 */
const regionOptions = Object.values(REGIONS).flat()
/**
 * Optional wording controls, independent of the overall style.
 */
const LEVELS = ['preserve', 'avoid', 'moderate', 'natural']
/**
 * Optional output constraints.
 */
const FLAGS = [
  'terms',
  'lines',
  'restrained',
  'noDash',
  'noIntro',
  'lowercase',
] as const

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
  secrets[provider.id] = { key: '', headers: '', params: '', url: provider.url }
}

/**
 * Avoid reusing credentials after changing the service destination.
 * @param provider - Connection being edited.
 */
function resetCredentials(provider: Provider) {
  delete choices[provider.id]
  secrets[provider.id] = { key: '', headers: '', params: '', url: provider.url }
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
 * Probe a saved endpoint without using any live X text.
 * @param provider - Selected connection.
 * @param model - Model to test, omitted to enumerate models.
 * @param probe - Check reachability independently of model listing support.
 */
async function testProvider(provider: Provider, model?: string, probe = false) {
  if (!(await save(provider))) {
    return
  }

  const controller = new AbortController()

  pending.value = controller
  status.value = '…'

  try {
    const request = {
      model: model || '',
      provider: provider.id,
      destination: provider.url,
      prompt: model ? prompt.value : '',
      count: model ? prefs.value.count : 1,
    }

    if (probe) {
      await runRequest(
        { ...request, action: AI_ACTIONS.probe },
        controller.signal,
      )
      status.value = label('connected')
    } else if (model) {
      const result = await runRequest<{ text: string }[]>(
        { ...request, action: AI_ACTIONS.test },
        controller.signal,
      )

      status.value =
        result.map(item => item.text).join('\n\n') || label('empty')
    } else {
      const result = await runRequest<string[]>(
        { ...request, action: AI_ACTIONS.models },
        controller.signal,
      )

      choices[provider.id] = result
      status.value = String(result.length)
    }
  } catch (error) {
    status.value = label(error instanceof Error ? error.message : 'network')
  } finally {
    pending.value = undefined
  }
}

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

  const { aiSettings, aiUsage, aiRevision } = await browser.storage.local.get([
    'aiSettings',
    'aiUsage',
    'aiRevision',
  ])

  revision.value = typeof aiRevision === 'string' ? aiRevision : ''
  settings.value = resolveSettings(aiSettings as typeof settings.value)

  usage.value = { ...createUsage(), ...(aiUsage as typeof usage.value) }

  for (const p of settings.value.providers) {
    const key = `aiSecret:${p.id}`
    const area =
      p.storage === 'local' ? browser.storage.local : browser.storage.session

    secrets[p.id] = ((await area.get(key))[
      key
    ] as (typeof secrets)[string]) ?? {
      key: '',
      headers: '',
      params: '',
      url: p.url,
    }
  }

  isReady.value = true
}

onMounted(async () => {
  browser.storage.onChanged.addListener(handleUsage)
  await reload()

  if (isPrivacyRequested) {
    await nextTick()
    privacyRef.value?.scrollIntoView()
  }
})
onUnmounted(() => {
  browser.storage.onChanged.removeListener(handleUsage)
  pending.value?.abort()
})
</script>

<template>
  <section
    v-if="isReady"
    class="ai-options grid grid-cols-1 gap-4.5 wrap-anywhere text-sm"
  >
    <header class="flex items-center justify-between gap-2">
      <h2 class="text-xl font-semibold">{{ label('title') }}</h2>
      <div class="flex items-center gap-1 text-muted-foreground">
        <Label for="ai-enabled">{{
          label(settings.enabled ? 'on' : 'off')
        }}</Label>
        <Switch
          v-model="settings.enabled"
          :aria-label="label('title')"
          id="ai-enabled"
          class="h-5 w-8.5 data-[state=unchecked]:bg-[#bcc7cf] dark:data-[state=unchecked]:bg-muted-foreground"
        />
      </div>
    </header>
    <p class="text-muted-foreground">{{ label('disclosure') }}</p>
    <div
      class="grid min-w-0 grid-cols-1 gap-4 rounded-xl border border-[light-dark(#bdd9ef,#164263)] bg-[light-dark(#f4f9fe,#0b1c2a)] p-4 sm:px-6 sm:py-5.5"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-[17px] font-semibold">{{ label('connection') }}</h3>
        <span
          class="text-[13px] text-highlight-foreground"
          role="status"
          >{{
            selectedModel?.label
            || label(settings.providers.length ? 'model' : 'noModel')
          }}</span
        >
      </div>
      <p
        v-if="!selectedModel"
        class="text-muted-foreground"
      >
        {{ label('setupHint') }}
      </p>
      <div class="row">
        <AiSelect
          v-model="preset"
          :label="label('providers')"
          :options="
            PRESETS.map(([name], value) => ({
              value,
              label: name === 'Custom' ? label('custom') : name,
            }))
          "
          class="flex-1 basis-36"
        />
        <Button @click="addProvider">{{ label('addProvider') }}</Button>
      </div>
      <CollapsibleSection
        v-for="(p, i) in settings.providers"
        :key="p.id"
        default-open
      >
        <template #title
          >{{ p.name }} · {{ p.models.length }} · {{ p.url }}</template
        >
        <div class="row">
          <Label><Checkbox v-model="p.enabled" /> {{ label('enabled') }}</Label
          ><Button
            @click="settings.providers.splice(i, 1)"
            variant="outline"
            >{{ label('remove') }}</Button
          >
        </div>
        <div class="ai-fields">
          <LabeledField
            v-slot="{ id }"
            :label="label('name')"
            ><Input
              v-model="p.name"
              :id
          /></LabeledField>
          <Label
            >API<AiSelect
              v-model="p.protocol"
              :options="PROTOCOLS.map(value => ({ value, label: value }))"
              label="API"
          /></Label>
        </div>
        <LabeledField
          v-slot="{ id }"
          :label="label('apiBaseUrl')"
          ><Input
            @input="resetCredentials(p)"
            v-model.trim="p.url"
            :id
        /></LabeledField>
        <LabeledField
          v-slot="{ id }"
          :label="label('apiKey')"
        >
          <AiSelect
            v-model="p.storage"
            :options="
              STORAGE_MODES.map(value => ({ value, label: label(value) }))
            "
            :label="label('apiKey')"
            :id="p.storage === 'none' ? id : undefined"
          />
          <Input
            v-model="secrets[p.id]!.key"
            v-if="p.storage !== 'none'"
            :type="revealed[p.id] ? 'text' : 'password'"
            :id
            autocomplete="new-password"
          />
        </LabeledField>
        <Label v-if="p.storage !== 'none'"
          ><Checkbox v-model="revealed[p.id]" /> {{ label('showKey') }}</Label
        >
        <CollapsibleSection>
          <template #title>{{ label('advanced') }}</template>
          <div class="ai-fields">
            <LabeledField
              v-slot="{ id }"
              :label="label('temperature')"
              ><Input
                v-model="p.temperature"
                :id
                inputmode="decimal"
            /></LabeledField>
            <LabeledField
              v-slot="{ id }"
              :label="label('maxTokens')"
              ><Input
                v-model="p.tokens"
                :id
                inputmode="numeric"
            /></LabeledField>
            <LabeledField
              v-slot="{ id }"
              :label="label('timeout')"
              ><Input
                v-model.number="p.timeout"
                :id
                type="number"
                min="1"
                max="600"
            /></LabeledField>
            <Label
              >{{ label('backup')
              }}<AiSelect
                v-model="p.backup"
                :label="label('backup')"
                :options="[
                  { value: '', label: '—' },
                  ...p.models
                    .filter(m => m.id)
                    .map(m => ({
                      value: m.id,
                      label: m.name || m.id,
                      disabled: m.hidden,
                    })),
                ]"
            /></Label>
            <small>{{ label('omit') }}</small>
            <Label><Checkbox v-model="p.stream" /> {{ label('stream') }}</Label>
            <Label><Checkbox v-model="p.retry" /> {{ label('retry') }}</Label>
          </div>
          <LabeledField
            v-slot="{ id }"
            :label="label('path')"
            ><Input
              v-model="p.path"
              :id
          /></LabeledField>
          <LabeledField
            v-slot="{ id }"
            :label="label('headers')"
            ><Input
              v-model="secrets[p.id]!.headers"
              :id
              type="password"
          /></LabeledField>
          <LabeledField
            v-slot="{ id }"
            :label="label('params')"
            ><Textarea
              v-model="secrets[p.id]!.params"
              :id
          /></LabeledField>
        </CollapsibleSection>
        <div class="row">
          <Button
            @click="testProvider(p, undefined, true)"
            :disabled="!!pending"
            variant="outline"
            >{{ label('save') }} · {{ label('connectOnly') }}</Button
          >
          <Button
            @click="testProvider(p)"
            :disabled="!!pending"
            variant="outline"
            >{{ label('save') }} · {{ label('connect') }}</Button
          >
          <Button
            @click="
              p.models.push({
                id: '',
                name: '',
                favorite: false,
                hidden: false,
              })
            "
            variant="secondary"
            >+ {{ label('addModel') }}</Button
          >
        </div>
        <AiSelect
          @update:model-value="
            $event
            && p.models.push({
              id: $event,
              name: '',
              favorite: false,
              hidden: false,
            })
          "
          v-if="choices[p.id]?.length"
          :placeholder="label('add')"
          :label="label('add')"
          :options="
            (choices[p.id] || []).map(value => ({
              value,
              label: value,
              disabled: p.models.some(m => m.id === value),
            }))
          "
          model-value=""
        />
        <div
          v-for="(m, j) in p.models"
          :key="j"
          class="my-3 grid gap-2 rounded-md bg-muted/40 p-2"
        >
          <div class="ai-fields">
            <Input
              v-model.trim="m.id"
              :placeholder="label('modelId')"
            /><Input
              v-model="m.name"
              :placeholder="label('name')"
            />
          </div>
          <div class="row">
            <Label
              ><Checkbox v-model="m.favorite" /> {{ label('favorite') }}</Label
            >
            <Label><Checkbox v-model="m.hidden" /> {{ label('hidden') }}</Label>
            <Button
              @click="p.models.splice(j - 1, 0, ...p.models.splice(j, 1))"
              :disabled="!j"
              size="sm"
              variant="outline"
              >↑</Button
            >
            <Button
              @click="p.models.splice(j + 1, 0, ...p.models.splice(j, 1))"
              :disabled="j === p.models.length - 1"
              variant="outline"
              size="sm"
              >↓</Button
            >
            <Button
              @click="prefs.model = `${p.id}/${m.id}`"
              :disabled="!p.enabled || !m.id || m.hidden"
              :variant="
                prefs.model === `${p.id}/${m.id}` ? 'default' : 'outline'
              "
              size="sm"
              >{{ label('defaults') }}</Button
            >
            <Button
              @click="testProvider(p, m.id)"
              :disabled="!m.id || !!pending"
              size="sm"
              variant="outline"
              >{{ label('save') }} · {{ label('test') }}</Button
            >
            <Button
              @click="p.models.splice(j, 1)"
              size="sm"
              variant="ghost"
              >{{ label('remove') }}</Button
            >
          </div>
        </div>
      </CollapsibleSection>
    </div>
    <div>
      <h3 class="mt-2.5 mb-1.5 text-base font-semibold">
        {{ label('preferences') }}
      </h3>
      <PreferenceGroup
        :title="label('scope')"
        :summary="account ? `@${account}` : label('allAccounts')"
      >
        <div class="row">
          <AiSelect
            v-model="account"
            :label="label('scope')"
            :options="[
              { value: '', label: label('general') },
              ...settings.accounts.map(a => ({
                value: a.account,
                label: a.account,
              })),
            ]"
            class="flex-1 basis-36"
          />
          <Input
            v-model="handle"
            class="max-w-40"
            placeholder="@"
          /><Button
            @click="addAccount"
            variant="secondary"
            >{{ label('add') }}</Button
          >
          <Button
            @click="removeAccount"
            v-if="account"
            variant="ghost"
            >{{ label('remove') }}</Button
          >
        </div>
      </PreferenceGroup>
      <PreferenceGroup
        :title="label('writing')"
        :summary="
          i18n.t('ai.writingSummary', [
            languageName(prefs.language),
            label(prefs.style),
          ])
        "
      >
        <WritingFields
          v-model="prefs"
          :settings
          section="language"
        />
        <div class="ai-fields">
          <LabeledField
            v-slot="{ id }"
            :label="label('fallback')"
            ><Input
              v-model="prefs.fallback"
              :id
          /></LabeledField>
          <LabeledField
            v-slot="{ id }"
            :label="label('meaning')"
            ><Input
              v-model="prefs.meaning"
              :placeholder="activeLocale"
              :id
          /></LabeledField>
          <div>
            <Label for="ai-region">{{ label('region') }}</Label>
            <!-- The draft accepts free text as well as the suggested variants. -->
            <Combobox
              v-model="prefs.region"
              :reset-search-term-on-blur="false"
              :reset-search-term-on-select="false"
              :reset-model-value-on-clear="false"
              open-on-click
            >
              <ComboboxAnchor
                class="rounded-lg border border-input bg-background focus-within:ring-2 focus-within:ring-ring [&>div]:border-0"
              >
                <ComboboxInput
                  v-model="prefs.region"
                  :placeholder="label('regionHint')"
                  id="ai-region"
                />
              </ComboboxAnchor>
              <ComboboxList>
                <ComboboxViewport class="p-1">
                  <ComboboxItem
                    v-if="prefs.region && !regionOptions.includes(prefs.region)"
                    :key="prefs.region"
                    :value="prefs.region"
                    class="break-all"
                    >{{ prefs.region }}</ComboboxItem
                  >
                  <ComboboxItem
                    v-for="code in regionOptions"
                    :key="code"
                    :value="code"
                    >{{ code }}</ComboboxItem
                  >
                </ComboboxViewport>
              </ComboboxList>
            </Combobox>
          </div>
        </div>
        <CollapsibleSection>
          <template #title>{{ label('region') }}</template>
          <div class="ai-fields">
            <Label
              v-for="(variants, code) in REGIONS"
              :key="code"
            >
              {{ languageName(code) }}
              <AiSelect
                v-model="prefs.regions[code]"
                :label="languageName(code)"
                :options="[
                  { value: '', label: label('preserve') },
                  ...variants.map(value => ({
                    value,
                    label: languageName(value),
                  })),
                ]"
              />
            </Label>
          </div>
        </CollapsibleSection>
        <Personalization v-model="prefs" />
        <CollapsibleSection>
          <template #title>{{ label('style') }}</template>
          <div class="ai-fields">
            <LabeledField
              v-slot="{ id }"
              :label="label('length')"
              ><Input
                v-model="prefs.length"
                :id
            /></LabeledField>
            <Label
              >{{ label('formality') }} {{ prefs.formality
              }}<Slider
                @update:model-value="
                  prefs.formality = $event?.[0] ?? prefs.formality
                "
                :model-value="[prefs.formality]"
                :aria-label="label('formality')"
                :min="1"
                :max="5"
                class="mt-2"
            /></Label>
            <Label
              v-for="s in TEXT_RULES"
              :key="s"
              >{{ s === 'emoji' ? 'Emoji' : label(s)
              }}<AiSelect
                v-model="prefs[s]"
                :label="s === 'emoji' ? 'Emoji' : label(s)"
                :options="
                  LEVELS.map(value => ({ value, label: label(value) }))
                "
            /></Label>
            <Label
              v-for="s in FLAGS"
              :key="s"
              ><Checkbox v-model="prefs[s]" /> {{ label(s) }}</Label
            >
          </div>
        </CollapsibleSection>
        <LabeledField
          v-slot="{ id }"
          :label="label('instruction')"
          ><Textarea
            v-model="prefs.instruction"
            :id
        /></LabeledField>
        <LabeledField
          v-slot="{ id }"
          :label="label('glossary')"
          ><Textarea
            v-model="prefs.glossary"
            :id
        /></LabeledField>
        <fieldset>
          <legend>{{ label('profile') }}</legend>
          <div
            v-for="(p, i) in settings.profiles"
            :key="i"
          >
            <Input
              v-model="p.name"
              :placeholder="label('name')"
            /><Textarea v-model="p.text" /><Button
              @click="settings.profiles.splice(i, 1)"
              variant="ghost"
              >{{ label('remove') }}</Button
            >
          </div>
          <Button
            @click="settings.profiles.push({ name: '', text: '' })"
            variant="outline"
            >{{ label('add') }}</Button
          >
        </fieldset>
      </PreferenceGroup>
      <PreferenceGroup
        :title="label('generation')"
        :summary="
          i18n.t('ai.generationSummary', [
            label(prefs.context === 'post' ? 'postOnly' : prefs.context),
            prefs.count,
          ])
        "
      >
        <WritingFields
          v-model="prefs"
          :settings
          section="generation"
        />
        <Label><Checkbox v-model="prefs.quick" /> {{ label('quick') }}</Label>
      </PreferenceGroup>
      <PreferenceGroup
        :title="label('keysAndTemplate')"
        :summary="
          prefs.shortcuts
            ? i18n.t('ai.keySummary', [
                getShortcut(prefs, 'generate').replaceAll('+', ' + '),
              ])
            : label('keysOff')
        "
      >
        <ShortcutFields v-model="prefs" />
        <h4 class="font-semibold">{{ label('template') }}</h4>
        <p v-pre>
          {{input}} {{sourceLanguage}} {{targetLanguage}} {{post}}
          {{postLanguage}} {{conversation}} {{quotedPost}} {{style}} {{profile}}
          {{maxLength}} {{instruction}}
        </p>
        <Textarea v-model="prefs.template" /><Button
          @click="prefs.template = DEFAULT_TEMPLATE"
          variant="outline"
          >{{ label('reset') }}</Button
        >
        <LabeledField
          v-slot="{ id }"
          :label="label('preview')"
          ><Input
            v-model="sample"
            :id
        /></LabeledField>
        <LabeledField
          v-slot="{ id }"
          :label="label('post')"
          ><Textarea
            v-model="samplePost"
            :id
        /></LabeledField>
        <pre
          >{{ SYSTEM_PROMPT }}{{ '\n'
          }}{{ JSON.stringify(JSON.parse(prompt), null, 2) }}</pre>
        <Button
          @click="testTemplate"
          :disabled="!!pending"
          variant="outline"
          >{{ label('save') }} · {{ label('test') }}</Button
        >
      </PreferenceGroup>
      <div ref="privacyRef">
        <PreferenceGroup
          :title="label('privacyUsage')"
          :summary="label('privacySummary')"
          :default-open="isPrivacyRequested"
        >
          <p>{{ label('retention') }}</p>
          <Label
            ><Checkbox v-model="settings.confirmEach" />
            {{ label('confirmEach') }}</Label
          >
          <Label
            ><Checkbox v-model="prefs.rememberLanguages" />
            {{ label('remember') }}</Label
          >
          <Label
            ><Checkbox v-model="settings.trackUsage" />
            {{ label('track') }}</Label
          >
          <Button
            @click="clearConsent(provider)"
            v-for="provider in settings.providers"
            :key="provider.id"
            variant="outline"
            >{{ label('forget') }} · {{ provider.name }}</Button
          >
          <p>{{ label('usage') }} · {{ usage.calls }} / {{ usage.tokens }}</p>
          <div
            v-for="row in usage.models"
            :key="row.provider + row.model"
          >
            {{
              settings.providers.find(p => p.id === row.provider)?.name || '—'
            }}
            / {{ row.model }} · {{ row.calls }} / {{ row.tokens }}
          </div>
          <Button
            @click="clearData"
            variant="outline"
            >{{ label('clearData') }}</Button
          >
        </PreferenceGroup>
      </div>
    </div>
    <footer
      class="sticky bottom-0 flex items-center justify-end gap-3 border-t bg-background py-3"
    >
      <output class="max-h-32 overflow-auto">{{ status }}</output>
      <Button
        @click="reload"
        v-if="!pending"
        variant="ghost"
        >{{ label('cancel') }}</Button
      >
      <Button
        @click="pending.abort()"
        v-if="pending"
        >{{ label('cancel') }}</Button
      ><Button
        @click="save()"
        v-else
        >{{ label('save') }}</Button
      >
    </footer>
  </section>
</template>

<style scoped>
fieldset,
.ai-options :deep([data-slot='collapsible-section']) {
  min-width: 0;
  border: 1px solid var(--xtk-line, var(--xtk-default-line));
  border-radius: 12px;
  padding: 16px;
  display: grid;
  gap: 12px;
}
.ai-options :deep([data-slot='collapsible-section']) {
  margin-top: 10px;
}
.ai-options :deep([data-slot='collapsible-content'] > * + *) {
  margin-top: 12px;
}
legend {
  padding: 0 6px;
}
.row :deep([data-slot='button']) {
  max-width: 100%;
  height: auto;
  white-space: normal;
}
legend,
.ai-options :deep([data-slot='collapsible-trigger']) {
  font-weight: 600;
  cursor: pointer;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.ai-options :deep(.ai-fields) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
  gap: 12px;
}
.ai-options :deep(.ai-fields > div),
.ai-options :deep(label) {
  display: block;
  min-width: 0;
  line-height: 1.8;
}
.ai-options :deep(label:has(> [data-slot='checkbox'])) {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ai-options :deep([data-slot='input']) {
  background: var(--xtk-input, var(--xtk-default-input));
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--xtk-line, var(--xtk-default-line));
  border-radius: 8px;
  padding: 6px 9px;
}
.ai-options :deep(input[type='search']) {
  width: 100%;
}
pre,
output {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
