<script lang="ts" setup>
import { i18n } from '#i18n'
import { browser } from '#imports'
import IconButton from '~/components/shared/IconButton.vue'

/**
 * Report an unavailable background or private context through the tooltip.
 */
const failed = shallowRef(false)

/**
 * Accessible tooltip in normal, private and disconnected contexts.
 */
const label = computed(() =>
  i18n.t(
    browser.extension?.inIncognitoContext
      ? 'bookmarks.private'
      : failed.value
        ? 'errors.actionFailed'
        : 'bookmarks.title',
  ),
)

/**
 * Open the independent library without starting collection.
 */
async function open() {
  failed.value = !(await browser.runtime
    .sendMessage({ type: 'open-bookmarks' })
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
