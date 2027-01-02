<script lang="ts" setup>
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'

defineProps<{
  /**
   * Current keyboard binding for opening the palette.
   */
  shortcut: string
  /**
   * Reset is available as soon as storage has loaded.
   */
  isReady: boolean
  /**
   * Recording requires the command palette to be enabled.
   */
  isEnabled: boolean
}>()

/**
 * The parent recorder handles validation and conflicts with individual commands.
 */
const emit = defineEmits<{
  record: [event: KeyboardEvent]
  reset: []
}>()
</script>

<template>
  <Label for="command-shortcut">{{ i18n.t('commandPalette.record') }}</Label>
  <div class="flex gap-2">
    <Input
      @keydown="emit('record', $event)"
      :model-value="shortcut"
      :disabled="!isReady || !isEnabled"
      id="command-shortcut"
      class="font-semibold bg-highlight text-highlight-foreground md:text-base"
      readonly
    /><IconButton
      @click="emit('reset')"
      :disabled="!isReady"
      :label="i18n.t('commandPalette.resetShortcut')"
      icon="reset"
    />
  </div>
</template>
