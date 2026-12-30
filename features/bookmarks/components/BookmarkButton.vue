<script lang="ts" setup>
import { i18n } from '#i18n'
import { browser } from '#imports'
import IconButton from '~/components/shared/IconButton.vue'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'

/**
 * Report an unavailable background or private context through the tooltip.
 */
const hasFailed = shallowRef(false)

/**
 * Accessible tooltip in normal, private and disconnected contexts.
 */
const label = computed(() =>
  i18n.t(
    browser.extension?.inIncognitoContext
      ? 'bookmarks.private'
      : hasFailed.value
        ? 'errors.actionFailed'
        : 'bookmarks.title',
  ),
)

/**
 * Open the independent library without starting collection.
 */
async function open() {
  hasFailed.value = !(await browser.runtime
    .sendMessage({ type: BOOKMARK_MESSAGES.openBookmarks })
    .catch(() => false))
}
</script>

<template>
  <IconButton
    @click="open"
    :disabled="browser.extension?.inIncognitoContext"
    :label
    icon="bookmark"
  />
</template>
