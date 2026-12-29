<script lang="ts" setup>
import LabeledField from '~/components/shared/LabeledField.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { COMMANDS, getBinding, getShortcut } from './actions'
import { label } from './client'
import type { Preferences } from './model'

/**
 * Isolated draft of the current account's writing preferences.
 */
const prefs = defineModel<Preferences>({ required: true })

/**
 * Inform the user when a key would override a native shortcut.
 */
const warning = ref(false)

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
  const duplicate = COMMANDS.some(
    key => key !== command && getShortcut(prefs.value, key) === binding,
  )
  const local = ['previous', 'next', 'replace'].includes(command)

  warning.value =
    duplicate
    || event.ctrlKey
    || event.metaKey
    || (!event.altKey
      && !local
      && (command !== 'cancel' || event.key !== 'Escape'))
    || ['Dead', 'Unidentified', 'Process'].includes(binding.split('+').at(-1)!)

  if (!warning.value) {
    prefs.value.bindings[command] = binding
  }
}

/**
 * Return to the default key map for this account.
 */
function resetBindings() {
  prefs.value.shortcut = 'Enter'
  prefs.value.bindings = {}
  warning.value = false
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
    v-if="warning"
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
