<script lang="ts" setup>
import { Download, FileArchive, Upload } from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { mergeLibrary } from '../utils/library'
import type { previewBackup } from '../utils/backup'

/**
 * The current library filter determines the optional group export.
 */
const props = defineProps<{
  /**
   * Undefined for all groups, empty string for ungrouped images.
   */
  group?: string
  /**
   * Avoid composing an archive during another write.
   */
  busy: boolean
}>()

/**
 * Notify settings after the merge commits and refresh the visible cards.
 */
const emit = defineEmits<{
  restored: []
}>()

/**
 * Reset the native file selection to allow retrying a corrected archive.
 */
const zipRef = useTemplateRef('zipRef')

/**
 * Present only while waiting for explicit merge confirmation.
 */
const preview = shallowRef<Awaited<ReturnType<typeof previewBackup>>>()
/**
 * Prevent concurrent file reads or double confirmation.
 */
const isWorking = shallowRef(false)
/**
 * Screen reader notification outside the modal.
 */
const notice = shallowRef('')
/**
 * Keep actionable errors next to the current operation.
 */
const backupError = shallowRef('')

/**
 * Empty groups can be restored even if no images were exported.
 */
const canMerge = computed(() => {
  const data = preview.value

  return (
    data
    && (data.images.length > 0
      || (data.groups.length > 0 && !data.damaged.length))
  )
})

/**
 * Localized backup labels.
 */
const { t } = i18n

/**
 * Serialize backup actions and distinguish storage failures from invalid data.
 * @param run - Operation initiated in the backup controls.
 */
async function perform(run: () => Promise<void>) {
  if (isWorking.value || props.busy) {
    return
  }

  isWorking.value = true
  backupError.value = ''
  notice.value = ''

  try {
    await run()
  } catch (error_) {
    backupError.value = t(
      error_ instanceof DOMException && error_.name === 'QuotaExceededError'
        ? 'memes.quota'
        : error_ instanceof Error && error_.message === 'limit'
          ? 'memes.backupLimit'
          : 'memes.backupError',
    )
  } finally {
    isWorking.value = false
  }
}

/**
 * Use a fixed filename to avoid leaking a private group name into download history.
 * @param group - Optional group-only export.
 */
function download(group?: string) {
  return perform(async () => {
    const { exportBackup } = await import('../utils/backup')
    const blob = await exportBackup(group)
    const link = document.createElement('a')

    link.href = URL.createObjectURL(blob)
    link.download = 'x-toolkit-memes.zip'
    link.click()
    // Allow the browser one minute to begin reading the ZIP before releasing it.
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  })
}

/**
 * Load the verified preview without altering the local library.
 */
function inspect() {
  const input = zipRef.value
  const file = input?.files?.[0]

  if (!input || !file) {
    return
  }

  input.value = ''

  return perform(async () => {
    const { previewBackup } = await import('../utils/backup')

    preview.value = await previewBackup(file)
  })
}

/**
 * Release decoded images when cancelled.
 */
function cancel() {
  if (!isWorking.value) {
    preview.value = undefined
    backupError.value = ''
  }
}

/**
 * Retain the preview on rollback so the user can free space and retry.
 */
function restore() {
  const data = preview.value

  if (!data) {
    return
  }

  return perform(async () => {
    const { added, merged } = await mergeLibrary(data.groups, data.images)

    notice.value = t('memes.restored', [
      String(added),
      String(merged),
      String(data.damaged.length),
    ])
    preview.value = undefined
    emit('restored')
  })
}
</script>

<template>
  <details class="min-w-0 rounded-xl border px-3 py-2">
    <summary class="cursor-pointer font-medium">
      <FileArchive class="mx-1 inline size-4" />{{ t('memes.backup') }}
    </summary>
    <p class="mt-2 text-xs/5 text-muted-foreground">
      {{ t('memes.backupHelp') }}
    </p>
    <div class="mt-3 flex flex-wrap gap-2">
      <Button
        @click="download()"
        :disabled="busy || isWorking"
        variant="outline"
        size="sm"
        ><Download />{{ t('memes.exportAll') }}</Button
      >
      <Button
        @click="download(group)"
        v-if="group !== undefined"
        :disabled="busy || isWorking"
        variant="outline"
        size="sm"
        class="max-w-full"
        ><Download /><span class="truncate">{{
          t('memes.exportGroup', [group || t('memes.ungrouped')])
        }}</span></Button
      >
      <Button
        @click="zipRef?.click()"
        :disabled="busy || isWorking"
        variant="secondary"
        size="sm"
        ><Upload />{{ t('memes.importZip') }}</Button
      >
      <input
        @change="inspect"
        ref="zipRef"
        type="file"
        accept=".zip,application/zip"
        hidden
      />
    </div>
    <p
      role="status"
      class="text-sm"
    >
      {{ isWorking ? t('memes.working') : notice }}
    </p>
    <p
      v-if="backupError && !preview"
      role="alert"
      class="text-destructive"
    >
      {{ backupError }}
    </p>
  </details>
  <Dialog
    @update:open="!$event && cancel()"
    :open="!!preview"
  >
    <DialogContent
      v-if="preview"
      class="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere"
    >
      <DialogTitle>{{ t('memes.preview') }}</DialogTitle>
      <DialogDescription>{{ t('memes.mergeHelp') }}</DialogDescription>
      <p class="text-sm">
        {{
          t('memes.summary', [
            String(preview.images.length - preview.conflicts.length),
            String(preview.conflicts.length),
            String(preview.damaged.length),
          ])
        }}
      </p>
      <p
        v-if="preview.groups.length"
        class="max-h-20 overflow-y-auto text-sm"
      >
        {{ preview.groups.join(' · ') }}
      </p>
      <details v-if="preview.conflicts.length">
        <summary class="cursor-pointer">{{ t('memes.conflicts') }}</summary>
        <ul class="max-h-32 overflow-y-auto text-sm">
          <li
            v-for="(line, i) in preview.conflicts"
            :key="i"
          >
            {{ line }}
          </li>
        </ul>
      </details>
      <div
        v-if="preview.damaged.length"
        class="text-sm text-destructive"
      >
        <p>{{ t('memes.damaged') }}</p>
        <ul class="max-h-28 overflow-y-auto">
          <li
            v-for="(line, i) in preview.damaged"
            :key="i"
          >
            {{ line }}
          </li>
        </ul>
      </div>
      <p
        v-if="backupError"
        role="alert"
        class="text-destructive"
      >
        {{ backupError }}
      </p>
      <div class="flex flex-wrap justify-end gap-2">
        <Button
          @click="cancel"
          :disabled="isWorking"
          variant="outline"
          >{{ t('common.cancel') }}</Button
        >
        <Button
          @click="restore"
          :disabled="busy || isWorking || !canMerge"
          >{{ isWorking ? t('memes.working') : t('memes.merge') }}</Button
        >
      </div>
    </DialogContent>
  </Dialog>
</template>
