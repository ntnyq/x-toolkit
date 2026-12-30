<script lang="ts" setup>
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { changeHistory } from '../utils/client'

/**
 * Whether the most recent history request failed.
 */
const hasError = shallowRef(false)

/**
 * Opens history for the verified account or the account chooser.
 */
async function open() {
  try {
    await changeHistory({ type: HISTORY_MESSAGES.open })
    hasError.value = false
  } catch {
    hasError.value = true
  }
}
</script>

<template>
  <IconButton
    @click="open"
    :label="i18n.t(hasError ? 'errors.actionFailed' : 'browsingHistory.title')"
    icon="history"
  />
</template>
