<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { getBinding } from '~/features/ai'
import { useFrequency } from '../composables/useFrequency'
import { useShortcut } from '../composables/useShortcut'
import { DEFAULT_SHORTCUT } from '../constants/shortcuts'
import { getShortcutError } from '../utils/shortcut'

/**
 * Live binding shared with content scripts.
 */
const { shortcut, isEnabled, isReady, hasError, save } = useShortcut()

/**
 * Frequency ranking is independent of the shortcut and off by default.
 */
const {
  isEnabled: isFrequencyEnabled,
  hasFailed,
  saveFrequency,
} = useFrequency()

/**
 * Keep the previous binding when recording fails.
 */
const shortcutError = shallowRef<ReturnType<typeof getShortcutError>>()

/**
 * Existing sections that manage their own keyboard actions.
 */
const relatedSections = ['player', 'ai'] as const

/**
 * Leave keyboard traversal and ongoing composition untouched.
 * @param event - Key pressed in the read-only recorder.
 */
function handleRecord(event: KeyboardEvent) {
  if (
    event.isComposing
    || event.repeat
    || ['Tab', 'Alt', 'Control', 'Meta', 'Shift', 'Escape', 'Process'].includes(
      event.key,
    )
  ) {
    return
  }

  event.preventDefault()
  const value = getBinding(event)

  shortcutError.value =
    event.ctrlKey || event.metaKey
      ? 'commandPalette.unsupported'
      : getShortcutError(value)

  if (!shortcutError.value) {
    save(value)
  }
}

/**
 * Restore the default combination independently of the master switch.
 */
function resetShortcut() {
  shortcutError.value = undefined
  save(DEFAULT_SHORTCUT)
}
</script>

<template>
  <section class="space-y-4">
    <h2 class="text-xl font-semibold">
      {{ i18n.t('commandPalette.shortcuts') }}
    </h2>
    <Card class="gap-4 p-5">
      <Label class="flex items-center justify-between gap-4"
        >{{ i18n.t('commandPalette.enabled')
        }}<Switch
          @update:model-value="save"
          :model-value="isEnabled"
          :disabled="!isReady"
      /></Label>
      <Label for="command-shortcut">{{
        i18n.t('commandPalette.record')
      }}</Label>
      <div class="flex gap-2">
        <Input
          @keydown="handleRecord"
          :model-value="shortcut"
          :disabled="!isReady || !isEnabled"
          id="command-shortcut"
          readonly
        /><Button
          @click="resetShortcut"
          :disabled="!isReady"
          variant="outline"
          >{{ i18n.t('commandPalette.reset') }}</Button
        >
      </div>
      <p class="text-sm text-muted-foreground">
        {{ i18n.t('commandPalette.hint') }}
      </p>
      <Label class="flex items-center justify-between gap-4">
        {{ i18n.t('commandPalette.frequency') }}
        <Switch
          @update:model-value="saveFrequency"
          :model-value="isFrequencyEnabled"
          :disabled="isFrequencyEnabled === undefined"
        />
      </Label>
      <p class="text-sm text-muted-foreground">
        {{ i18n.t('commandPalette.frequencyHint') }}
      </p>
      <p
        v-if="shortcutError || hasError || hasFailed"
        role="alert"
        class="text-sm text-destructive"
      >
        {{ i18n.t(shortcutError ?? 'settings.saveFailed') }}
      </p>
    </Card>
    <div class="flex flex-wrap gap-2">
      <Button
        v-for="section in relatedSections"
        :key="section"
        variant="outline"
        as-child
        ><a :href="`#${section}`"
          >{{ i18n.t(section === 'ai' ? 'ai.title' : 'player.title') }} →</a
        ></Button
      >
    </div>
  </section>
</template>
