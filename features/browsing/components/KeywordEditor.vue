<script lang="ts" setup>
import * as v from 'valibot'
import { ref } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { Textarea } from '~/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import {
  KEYWORD_MATCH_MODES,
  KEYWORD_MODES,
  KEYWORD_TARGETS,
} from '../constants'
import { KeywordFilterSchema } from '../utils/keywords'
import type { ReadingPreferences } from '~/features/preferences'
import type { KeywordRule } from '../utils/keywords'

/**
 * Inputs supplied by the settings page or content panel.
 */
const props = defineProps<{
  /**
   * Local settings and storage writer.
   */
  settings: ReadingPreferences
  /**
   * Selected reply text when launched from X.
   */
  initial?: string
}>()

/**
 * Dismiss the shortcut after cancellation or a successful save.
 */
const emit = defineEmits<{
  done: []
}>()

/**
 * Unsaved text, one literal per line.
 */
const draft = ref(props.initial ?? '')
/**
 * Comparison selected for this batch.
 */
const mode = ref<KeywordRule['mode']>(KEYWORD_MODES.contains)
/**
 * Field selected for this batch.
 */
const target = ref<KeywordRule['target']>('text')
/**
 * Whether newly added rules preserve case.
 */
const isCaseSensitive = ref(false)
/**
 * Validation feedback for empty or oversized imports.
 */
const isInvalid = ref(false)

/**
 * Append valid literals together and preserve drafts after storage errors.
 */
async function add() {
  const filter = props.settings.preferences.value.filter
  const rules = draft.value
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(keyword => ({
      keyword,
      mode: mode.value,
      target: target.value,
      caseSensitive: isCaseSensitive.value,
      enabled: true,
    }))
  const result = v.safeParse(KeywordFilterSchema, {
    ...filter,
    rules: [...filter.rules, ...rules],
  })

  isInvalid.value = !result.success || !rules.length

  if (!result.success || !rules.length) {
    return
  }

  await props.settings.save('filter', result.output)

  if (!props.settings.hasError.value) {
    draft.value = ''
    emit('done')
  }
}

/**
 * Allow input methods to commit composed text without submitting the form.
 * @param event - Enter key in the keyword editor.
 */
function handleEnter(event: KeyboardEvent) {
  if (!event.isComposing) {
    event.preventDefault()
    add()
  }
}
</script>

<template>
  <div class="grid min-w-0 gap-3">
    <Textarea
      @keydown.enter.exact="handleEnter"
      v-model="draft"
      :placeholder="i18n.t('keywords.input')"
      :aria-label="i18n.t('keywords.input')"
      maxlength="65000"
    />
    <ToggleGroup
      v-model="mode"
      :aria-label="i18n.t('keywords.matchMode')"
      variant="outline"
      wrap
    >
      <ToggleGroupItem
        v-for="item in KEYWORD_MATCH_MODES"
        :key="item"
        :value="item"
        >{{ i18n.t(`keywords.${item}`) }}</ToggleGroupItem
      >
    </ToggleGroup>
    <ToggleGroup
      v-model="target"
      :aria-label="i18n.t('keywords.matchTarget')"
      variant="outline"
      wrap
    >
      <ToggleGroupItem
        v-for="item in KEYWORD_TARGETS"
        :key="item"
        :value="item"
        >{{ i18n.t(`keywords.${item}`) }}</ToggleGroupItem
      >
    </ToggleGroup>
    <div class="flex flex-wrap items-center gap-2">
      <Label class="me-auto flex items-center gap-2"
        ><Switch v-model="isCaseSensitive" />{{
          i18n.t('keywords.sensitive')
        }}</Label
      >
      <Button
        @click="emit('done')"
        v-if="initial"
        size="sm"
        variant="outline"
        >{{ i18n.t('common.cancel') }}</Button
      >
      <Button
        @click="add"
        :disabled="!draft.trim()"
        size="sm"
        >{{ i18n.t('keywords.add') }}</Button
      >
    </div>
    <p
      v-if="isInvalid || settings.hasError.value"
      role="alert"
      class="text-destructive"
    >
      {{
        isInvalid ? i18n.t('keywords.invalid') : i18n.t('settings.saveFailed')
      }}
    </p>
  </div>
</template>
