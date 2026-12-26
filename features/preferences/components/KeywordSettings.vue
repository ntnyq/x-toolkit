<script lang="ts" setup>
import * as v from 'valibot'
import { computed, ref, useTemplateRef } from 'vue'
import { i18n } from '#i18n'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import KeywordEditor from '~/features/browsing/KeywordEditor.vue'
import { KeywordFilterSchema } from '~/features/browsing/keywords'
import type { useReadingPreferences } from '../composables/useReadingPreferences'

/**
 * Inputs supplied by the settings page or content panel.
 */
const props = defineProps<{
  /**
   * Preferences shared with the other reading controls.
   */
  settings: ReturnType<typeof useReadingPreferences>
}>()

/**
 * Hidden file picker opened by the import button.
 */
const fileRef = useTemplateRef('fileRef')

/**
 * Errors from account validation or file parsing.
 */
const isInvalid = ref(false)
/**
 * Distinguish removing rules from replacing all options.
 */
const isClearing = ref(false)
/**
 * Validated replacement held until the user confirms.
 */
const pending = ref<v.InferOutput<typeof KeywordFilterSchema>>()

/**
 * Latest saved rules and account exceptions.
 */
const filter = computed(() => props.settings.preferences.value.filter)

/**
 * Global matching options.
 */
const flags = ['spaces', 'keepAuthor'] as const

/**
 * Validate all changes, including imports, before writing to local storage.
 * @param value - Updated rule set.
 */
function update(value: unknown) {
  const result = v.safeParse(KeywordFilterSchema, value)

  isInvalid.value = !result.success

  if (result.success) {
    props.settings.save('filter', result.output)
  }
}

/**
 * Parse optional @ prefixes and whitespace-separated account handles.
 * @param event - Committed account list.
 */
function saveAllow(event: Event) {
  const allow = (event.target as HTMLInputElement).value
    .split(/[\s,，]+/)
    .filter(Boolean)
    .map(handle => handle.replace(/^@/, ''))

  update({ ...filter.value, allow })
}

/**
 * Replace settings only after validating the file and confirming the import.
 * @param event - Local JSON file selection.
 */
async function importRules(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]

  input.value = ''

  if (!file) {
    return
  }

  try {
    if (file.size > 1024 * 1024) {
      isInvalid.value = true

      return
    }

    const data = v.parse(KeywordFilterSchema, JSON.parse(await file.text()))

    isClearing.value = false
    pending.value = data
  } catch {
    isInvalid.value = true
  }
}

/**
 * Download the portable settings without changing the master switch.
 */
function exportRules() {
  const link = document.createElement('a')

  link.download = 'x-toolkit-keywords.json'
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(filter.value, null, 2)], {
      type: 'application/json',
    }),
  )
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

/**
 * Remove rules while retaining the account exceptions.
 */
function clear() {
  isClearing.value = true
  pending.value = { ...filter.value, rules: [] }
}

/**
 * Remove the selected rule without changing other entries.
 * @param index - Position in the displayed list.
 */
function remove(index: number) {
  update({
    ...filter.value,
    rules: filter.value.rules.filter((_, i) => i !== index),
  })
}

/**
 * Save before closing so the dialog does not discard the pending value.
 */
function confirmChange() {
  if (pending.value) {
    update(pending.value)
    pending.value = undefined
  }
}
</script>

<template>
  <Card class="grid min-w-0 gap-4 px-5 text-sm">
    <label class="flex items-center justify-between gap-3 font-medium"
      >{{ i18n.t('keywords.title')
      }}<Switch
        @update:model-value="settings.save('replies', $event)"
        :model-value="settings.preferences.value.replies"
    /></label>
    <p class="text-muted-foreground">{{ i18n.t('keywords.hint') }}</p>
    <div class="grid gap-3 sm:grid-cols-2">
      <label
        v-for="flag in flags"
        :key="flag"
        class="flex items-center justify-between gap-2"
        >{{ i18n.t(`keywords.${flag}`)
        }}<Switch
          @update:model-value="update({ ...filter, [flag]: $event })"
          :model-value="filter[flag]"
      /></label>
    </div>
    <label class="grid gap-2"
      >{{ i18n.t('keywords.allow')
      }}<Input
        @change="saveAllow"
        :key="filter.allow.join(' ')"
        :model-value="filter.allow.join(' ')"
        placeholder="@alice @bob"
    /></label>
    <KeywordEditor :settings />
    <ul
      v-if="filter.rules.length"
      class="max-h-72 divide-y overflow-auto"
    >
      <li
        v-for="(rule, index) in filter.rules"
        :key="index"
        class="flex flex-wrap items-center gap-2 py-2"
      >
        <Switch
          @update:model-value="
            update({
              ...filter,
              rules: filter.rules.with(index, { ...rule, enabled: $event }),
            })
          "
          :aria-label="rule.keyword"
          :model-value="rule.enabled"
        />
        <span class="min-w-0 flex-1 wrap-anywhere">{{ rule.keyword }}</span>
        <span class="text-xs text-muted-foreground"
          >{{ i18n.t(`keywords.${rule.target}`) }} ·
          {{ i18n.t(`keywords.${rule.mode}`)
          }}{{
            rule.caseSensitive ? ` · ${i18n.t('keywords.sensitive')}` : ''
          }}</span
        >
        <Button
          @click="remove(index)"
          variant="ghost"
          size="sm"
          >{{ i18n.t('keywords.remove') }}</Button
        >
      </li>
    </ul>
    <div class="flex flex-wrap items-center gap-2">
      <input
        @change="importRules"
        ref="fileRef"
        type="file"
        accept=".json,application/json"
        hidden
      />
      <Button
        @click="fileRef?.click()"
        variant="outline"
        size="sm"
        >{{ i18n.t('keywords.importRules') }}</Button
      >
      <Button
        @click="exportRules"
        variant="outline"
        size="sm"
        >{{ i18n.t('keywords.exportRules') }}</Button
      >
      <Button
        @click="clear"
        :disabled="!filter.rules.length"
        variant="outline"
        size="sm"
        >{{ i18n.t('keywords.clear') }}</Button
      >
    </div>
    <p
      v-if="isInvalid"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('keywords.invalid') }}
    </p>
    <AlertDialog
      @update:open="pending = undefined"
      :open="!!pending"
    >
      <AlertDialogContent>
        <AlertDialogTitle>{{ i18n.t('keywords.title') }}</AlertDialogTitle>
        <AlertDialogDescription>{{
          i18n.t(isClearing ? 'keywords.clearConfirm' : 'keywords.replace')
        }}</AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>{{ i18n.t('common.cancel') }}</AlertDialogCancel>
          <Button @click="confirmChange">{{
            i18n.t(isClearing ? 'keywords.clear' : 'keywords.importRules')
          }}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </Card>
</template>
