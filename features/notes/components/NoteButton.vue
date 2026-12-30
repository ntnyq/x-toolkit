<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import IconButton from '~/components/shared/IconButton.vue'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import { NOTE_MESSAGES } from '../constants'

/**
 * Current X profile for this shortcut.
 */
const props = defineProps<{
  /**
   * Public handle from the current profile route.
   */
  profile: string
}>()

/**
 * Show a local error when the background cannot open the extension page.
 */
const hasError = shallowRef(false)

/**
 * Keep all private text and editing outside the page and its shadow roots.
 */
async function openNote() {
  try {
    const result: unknown = await browser.runtime.sendMessage({
      type: NOTE_MESSAGES.openProfileNote,
      author: props.profile,
    })

    hasError.value = !v.is(AcknowledgementSchema, result)
  } catch {
    hasError.value = true
  }
}
</script>

<template>
  <IconButton
    @click="openNote"
    :label="
      hasError ? i18n.t('errors.actionFailed') : i18n.t('notes.open', [profile])
    "
    icon="note"
  />
</template>
