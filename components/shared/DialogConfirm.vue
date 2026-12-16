<script lang="ts" setup>
import { i18n } from '#i18n'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import type { VNode } from 'vue'

interface Props {
  /**
   * Name of the pending operation.
   */
  title: string
  /**
   * Scope and consequence of confirming.
   */
  description: string
  /**
   * Disables confirmation while the request is pending.
   * @default false
   */
  disabled?: boolean
  /**
   * Persistent failure feedback shown inside the modal.
   */
  error?: string
}

/**
 * Pending state shared by the action buttons and dismissal guard.
 */
const props = defineProps<Props>()

const emit = defineEmits<{
  confirm: [event: MouseEvent]
}>()

defineSlots<{
  trigger: () => VNode[]
}>()

const open = defineModel<boolean>('open', { required: true })

/**
 * Keeps confirmation visible during the pending request, including on Escape.
 *
 * @param value - Visibility requested by the trigger or dialog.
 */
function setOpen(value: boolean) {
  if (!props.disabled) {
    open.value = value
  }
}
</script>

<template>
  <AlertDialog
    @update:open="setOpen"
    :open
  >
    <AlertDialogTrigger as-child>
      <slot name="trigger" />
    </AlertDialogTrigger>
    <AlertDialogContent
      :disable-outside-pointer-events="false"
      class="w-[calc(100%-2rem)] max-w-96 sm:max-w-96 rounded-xl p-5 text-foreground gap-3"
    >
      <AlertDialogTitle class="text-sm font-semibold">{{
        title
      }}</AlertDialogTitle>
      <AlertDialogDescription
        class="text-xs text-muted-foreground leading-relaxed"
        >{{ description }}</AlertDialogDescription
      >
      <p
        v-if="error"
        role="alert"
        class="text-xs text-destructive"
      >
        {{ error }}
      </p>
      <AlertDialogFooter class="mt-2 flex-row flex-wrap justify-end">
        <AlertDialogCancel
          :disabled
          class="mt-0"
        >
          {{ i18n.t('common.cancel') }}
        </AlertDialogCancel>
        <!-- The caller closes the dialog only after the asynchronous action succeeds. -->
        <Button
          @click="emit('confirm', $event)"
          :disabled
        >
          {{ title }}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
