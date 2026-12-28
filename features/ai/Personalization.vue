<script lang="ts" setup>
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { EXPLANATIONS } from './actions'
import { label, languageName, LANGUAGES } from './client'
import type { Preferences } from './model'

/**
 * Isolated draft of the current account's writing preferences.
 */
const prefs = defineModel<Preferences>({ required: true })

/**
 * Preserve display order and collapse duplicate legacy entries.
 */
const favorites = computed(() => [
  ...new Set(prefs.value.favorites.split(/[,，\s]+/).filter(Boolean)),
])

/**
 * Translation policies attached to individual terms.
 */
const RULES = ['fixed', 'preserve', 'preferred']

/**
 * Swap or remove a favorite without modifying the available language list.
 * @param index - Existing language position.
 * @param offset - Relative destination, or zero to remove.
 */
function moveLanguage(index: number, offset: number) {
  const items = [...favorites.value]
  const [item] = items.splice(index, 1)

  if (offset && item) {
    items.splice(index + offset, 0, item)
  }

  prefs.value.favorites = items.join(',')
}

/**
 * Append one built-in language to the ordered list.
 * @param event - Selection from the remaining language catalog.
 */
function addLanguage(event: Event) {
  const select = event.target as HTMLSelectElement

  prefs.value.favorites = [...favorites.value, select.value].join(',')
  select.value = ''
}
</script>

<template>
  <details>
    <summary>{{ label('favorites') }}</summary>
    <div
      v-for="(code, i) in favorites"
      :key="code"
      class="flex items-center gap-2"
    >
      <span class="flex-1">{{ languageName(code) }} · {{ code }}</span>
      <Button
        @click="moveLanguage(i, -1)"
        :disabled="!i"
        variant="outline"
        size="sm"
        >↑</Button
      >
      <Button
        @click="moveLanguage(i, 1)"
        :disabled="i === favorites.length - 1"
        variant="outline"
        size="sm"
        >↓</Button
      >
      <Button
        @click="moveLanguage(i, 0)"
        variant="ghost"
        size="sm"
        >{{ label('remove') }}</Button
      >
    </div>
    <select
      @change="addLanguage"
      :aria-label="label('favorites')"
    >
      <option value="">{{ label('add') }}</option>
      <option
        v-for="code in LANGUAGES"
        :key="code"
        :value="code"
        :disabled="favorites.includes(code)"
      >
        {{ languageName(code) }} · {{ code }}
      </option>
    </select>
    <Input
      v-model="prefs.favorites"
      :aria-label="label('favorites')"
    />
  </details>
  <details>
    <summary>{{ label('meaning') }}</summary>
    <label
      v-for="key in EXPLANATIONS"
      :key
      ><input
        v-model="prefs.annotations"
        :value="key"
        type="checkbox"
      />
      {{ label(key) }}</label
    >
  </details>
  <details>
    <summary>{{ label('vocabulary') }}</summary>
    <div
      v-for="(row, i) in prefs.vocabulary"
      :key="i"
      class="grid gap-2"
    >
      <div class="ai-fields">
        <Input
          v-model.trim="row.term"
          :placeholder="label('term')"
        />
        <select
          v-model="row.rule"
          :aria-label="label('vocabulary')"
        >
          <option
            v-for="rule in RULES"
            :key="rule"
            :value="rule"
          >
            {{ label(rule) }}
          </option>
        </select>
        <Input
          v-model.trim="row.translation"
          v-if="row.rule !== 'preserve'"
          :placeholder="label('translation')"
        />
        <Button
          @click="prefs.vocabulary.splice(i, 1)"
          variant="ghost"
          >{{ label('remove') }}</Button
        >
      </div>
    </div>
    <Button
      @click="
        prefs.vocabulary.push({ term: '', translation: '', rule: 'fixed' })
      "
      variant="outline"
      >{{ label('add') }}</Button
    >
  </details>
</template>
