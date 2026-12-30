<script lang="ts" setup>
import {
  EyeOff,
  Keyboard,
  ListRestart,
  Pin,
  PinOff,
  Tags,
  X,
} from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Kbd } from '~/components/ui/kbd'
import { parseAliases } from '../utils/aliases'

/**
 * Actions always refer to the row selected before leaving the search field.
 */
const props = defineProps<{
  /**
   * Current, directional command label.
   */
  title: string
  /**
   * Shared pin state for both directions.
   */
  pinned: boolean
  /**
   * Initial local alias list.
   */
  existingAliases: string[]
  /**
   * Prevent duplicate writes while storage is pending.
   */
  saving: boolean
  /**
   * Allow inline recovery after a storage failure.
   */
  failed: boolean
  /**
   * Whether this action can run without moving focus away.
   */
  repeatable: boolean
}>()

/**
 * Delegate state changes and trusted execution to the owning palette.
 */
const emit = defineEmits<{
  /**
   * Return to the previous selection.
   */
  cancel: []
  /**
   * Toggle the shared pin.
   */
  pin: []
  /**
   * Hide the command in search results.
   */
  hide: []
  /**
   * Switch to the existing keyboard recorder.
   */
  shortcut: []
  /**
   * Persist validated local names.
   */
  save: [names: string[]]
  /**
   * Run once and keep the palette visible.
   */
  run: [event: Event]
}>()

/**
 * Keep focus changes within the extension's shadow tree.
 */
const panelRef = useTemplateRef('panelRef')

/**
 * An empty string represents an explicit request to clear all aliases.
 */
const draft = shallowRef(props.existingAliases.join(', '))
/**
 * Switch the inline menu to a single focused text editor.
 */
const isEditing = shallowRef(false)

/**
 * Recheck limits and duplicates on every edit.
 */
const names = computed(() => parseAliases(draft.value))

/**
 * Move through actions without forwarding navigation keys to the results.
 * @param event - Keyboard input on the menu.
 */
function handleKeydown(event: KeyboardEvent) {
  if (!(event.target instanceof HTMLButtonElement)) {
    return
  }

  const buttons = [
    ...(panelRef.value?.querySelectorAll<HTMLButtonElement>(
      '[role=menuitem]:enabled',
    ) ?? []),
  ]
  const index = buttons.indexOf(event.target)

  if (event.key === 'Home' || event.key === 'End') {
    buttons.at(event.key === 'Home' ? 0 : -1)?.focus()
  } else {
    buttons[
      (index + buttons.length + (event.key === 'ArrowDown' ? 1 : -1))
        % buttons.length
    ]?.focus()
  }
}

/**
 * Focus the text field only once its form has mounted.
 */
async function editAliases() {
  isEditing.value = true
  await nextTick()
  panelRef.value?.querySelector('input')?.focus()
}

onMounted(() => {
  return panelRef.value
    ?.querySelector<HTMLButtonElement>('[role=menuitem]')
    ?.focus()
})
</script>

<template>
  <div
    ref="panelRef"
    class="overflow-y-auto p-3"
  >
    <div
      class="mb-2 flex items-center gap-2 border-b px-2 pb-2 text-sm font-semibold"
    >
      <Tags
        v-if="isEditing"
        class="size-4"
      />
      <span
        v-if="isEditing"
        class="font-normal text-muted-foreground"
        >{{ i18n.t('commandPalette.aliases') }} ·
      </span>
      {{ title }}
      <Button
        @click="emit('cancel')"
        :aria-label="i18n.t('common.cancel')"
        variant="ghost"
        size="icon-sm"
        class="ml-auto"
        ><X
      /></Button>
    </div>
    <form
      @submit.prevent="names && !saving && emit('save', names)"
      v-if="isEditing"
      class="space-y-3 p-2"
    >
      <Input
        v-model="draft"
        :aria-label="i18n.t('commandPalette.aliases')"
        :aria-invalid="!names"
        :disabled="saving"
        autocomplete="off"
        spellcheck="false"
      />
      <p class="text-xs/5 text-muted-foreground">
        {{ i18n.t('commandPalette.aliasHint') }}
      </p>
      <p
        v-if="!names || failed"
        role="alert"
        class="text-sm text-destructive"
      >
        {{
          i18n.t(names ? 'settings.saveFailed' : 'commandPalette.aliasError')
        }}
      </p>
      <div class="flex justify-end gap-2">
        <Button
          @click="emit('cancel')"
          type="button"
          variant="outline"
          size="sm"
          >{{ i18n.t('common.cancel') }}</Button
        >
        <Button
          :disabled="!names || saving"
          type="submit"
          size="sm"
          >{{ i18n.t('commandPalette.saveAliases') }}</Button
        >
      </div>
    </form>
    <div
      @keydown.f2.prevent="emit('shortcut')"
      @keydown.shift.enter.exact.prevent="!saving && emit('pin')"
      @keydown.ctrl.enter.exact.prevent="repeatable && emit('run', $event)"
      @keydown.meta.enter.exact.prevent="repeatable && emit('run', $event)"
      @keydown.up.down.home.end.prevent="handleKeydown"
      v-else
      :aria-label="title"
      role="menu"
      class="grid grid-cols-1 gap-1 *:min-w-0 *:justify-start"
    >
      <Button
        @click="emit('pin')"
        :disabled="saving"
        role="menuitem"
        variant="ghost"
      >
        <PinOff v-if="pinned" /><Pin v-else />{{
          i18n.t(pinned ? 'commandPalette.unpin' : 'commandPalette.pin')
        }}<Kbd class="ml-auto">⇧ ↵</Kbd>
      </Button>
      <Button
        @click="emit('shortcut')"
        role="menuitem"
        variant="ghost"
        ><Keyboard />{{ i18n.t('commandPalette.editBinding')
        }}<Kbd class="ml-auto">F2</Kbd></Button
      >
      <Button
        @click="editAliases"
        role="menuitem"
        variant="ghost"
        ><Tags />{{ i18n.t('commandPalette.aliases')
        }}<span class="ml-auto truncate text-xs text-muted-foreground">{{
          props.existingAliases.join(', ')
        }}</span></Button
      >
      <Button
        @click="emit('run', $event)"
        v-if="repeatable"
        role="menuitem"
        variant="ghost"
        ><ListRestart />{{ i18n.t('commandPalette.keepOpen')
        }}<Kbd class="ml-auto">Ctrl / ⌘ ↵</Kbd></Button
      >
      <Button
        @click="emit('hide')"
        :disabled="saving"
        role="menuitem"
        variant="ghost"
        ><EyeOff />{{ i18n.t('commandPalette.hideCommand') }}</Button
      >
    </div>
  </div>
</template>
