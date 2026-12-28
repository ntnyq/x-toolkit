<script lang="ts" setup>
import { label, languageName, LANGUAGES } from './client'
import { CONTEXTS, getModels, getRegion, REGIONS, STYLES } from './model'
import type { Preferences, Settings } from './model'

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
 * Include Chinese names, native names and codes in the search index.
 */
const languages = computed(() => {
  const zh = new Intl.DisplayNames(['zh'], { type: 'language' })

  return LANGUAGES.filter(code =>
    [code, languageName(code), zh.of(code)]
      .join(' ')
      .toLowerCase()
      .includes(query.value.trim().toLowerCase()),
  )
})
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
 * Keep favorite models separate from provider groups without duplicates.
 */
const modelGroups = computed(() => {
  const groups = new Map<string, { name: string; items: typeof models.value }>()

  for (const model of models.value) {
    const id = model.favorite ? 'favorite' : model.provider.id
    const group = groups.get(id) ?? {
      name: model.favorite ? label('favorite') : model.provider.name,
      items: [],
    }

    group.items.push(model)
    groups.set(id, group)
  }

  return [...groups.entries()]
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
  prefs.value.language = languages.value[0] || query.value.trim() || 'auto'
}
</script>

<template>
  <div class="ai-fields">
    <label v-if="section !== 'generation'"
      >{{ label('language') }}
      <input
        @keydown.enter="selectLanguage"
        v-model="query"
        :placeholder="label('search')"
        type="search"
      />
      <select v-model="prefs.language">
        <option value="auto">
          {{ label(reading ? 'meaning' : 'auto') }} ·
          {{ reading ? target : detected || prefs.fallback }}
        </option>
        <option
          v-if="!reading"
          value="keep"
        >
          {{ label('keep') }}
        </option>
        <option
          v-if="query"
          :value="query"
        >
          {{ label('custom') }} · {{ query }}
        </option>
        <option
          v-if="!['auto', 'keep', ...languages].includes(prefs.language)"
          :value="prefs.language"
        >
          {{ languageName(prefs.language) }}
        </option>
        <optgroup
          v-for="(codes, key) in groups"
          :key
          :label="label(key)"
        >
          <option
            v-for="code in codes.filter(Boolean)"
            :key="code"
            :value="code"
          >
            {{ languageName(code) }}
          </option>
        </optgroup>
        <option
          v-for="code in languages"
          :key="code"
          :value="code"
        >
          {{ languageName(code) }} · {{ code }}
        </option>
      </select></label
    >
    <label v-if="section !== 'language'"
      >{{ label('model')
      }}<input
        v-model="search"
        v-if="getModels(settings.providers).length > 1"
        :placeholder="label('providers')"
        type="search"
      />
      <select v-model="prefs.model">
        <option value="">
          {{ label('firstModel') }} ·
          {{ getModels(settings.providers)[0]?.label || label('providers') }}
        </option>
        <optgroup
          v-for="[id, group] in modelGroups"
          :key="id"
          :label="group.name"
        >
          <option
            v-for="m in group.items"
            :key="m.key"
            :value="m.key"
          >
            {{ m.favorite ? '★ ' : '' }}{{ m.label }}
          </option>
        </optgroup>
      </select></label
    >
    <label v-if="section !== 'generation'"
      >{{ label('style')
      }}<select v-model="prefs.style">
        <option
          v-for="s in STYLES"
          :key="s"
          :value="s"
        >
          {{ label(s) }}
        </option>
      </select></label
    >
    <label v-if="!reading && section !== 'language'"
      >{{ label('context')
      }}<select v-model="prefs.context">
        <option
          v-for="s in CONTEXTS"
          :key="s"
          :value="s"
        >
          {{ label(s) }}
        </option>
      </select></label
    >
    <label v-if="section !== 'language'"
      >{{ label('count')
      }}<select v-model="prefs.count">
        <option
          v-for="n in 3"
          :key="n"
          :value="n"
        >
          {{ n }}
        </option>
      </select></label
    >
    <label v-if="section !== 'generation'"
      >{{ label('profile')
      }}<select v-model="prefs.profile">
        <option value="">—</option>
        <option
          v-for="p in settings.profiles"
          :key="p.name"
        >
          {{ p.name }}
        </option>
      </select></label
    >
    <label v-if="target && variants && !target.includes('-')"
      >{{ label('region') }}
      <select
        @change="
          prefs.regions[base] = ($event.target as HTMLSelectElement).value
        "
        :value="getRegion(prefs, target)"
      >
        <option value="">{{ label('neutral') }}</option>
        <option
          v-for="variant in variants"
          :key="variant"
          :value="variant"
        >
          {{ languageName(variant) }}
        </option>
      </select></label
    >
    <label v-if="section !== 'generation' && prefs.style === 'custom'"
      >{{ label('custom')
      }}<textarea
        v-model="prefs.customStyle"
        rows="2"
      />
    </label>
  </div>
</template>
