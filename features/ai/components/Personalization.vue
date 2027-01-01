<script lang="ts" setup>
import { Button } from '~/components/ui/button'
import { Checkbox, CheckboxGroup } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { label, languageName } from '../client'
import { EXPLANATIONS } from '../constants/editor'
import { LANGUAGES } from '../constants/regions'
import AiSelect from './AiSelect.vue'
import type { Preferences } from '../types'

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
 * @param code - Selection from the remaining language catalog.
 */
function addLanguage(code: string) {
  prefs.value.favorites = [...favorites.value, code].join(',')
}
</script>

<template>
  <CollapsibleSection>
    <template #title>{{ label('favorites') }}</template>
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
    <AiSelect
      @update:model-value="$event && addLanguage($event)"
      :placeholder="label('add')"
      :label="label('favorites')"
      :options="
        LANGUAGES.map(value => ({
          value,
          label: `${languageName(value)} · ${value}`,
          disabled: favorites.includes(value),
        }))
      "
      model-value=""
    />
    <Input
      v-model="prefs.favorites"
      :placeholder="label('favoritesHint')"
      :aria-label="label('favorites')"
    />
  </CollapsibleSection>
  <CollapsibleSection>
    <template #title>{{ label('meaning') }}</template>
    <CheckboxGroup
      v-model="prefs.annotations"
      :aria-label="label('meaning')"
      ><Label
        v-for="key in EXPLANATIONS"
        :key
        ><Checkbox :value="key" /> {{ label(key) }}</Label
      ></CheckboxGroup
    >
  </CollapsibleSection>
  <CollapsibleSection>
    <template #title>{{ label('vocabulary') }}</template>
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
        <AiSelect
          v-model="row.rule"
          :label="label('vocabulary')"
          :options="RULES.map(value => ({ value, label: label(value) }))"
        />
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
  </CollapsibleSection>
</template>
