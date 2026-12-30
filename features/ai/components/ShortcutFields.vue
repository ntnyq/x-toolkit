<script lang="ts" setup>
import LabeledField from '~/components/shared/LabeledField.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { getBinding } from '~/utils/keyboard'
import { label } from '../client'
import { COMMANDS } from '../constants/editor'
import { getShortcut } from '../utils/actions'
import type { Preferences } from '../types'

/**
 * Isolated draft of the current account's writing preferences.
 */
const prefs = defineModel<Preferences>({ required: true })

/**
 * Inform the user when a key would override a native shortcut.
 */
const hasWarning = ref(false)

/**
 * Build a shortcut without intercepting Tab or X's send shortcut.
 * @param command - Action being edited.
 * @param event - Keyboard event inside a shortcut recorder.
 */
function record(command: (typeof COMMANDS)[number], event: KeyboardEvent) {
  if (
    event.key === 'Tab'
    || event.isComposing
    || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)
  ) {
    return
  }

  event.preventDefault()
  const binding = getBinding(event)
  const isDuplicate = COMMANDS.some(
    key => key !== command && getShortcut(prefs.value, key) === binding,
  )
  const isLocal = ['previous', 'next', 'replace'].includes(command)

  hasWarning.value =
    isDuplicate
    || event.ctrlKey
    || event.metaKey
    || (!event.altKey
      && !isLocal
      && (command !== 'cancel' || event.key !== 'Escape'))
    || ['Dead', 'Unidentified', 'Process'].includes(binding.split('+').at(-1)!)

  if (!hasWarning.value) {
    prefs.value.bindings[command] = binding
  }
}

/**
 * Return to the default key map for this account.
 */
function resetBindings() {
  prefs.value.shortcut = 'Enter'
  prefs.value.bindings = {}
  hasWarning.value = false
}
</script>

<template>
  <Label><Checkbox v-model="prefs.shortcuts" /> {{ label('enabled') }}</Label>
  <div class="ai-fields">
    <LabeledField
      v-for="command in COMMANDS"
      v-slot="{ id }"
      :key="command"
      :label="label(command)"
      ><Input
        @keydown="record(command, $event)"
        :model-value="getShortcut(prefs, command)"
        :disabled="!prefs.shortcuts"
        :id
        readonly
    /></LabeledField>
  </div>
  <p
    v-if="hasWarning"
    role="alert"
  >
    {{ label('shortcutConflict') }}
  </p>
  <Button
    @click="resetBindings"
    variant="outline"
    >{{ label('reset') }}</Button
  >
</template>
