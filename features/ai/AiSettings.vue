<script lang="ts" setup>
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { Textarea } from '~/components/ui/textarea'
import { activeLocale } from '~/utils/language'
import { getShortcut } from './actions'
import { label, languageName, runRequest } from './client'
import {
  buildPrompt,
  createProvider,
  createSettings,
  createUsage,
  DEFAULT_TEMPLATE,
  detectLanguage,
  getModels,
  getPermissions,
  PRESETS,
  REGIONS,
  resolveSettings,
  SYSTEM_PROMPT,
} from './model'
import Personalization from './Personalization.vue'
import PreferenceGroup from './PreferenceGroup.vue'
import ShortcutFields from './ShortcutFields.vue'
import WritingFields from './WritingFields.vue'
import type { Provider } from './model'

/**
 * Keep the privacy panel accessible from the first-use prompt.
 */
const privacyRef = useTemplateRef('privacyRef')

/**
 * Editable options draft, committed explicitly.
 */
const settings = ref(createSettings())
/**
 * Credentials are never serialized with writing preferences.
 */
const secrets = reactive<
  Record<string, { key: string; headers: string; params: string; url: string }>
>({})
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
const ready = ref(false)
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
    targetLanguage:
      prefs.value.language === 'auto'
        ? detectLanguage(samplePost.value) || prefs.value.fallback
        : prefs.value.language,
    post: samplePost.value,
    postLanguage: samplePost.value ? detectLanguage(samplePost.value) : '',
    conversation: [],
    quotedPost: '',
    profile:
      settings.value.profiles.find(p => p.name === prefs.value.profile)?.text
      || '',
    instruction: '',
    task: 'rewrite',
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
  await browser.storage.local.remove(['aiUsage', 'aiRecent'])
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
      ...(aiUsage.newValue as ReturnType<typeof createUsage>),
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

    for (const [id, s] of Object.entries(secrets)) {
      const key = `aiSecret:${id}`
      const p = settings.value.providers.find(item => item.id === id)

      if (!p) {
        await browser.storage.local.remove(`aiConsent:${id}`)
      }

      if (p && p.storage === 'none') {
        s.key = ''
      }

      for (const area of ['local', 'session'] as const) {
        if (p && (p.storage === 'local' ? 'local' : 'session') === area) {
          await browser.storage[area].set({
            [key]: { ...s, url: p.url, key: p.storage === 'none' ? '' : s.key },
          })
        } else {
          await browser.storage[area].remove(key)
        }
      }
    }

    await browser.storage.local.set({
      aiSettings: structuredClone(toRaw(settings.value)),
    })

    status.value = label('saved')

    return true
  } catch (error) {
    status.value = label(
      error instanceof SyntaxError
        ? 'params'
        : error instanceof Error
            && ['address', 'permission', 'params'].includes(error.message)
          ? error.message
          : 'permission',
    )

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
      prompt: prompt.value,
      count: 1,
    }

    if (probe) {
      await runRequest({ ...request, action: 'probe' }, controller.signal)
      status.value = label('connected')
    } else if (model) {
      const result = await runRequest<{ text: string }[]>(
        { ...request, action: 'test' },
        controller.signal,
      )

      status.value = result[0]?.text || label('empty')
    } else {
      const result = await runRequest<string[]>(
        { ...request, action: 'models' },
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
  ready.value = false
  account.value = ''
  status.value = ''

  for (const key of Object.keys(secrets)) {
    delete secrets[key]
    delete revealed[key]
    delete choices[key]
  }

  const { aiSettings, aiUsage } = await browser.storage.local.get([
    'aiSettings',
    'aiUsage',
  ])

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

  ready.value = true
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
    v-if="ready"
    class="ai-options grid grid-cols-1 gap-4.5 wrap-anywhere text-sm"
  >
    <header class="flex items-center justify-between gap-2">
      <h2 class="text-xl font-semibold">{{ label('title') }}</h2>
      <div class="flex items-center gap-1 text-muted-foreground">
        <label for="ai-enabled">{{
          label(settings.enabled ? 'on' : 'off')
        }}</label>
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
        <select
          v-model="preset"
          :aria-label="label('providers')"
          class="h-9 bg-background!"
        >
          <option
            v-for="([name], index) in PRESETS"
            :key="name"
            :value="index"
          >
            {{ name === 'Custom' ? label('custom') : name }}
          </option>
        </select>
        <Button @click="addProvider">{{ label('addProvider') }}</Button>
      </div>
      <details
        v-for="(p, i) in settings.providers"
        :key="p.id"
        open
      >
        <summary>{{ p.name }} · {{ p.models.length }} · {{ p.url }}</summary>
        <div class="row">
          <label
            ><input
              v-model="p.enabled"
              type="checkbox"
            />
            {{ label('enabled') }}</label
          ><Button
            @click="settings.providers.splice(i, 1)"
            variant="outline"
            >{{ label('remove') }}</Button
          >
        </div>
        <div class="ai-fields">
          <label>{{ label('name') }}<Input v-model="p.name" /></label>
          <label
            >API<select v-model="p.protocol">
              <option
                v-for="s in PROTOCOLS"
                :key="s"
              >
                {{ s }}
              </option>
            </select></label
          >
        </div>
        <label
          >API Base URL<Input
            @input="resetCredentials(p)"
            v-model.trim="p.url"
        /></label>
        <label
          >API Key<select v-model="p.storage">
            <option
              v-for="s in STORAGE_MODES"
              :key="s"
              :value="s"
            >
              {{ label(s) }}
            </option>
          </select>
          <Input
            v-model="secrets[p.id]!.key"
            v-if="p.storage !== 'none'"
            :type="revealed[p.id] ? 'text' : 'password'"
            autocomplete="new-password"
        /></label>
        <label v-if="p.storage !== 'none'"
          ><input
            v-model="revealed[p.id]"
            type="checkbox"
          />
          {{ label('showKey') }}</label
        >
        <details>
          <summary>{{ label('advanced') }}</summary>
          <div class="ai-fields">
            <label
              >Temperature<Input
                v-model="p.temperature"
                inputmode="decimal"
            /></label>
            <label
              >Max tokens<Input
                v-model="p.tokens"
                inputmode="numeric"
            /></label>
            <label
              >{{ label('timeout')
              }}<input
                v-model.number="p.timeout"
                type="number"
                min="1"
                max="600"
            /></label>
            <label
              >{{ label('backup')
              }}<select v-model="p.backup">
                <option value="">—</option>
                <option
                  v-for="m in p.models"
                  :key="m.id"
                  :disabled="m.hidden"
                  :value="m.id"
                >
                  {{ m.name || m.id }}
                </option>
              </select></label
            >
            <small>{{ label('omit') }}</small>
            <label
              ><input
                v-model="p.stream"
                type="checkbox"
              />
              {{ label('stream') }}</label
            >
            <label
              ><input
                v-model="p.retry"
                type="checkbox"
              />
              {{ label('retry') }}</label
            >
          </div>
          <label>{{ label('path') }}<Input v-model="p.path" /></label>
          <label
            >{{ label('headers')
            }}<Input
              v-model="secrets[p.id]!.headers"
              type="password"
          /></label>
          <label
            >{{ label('params') }}<Textarea v-model="secrets[p.id]!.params"
          /></label>
        </details>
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
            >+ Model ID</Button
          >
        </div>
        <select
          @change="
            p.models.push({
              id: ($event.target as HTMLSelectElement).value,
              name: '',
              favorite: false,
              hidden: false,
            })
          "
          v-if="choices[p.id]?.length"
          :aria-label="label('add')"
        >
          <option
            disabled
            selected
          >
            {{ label('add') }}
          </option>
          <option
            v-for="id in choices[p.id]"
            :key="id"
            :disabled="p.models.some(m => m.id === id)"
          >
            {{ id }}
          </option>
        </select>
        <div
          v-for="(m, j) in p.models"
          :key="j"
          class="my-3 grid gap-2 rounded-md bg-muted/40 p-2"
        >
          <div class="ai-fields">
            <Input
              v-model.trim="m.id"
              placeholder="Model ID"
            /><Input
              v-model="m.name"
              :placeholder="label('name')"
            />
          </div>
          <div class="row">
            <label
              ><input
                v-model="m.favorite"
                type="checkbox"
              />
              {{ label('favorite') }}</label
            >
            <label
              ><input
                v-model="m.hidden"
                type="checkbox"
              />
              {{ label('hidden') }}</label
            >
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
      </details>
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
          <select v-model="account">
            <option value="">{{ label('general') }}</option>
            <option
              v-for="a in settings.accounts"
              :key="a.account"
            >
              {{ a.account }}
            </option>
          </select>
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
        <datalist id="ai-regions">
          <option
            v-for="code in regionOptions"
            :key="code"
            :value="code"
          />
        </datalist>
        <WritingFields
          v-model="prefs"
          :settings
          section="language"
        />
        <div class="ai-fields">
          <label
            >{{ label('fallback') }}<Input v-model="prefs.fallback"
          /></label>
          <label
            >{{ label('meaning')
            }}<Input
              v-model="prefs.meaning"
              :placeholder="activeLocale"
          /></label>
          <label
            >{{ label('region')
            }}<Input
              v-model="prefs.region"
              list="ai-regions"
              placeholder="en-US, en-GB, 敬語…"
          /></label>
        </div>
        <details>
          <summary>{{ label('region') }}</summary>
          <div class="ai-fields">
            <label
              v-for="(variants, code) in REGIONS"
              :key="code"
            >
              {{ languageName(code) }}
              <select v-model="prefs.regions[code]">
                <option value="">{{ label('preserve') }}</option>
                <option
                  v-for="variant in variants"
                  :key="variant"
                  :value="variant"
                >
                  {{ languageName(variant) }}
                </option>
              </select>
            </label>
          </div>
        </details>
        <Personalization v-model="prefs" />
        <details>
          <summary>{{ label('style') }}</summary>
          <div class="ai-fields">
            <label>{{ label('length') }}<Input v-model="prefs.length" /></label>
            <label
              >{{ label('formality') }} {{ prefs.formality
              }}<input
                v-model.number="prefs.formality"
                type="range"
                min="1"
                max="5"
            /></label>
            <label
              v-for="s in TEXT_RULES"
              :key="s"
              >{{ s === 'emoji' ? 'Emoji' : label(s)
              }}<select v-model="prefs[s]">
                <option
                  v-for="level in LEVELS"
                  :key="level"
                  :value="level"
                >
                  {{ label(level) }}
                </option>
              </select></label
            >
            <label
              v-for="s in FLAGS"
              :key="s"
              ><input
                v-model="prefs[s]"
                type="checkbox"
              />
              {{ label(s) }}</label
            >
          </div>
        </details>
        <label
          >{{ label('instruction') }}<Textarea v-model="prefs.instruction"
        /></label>
        <label
          >{{ label('glossary') }}<Textarea v-model="prefs.glossary"
        /></label>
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
        <label
          ><input
            v-model="prefs.quick"
            type="checkbox"
          />
          {{ label('quick') }}</label
        >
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
          >{{ label('restore') }}</Button
        >
        <label>{{ label('preview') }}<Input v-model="sample" /></label>
        <label>{{ label('post') }}<Textarea v-model="samplePost" /></label>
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
          <label
            ><input
              v-model="settings.confirmEach"
              type="checkbox"
            />
            {{ label('confirmEach') }}</label
          >
          <label
            ><input
              v-model="prefs.rememberLanguages"
              type="checkbox"
            />
            {{ label('remember') }}</label
          >
          <label
            ><input
              v-model="settings.trackUsage"
              type="checkbox"
            />
            {{ label('track') }}</label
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
details {
  min-width: 0;
  border: 1px solid var(--xtk-line, var(--xtk-default-line));
  border-radius: 12px;
  padding: 16px;
  display: grid;
  gap: 12px;
}
details {
  margin-top: 10px;
}
details > * + * {
  margin-top: 12px;
}
legend {
  padding: 0 6px;
}
.row :deep(button) {
  max-width: 100%;
  height: auto;
  white-space: normal;
}
legend,
summary {
  font-weight: 600;
  cursor: pointer;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.row select {
  flex: 1 1 145px;
}
.ai-options :deep(.ai-fields) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
  gap: 12px;
}
.ai-options :deep(label) {
  display: block;
  min-width: 0;
  line-height: 1.8;
}
.ai-options :deep(select),
.ai-options :deep(input:not([type='checkbox'])) {
  background: var(--xtk-input, var(--xtk-default-input));
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--xtk-line, var(--xtk-default-line));
  border-radius: 8px;
  padding: 6px 9px;
}
.ai-options :deep(select),
.ai-options :deep(input[type='search']) {
  width: 100%;
}
pre,
output {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
