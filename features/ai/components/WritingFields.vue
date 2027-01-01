<script lang="ts" setup>
import LabeledField from '~/components/shared/LabeledField.vue'
import { Input } from '~/components/ui/input'
import { Textarea } from '~/components/ui/textarea'
import { findLanguages, label, languageName } from '../client'
import { CONTEXTS, STYLES } from '../constants/prompts'
import { getProviderIcons } from '../constants/providerIcons'
import { LANGUAGES, REGIONS } from '../constants/regions'
import { getModels, getRegion } from '../utils/model'
import AiSelect from './AiSelect.vue'
import type { Preferences, Settings } from '../types'

/**
 * Catalog and optional live language hints.
 */
const props = defineProps<{
  /**
   * Configured providers and profiles.
   */
  settings: Settings
  /**
   * Limit the options page to one group. The composer shows both by default.
   */
  section?: 'language' | 'generation'
  /**
   * Detected direct post language.
   */
  detected?: string
  /**
   * Recent manual language choices.
   */
  recent?: string[]
  /**
   * Hide reply-only controls when working with post text.
   */
  reading?: boolean
  /**
   * Effective language of the current task.
   */
  target?: string
}>()

/**
 * Editor-local settings or the selected account defaults.
 */
const prefs = defineModel<Preferences>({ required: true })

/**
 * Free-text search also permits languages outside the built-in list.
 */
const query = shallowRef('')
/**
 * Filter models by display name, provider or model ID.
 */
const search = shallowRef('')

/**
 * Active models matching the search string.
 */
const models = computed(() =>
  getModels(props.settings.providers).filter(m =>
    `${m.label} ${m.id}`.toLowerCase().includes(search.value.toLowerCase()),
  ),
)
/**
 * Preserve the user's ordering inside the two quick-access groups.
 */
const groups = computed(() => ({
  recent: props.recent || [],
  favorite: prefs.value.favorites.split(/[,，\s]+/),
}))
/**
 * Apply the same filter to all groups, including manual targets.
 */
const languages = computed(() =>
  findLanguages(query.value, [
    ...LANGUAGES,
    ...groups.value.recent,
    ...groups.value.favorite,
  ]),
)
/**
 * Keep a single entry per language across custom, recent and favorite groups.
 */
const languageOptions = computed(() => {
  const options: { value: string; label: string; group?: string }[] = [
    {
      value: 'auto',
      label: `${label(props.reading ? 'meaning' : 'auto')} · ${props.reading ? props.target : props.detected || prefs.value.fallback}`,
    },
  ]

  if (!props.reading) {
    options.push({ value: 'keep', label: label('keep') })
  }

  const seen = new Set(options.map(item => item.value))
  const custom = query.value.trim()

  if (
    custom
    && !seen.has(custom)
    && !languages.value.some(
      code => code.toLowerCase() === custom.toLowerCase(),
    )
  ) {
    seen.add(custom)
    options.push({ value: custom, label: `${label('custom')} · ${custom}` })
  }

  for (const [key, codes] of Object.entries(groups.value)) {
    for (const code of codes) {
      if (languages.value.includes(code) && !seen.has(code)) {
        seen.add(code)
        options.push({
          value: code,
          label: languageName(code),
          group: label(key),
        })
      }
    }
  }

  for (const code of languages.value) {
    if (!seen.has(code)) {
      options.push({ value: code, label: `${languageName(code)} · ${code}` })
    }
  }

  const current = prefs.value.language

  if (current && !seen.has(current) && !languages.value.includes(current)) {
    options.push({ value: current, label: languageName(current) })
  }

  return options
})

/**
 * Share each connection's logo across its models and selected value.
 */
const iconByProviderId = computed(() =>
  getProviderIcons(props.settings.providers),
)

/**
 * Preserve the selected model label while filtering the provider catalog.
 */
