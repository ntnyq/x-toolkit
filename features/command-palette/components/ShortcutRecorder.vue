<script lang="ts" setup>
import { Keyboard } from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Kbd } from '~/components/ui/kbd'
import { useShortcutRecorder } from '../composables/useShortcutRecorder'
import { PALETTE_COMMAND_ID } from '../constants/shortcuts'
import { getCommandTitle } from '../utils/title'

/**
 * Initial target comes from a verified palette row.
 */
const props = defineProps<{
  /**
   * Stable identifier, independent of the localized label.
   */
  id: string
}>()

/**
 * Return to the search results without executing the edited command.
 */
const emit = defineEmits<{
  /**
   * A combination was saved or cleared.
   */
  done: []
  /**
   * Discard the pending recording.
   */
  cancel: []
}>()

/**
 * Keep shortcut validation and storage consistent with the settings page.
 */
const {
  bindings,
  shortcut,
  isReady,
  hasError,
  owner,
  shortcutError,
  resetError,
  handleRecord,
  assign,
  isRecording,
} = useShortcutRecorder()

/**
 * Scoped lookup stays inside the content script's shadow tree.
 */
const editorRef = useTemplateRef('editorRef')

/**
 * A conflict can lead to an owner outside the current search results.
 */
const target = shallowRef(props.id)

/**
 * The palette trigger has no individual command ID.
 */
const commandId = computed(() =>
  target.value === PALETTE_COMMAND_ID ? undefined : target.value,
)
/**
 * Identify the edited command even if the owning action is currently unavailable.
 */
const title = computed(() => getCommandTitle(target.value))
/**
 * Keep the previous binding visible while a conflicting key is rejected.
 */
const current = computed(() =>
  commandId.value ? bindings.value[commandId.value] : shortcut.value,
)

/**
 * Focus the new recorder after loading preferences or following a conflict.
 */
function focusInput() {
  editorRef.value?.querySelector('input')?.focus()
}

/**
 * Inspect the conflicting assignment without overwriting it.
 */
function locateOwner() {
  if (owner.value) {
    target.value = owner.value
    resetError()
    focusInput()
  }
}

/**
 * Close only after a valid, persisted key press.
 * @param event - Native keydown on the read-only input.
 */
async function handleKeydown(event: KeyboardEvent) {
  if (await handleRecord(event, commandId.value)) {
    emit('done')
  }
}

/**
 * The palette trigger must always retain a key.
 */
async function clearKey() {
  if (commandId.value && (await assign('', commandId.value))) {
    emit('done')
  }
}

watch(
  isReady,
  () => {
    focusInput()
  },
  { flush: 'post' },
)
</script>

<template>
  <div
    ref="editorRef"
    class="space-y-4 p-5"
    data-shortcut-recorder
  >
    <div class="flex items-center gap-2 text-sm font-medium">
      <Keyboard class="size-4" />{{ i18n.t('commandPalette.editBinding') }}
      <Button
        @click="emit('cancel')"
        variant="ghost"
        size="sm"
        class="ml-auto text-muted-foreground"
        >{{ i18n.t('common.cancel') }} <Kbd>Esc</Kbd></Button
      >
    </div>
    <div class="space-y-2">
      <label
        for="palette-binding"
        class="block font-semibold"
        >{{ title }}</label
      >
      <div class="flex items-center gap-2">
        <Input
          @keydown.stop="handleKeydown"
          :model-value="current ?? ''"
          :disabled="!isReady"
          :aria-invalid="!!shortcutError"
          id="palette-binding"
          placeholder="Alt + …"
          class="min-w-0 flex-1 font-medium"
          readonly
        />
        <Button
          @click="clearKey"
          v-if="current && commandId"
          :disabled="isRecording"
          variant="outline"
          size="sm"
          >{{ i18n.t('commandPalette.clearBinding') }}</Button
        >
      </div>
      <div
        v-if="shortcutError || hasError"
        role="alert"
        class="flex flex-wrap items-center gap-2 text-sm text-destructive"
      >
        {{ shortcutError || i18n.t('settings.saveFailed') }}
        <Button
          @click="locateOwner"
          v-if="owner"
          variant="link"
          size="sm"
          class="h-auto p-0"
          >{{ i18n.t('commandPalette.locate') }}</Button
        >
      </div>
    </div>
    <div class="space-y-1 text-xs/5 text-muted-foreground">
      <p>{{ i18n.t('commandPalette.hint') }}</p>
      <p v-if="commandId">{{ i18n.t('commandPalette.pressKeys') }}</p>
    </div>
  </div>
</template>
