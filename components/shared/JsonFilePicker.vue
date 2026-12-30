<script lang="ts" setup>
import { useId, useTemplateRef } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import type { VNode } from 'vue'

/**
 * Selection constraints and labels for a JSON import.
 */
interface Props {
  /**
   * Report or restore action described by the file picker.
   */
  label: string
  /**
   * Name associated with the current preview, cleared when opening history.
   */
  fileName?: string
  /**
   * Prevent another selection during import.
   */
  disabled: boolean
  /**
   * Allow selecting all volumes of a backup together.
   * @default false
   */
  multiple?: boolean
}

defineProps<Props>()

/**
 * Notify the parent only after copying the native file list.
 */
const emit = defineEmits<{
  /**
   * Selected files in browser order, excluding cancelled selections.
   */
  select: [files: File[]]
}>()

/**
 * A custom import action can display file details in its own preview.
 */
const slots = defineSlots<{
  default?: () => VNode[]
}>()

/**
 * Associate the current selection with the visible button.
 */
const descriptionId = useId()

/**
 * Hidden native picker uses the browser dialog without its inline labels.
 */
const inputRef = useTemplateRef('inputRef')

/**
 * Copy files before resetting the input so the same file can be retried.
 *
 * @param event - Native file selection.
 */
function handleChange(event: Event) {
  const input = event.target as HTMLInputElement

  if (input.files?.length) {
    const files = Array.from(input.files)

    input.value = ''
    emit('select', files)
  }
}
</script>

<template>
  <div class="flex min-w-0 flex-wrap items-center gap-2">
    <Input
      @change="handleChange"
      ref="inputRef"
      :disabled
      :multiple
      type="file"
      accept=".json,application/json"
      hidden
    />
    <Button
      @click="inputRef?.inputElement?.click()"
      :disabled
      :aria-describedby="slots.default ? undefined : descriptionId"
      type="button"
      variant="outline"
      size="sm"
    >
      <slot
        >{{
          multiple ? i18n.t('common.chooseFiles') : i18n.t('common.chooseFile')
        }}
        <span class="sr-only">{{ label }}</span></slot
      >
    </Button>
    <span
      v-if="!slots.default"
      :title="fileName"
      :id="descriptionId"
      class="min-w-0 flex-1 basis-32 truncate text-sm text-muted-foreground"
      role="status"
    >
      {{ fileName || i18n.t('common.noFile') }}
    </span>
  </div>
</template>