const modelOptions = computed(() => {
  const all = getModels(props.settings.providers)
  const options = models.value.map(item => ({
    value: item.key,
    icon: iconByProviderId.value.get(item.provider.id),
    label: (item.favorite ? '★ ' : '') + item.label,
    menuLabel: item.name,
    group: item.favorite ? label('favorite') : item.provider.name,
  }))
  const current = all.find(item => item.key === prefs.value.model)

  if (current && !models.value.some(item => item.key === current.key)) {
    options.unshift({
      value: current.key,
      icon: iconByProviderId.value.get(current.provider.id),
      label: current.label,
      menuLabel: current.name,
      group: '',
    })
  }

  return [
    {
      value: '',
      icon: all[0] && iconByProviderId.value.get(all[0].provider.id),
      label: `${label('firstModel')} · ${all[0]?.label || label('providers')}`,
      menuLabel: all[0] && `${label('firstModel')} · ${all[0].name}`,
    },
    ...options,
  ]
})
/**
 * Regional defaults are kept per language, even after switching targets.
 */
const base = computed(() =>
  (props.target || prefs.value.language).split('-')[0]!.toLowerCase(),
)
/**
 * Region and register options for the languages with distinct defaults.
 */
const variants = computed(() => REGIONS[base.value])

/**
 * Commit a matching native name or a free-form target after IME completion.
 * @param event - Language search key event.
 */
function selectLanguage(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
    return
  }

  event.preventDefault()

  if (query.value.trim()) {
    prefs.value.language = languages.value[0] || query.value.trim()
  }
}
</script>

<template>
  <div class="ai-fields">
    <div v-if="section !== 'generation'">
      {{ label('language') }}
      <Input
        @keydown.enter="selectLanguage"
        v-model="query"
        :aria-label="label('search')"
        :placeholder="label('search')"
        type="search"
      />
      <AiSelect
        v-model="prefs.language"
        :label="label('language')"
        :options="languageOptions"
      />
    </div>
    <div v-if="section !== 'language'">
      {{ label('model') }}
      <Input
        v-model="search"
        v-if="getModels(settings.providers).length > 1"
        :aria-label="label('providers')"
        :placeholder="label('providers')"
        type="search"
      />
      <AiSelect
        v-model="prefs.model"
        :label="label('model')"
        :options="modelOptions"
      />
    </div>
    <div v-if="section !== 'generation'">
      {{ label('style') }}
      <AiSelect
        v-model="prefs.style"
        :label="label('style')"
        :options="STYLES.map(value => ({ value, label: label(value) }))"
      />
    </div>
    <div v-if="!reading && section !== 'language'">
      {{ label('context') }}
      <AiSelect
        v-model="prefs.context"
        :label="label('context')"
        :options="CONTEXTS.map(value => ({ value, label: label(value) }))"
      />
    </div>
    <div v-if="section !== 'language'">
      {{ label('count') }}
      <AiSelect
        v-model="prefs.count"
        :label="label('count')"
        :options="[1, 2, 3].map(value => ({ value, label: String(value) }))"
      />
    </div>
    <div v-if="section !== 'generation'">
      {{ label('profile') }}
      <AiSelect
        v-model="prefs.profile"
        :label="label('profile')"
        :options="[
          { value: '', label: '—' },
          ...settings.profiles.map(p => ({ value: p.name, label: p.name })),
        ]"
      />
    </div>
    <div v-if="target && variants && !target.includes('-')">
      {{ label('region') }}
      <AiSelect
        @update:model-value="prefs.regions[base] = $event || ''"
        :model-value="getRegion(prefs, target)"
        :label="label('region')"
        :options="[
          { value: '', label: label('neutral') },
          ...variants.map(value => ({ value, label: languageName(value) })),
        ]"
      />
    </div>
    <LabeledField
      v-if="section !== 'generation' && prefs.style === 'custom'"
      v-slot="{ id }"
      :label="label('custom')"
      ><Textarea
        v-model="prefs.customStyle"
        :placeholder="label('customStyleHint')"
        :id
        rows="2"
      />
    </LabeledField>
  </div>
</template>
