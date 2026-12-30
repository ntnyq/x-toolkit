<script lang="ts" setup>
import {
  ArrowRight,
  CircleAlert,
  Download,
  FileJson,
  Upload,
} from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import {
  COMMAND_BACKUP_FORMAT,
  MAX_COMMAND_BACKUP_BYTES,
} from '../constants/backup'
import {
  encodeBackup,
  parseBackup,
  previewBackup,
  readConfig,
  restoreBackup,
} from '../utils/backup'
import type { CommandBackupPreview } from '../types'

/**
 * Native JSON picker opened by the keyboard-accessible import button.
 */
const fileRef = useTemplateRef('fileRef')
/**
 * Return focus to the import button after review.
 */
const importRef = useTemplateRef('importRef')
/**
 * Announce the preview heading before the replacement controls.
 */
const previewRef = useTemplateRef('previewRef')

/**
 * Keep the exact reviewed preferences until confirmation or cancellation.
 */
const preview = shallowRef<CommandBackupPreview>()
/**
 * Block overlapping file reads and restore requests.
 */
const isBusy = shallowRef(false)
/**
 * Display a local validation or storage failure without including file content.
 */
const backupError = shallowRef('')
/**
 * Announce a successful restore after removing the preview.
 */
const isRestored = shallowRef(false)

/**
 * Show blocking validation errors before any informational reassignment notice.
 */
const warnings = computed(() =>
  preview.value?.conflicts.length
    ? preview.value.conflicts
    : (preview.value?.moved ?? []),
)

/**
 * Download a local JSON snapshot without sending it to any external service.
 */
async function exportFile() {
  isBusy.value = true
  backupError.value = ''
  isRestored.value = false

  try {
    const data = encodeBackup(await readConfig())
    const link = document.createElement('a')

    link.download = `${COMMAND_BACKUP_FORMAT}.json`
    link.href = URL.createObjectURL(
      new Blob([data], { type: 'application/json' }),
    )
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  } catch {
    backupError.value = i18n.t('errors.actionFailed')
  } finally {
    isBusy.value = false
  }
}

/**
 * Limit file size before decoding and show the diff without modifying storage.
 */
async function inspectFile() {
  const picker = fileRef.value
  const file = picker?.files?.[0]

  if (!picker || !file || isBusy.value) {
    return
  }

  picker.value = ''
  preview.value = undefined
  isBusy.value = true
  isRestored.value = false
  backupError.value = ''

  try {
    const config =
      file.size <= MAX_COMMAND_BACKUP_BYTES
      && parseBackup(JSON.parse(await file.text()))

    if (!config) {
      backupError.value = i18n.t('commandPalette.backupInvalid')

      return
    }

    preview.value = previewBackup(await readConfig(), config)
    await nextTick()
    previewRef.value?.focus()
  } catch {
    backupError.value = i18n.t('commandPalette.backupInvalid')
  } finally {
    isBusy.value = false
  }
}

/**
 * Remove the reviewed file from memory and restore keyboard focus.
 */
async function dismiss() {
  preview.value = undefined
  await nextTick()
  importRef.value?.querySelector('button')?.focus()
}

/**
 * Replace only the fields in the reviewed snapshot, refusing stale changes.
 */
async function apply() {
  if (!preview.value || isBusy.value || preview.value.conflicts.length) {
    return
  }

  isBusy.value = true
  backupError.value = ''

  try {
    isRestored.value = await restoreBackup(preview.value)

    if (!isRestored.value) {
      backupError.value = i18n.t('commandPalette.backupChanged')
    }
  } catch {
    backupError.value = i18n.t('settings.saveFailed')
  } finally {
    isBusy.value = false
    dismiss()
  }
}
</script>

<template>
  <Card
    class="gap-3 p-5"
    data-command-backup
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="flex items-center gap-2 font-semibold">
        <FileJson class="size-4" />{{ i18n.t('commandPalette.backupTitle') }}
      </h3>
      <div class="flex flex-wrap gap-2">
        <Button
          @click="exportFile"
          :disabled="isBusy"
          variant="outline"
          size="sm"
          ><Download />{{ i18n.t('commandPalette.backupExport') }}</Button
        >
        <div ref="importRef">
          <Button
            @click="fileRef?.click()"
            :disabled="isBusy"
            variant="outline"
            size="sm"
            ><Upload />{{ i18n.t('commandPalette.backupImport') }}</Button
          >
        </div>
        <input
          @change="inspectFile"
          ref="fileRef"
          type="file"
          accept=".json,application/json"
          hidden
        />
      </div>
    </div>
    <p class="text-sm/6 text-muted-foreground">
      {{ i18n.t('commandPalette.backupHint') }}
    </p>
    <p
      v-if="backupError"
      role="alert"
      class="text-sm text-destructive"
    >
      {{ backupError }}
    </p>
    <p
      v-if="isRestored"
      role="status"
      class="text-sm"
    >
      {{ i18n.t('commandPalette.backupDone') }}
    </p>
    <div
      @keydown.esc="dismiss"
      v-if="preview"
      class="space-y-3 border-t pt-4 text-sm"
    >
      <h4
        ref="previewRef"
        tabindex="-1"
        class="font-semibold outline-none"
      >
        {{ i18n.t('commandPalette.backupPreview') }}
      </h4>
      <div
        v-if="preview.conflicts.length || preview.moved.length"
        role="alert"
        class="space-y-1 rounded-lg border border-amber-400/60 bg-amber-50 p-3 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
      >
        <div class="flex items-center gap-2 font-medium">
          <CircleAlert class="size-4 shrink-0" />{{
            i18n.t(
              preview.conflicts.length
                ? 'commandPalette.backupConflict'
                : 'commandPalette.backupReassign',
            )
          }}
        </div>
        <p
          v-for="line in warnings"
          :key="line"
          class="break-all pl-6"
        >
          {{ line }}
        </p>
      </div>
      <div
        v-if="preview.changes.length"
        class="max-h-[min(64dvh,36rem)] divide-y overflow-auto rounded-lg border"
        tabindex="0"
      >
        <div
          v-for="(row, index) in preview.changes"
          :key="index"
          class="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-2.5 sm:grid-cols-[1.15fr_1fr_auto_1fr]"
        >
          <span class="col-span-3 font-medium sm:col-span-1">{{
            row.label
          }}</span>
          <span class="wrap-break-word text-muted-foreground">{{
            row.previous
          }}</span>
          <ArrowRight
            aria-hidden="true"
            class="size-4 text-muted-foreground"
          />
          <span class="wrap-break-word">{{ row.replacement }}</span>
        </div>
      </div>
      <p v-else-if="!preview.conflicts.length">
        {{ i18n.t('commandPalette.backupSame') }}
      </p>
      <div class="flex justify-end gap-2">
        <Button
          @click="dismiss"
          :disabled="isBusy"
          size="sm"
          variant="outline"
          >{{ i18n.t('common.cancel') }}</Button
        >
        <Button
          @click="apply"
          :disabled="
            isBusy || !!preview.conflicts.length || !preview.changes.length
          "
          size="sm"
          >{{ i18n.t('commandPalette.backupApply') }}</Button
        >
      </div>
    </div>
  </Card>
</template>
