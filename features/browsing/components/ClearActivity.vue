<script lang="ts" setup>
import { i18n } from '#i18n'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'

defineProps<{
  /**
   * Localized label identifying the records to remove.
   */
  label: string
}>()

/**
 * Emitted only after explicit confirmation.
 */
const emit = defineEmits<{
  confirm: []
}>()
</script>

<template>
  <AlertDialog>
    <AlertDialogTrigger as-child
      ><Button
        size="sm"
        variant="outline"
        >{{ label }}</Button
      ></AlertDialogTrigger
    >
    <AlertDialogContent>
      <AlertDialogTitle>{{ label }}</AlertDialogTitle>
      <AlertDialogDescription>{{
        i18n.t('reading.confirm')
      }}</AlertDialogDescription>
      <AlertDialogFooter>
        <AlertDialogCancel>{{ i18n.t('common.cancel') }}</AlertDialogCancel>
        <AlertDialogAction @click="emit('confirm')">{{
          i18n.t('browsingHistory.clear')
        }}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
