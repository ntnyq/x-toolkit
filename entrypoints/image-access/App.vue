<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import TaskCard from '~/components/shared/TaskCard.vue'
import { Button } from '~/components/ui/button'
import { IMAGE_PERMISSION } from '~/features/file-jobs'
import { PhotoResultSchema } from '~/features/memes'
import { MEME_MESSAGES } from '~/features/memes/constants/messages'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { AcknowledgementSchema } from '~/schemas/shared/message'

/**
 * Block repeated clicks until permission handling finishes.
 */
const isPending = shallowRef(false)
/**
 * Permission or local storage failure shown on the access page.
 */
const requestError = shallowRef('')

/**
 * Separate the explicit photo collection flow from disk downloads.
 */
const isMeme = location.hash === '#memes'

/**
 * Request only the image host and resume the matching user action.
 * @param event - Browser-issued activation of the permission button.
 */
async function authorize(event: MouseEvent) {
  if (!event.isTrusted || isPending.value) {
    return
  }

  isPending.value = true

  try {
    requestError.value = ''

    if (!(await browser.permissions.request(IMAGE_PERMISSION))) {
      requestError.value = i18n.t('image.permissionDenied')

      return
    }

    if (isMeme) {
      const result: unknown = await browser.runtime.sendMessage({
        type: MEME_MESSAGES.grant,
      })

      if (v.is(PhotoResultSchema, result) && 'hash' in result) {
        location.replace(
          `${browser.runtime.getURL('/options.html')}#memes/${result.hash}`,
        )
      } else {
        requestError.value = v.is(PhotoResultSchema, result)
          ? i18n.t(`memes.${result.status}`)
          : i18n.t('memes.failed')
      }

      return
    }

    const response: unknown = await browser.runtime.sendMessage({
      type: FILE_JOB_MESSAGES.imageAccessGranted,
    })

    if (v.is(AcknowledgementSchema, response)) {
      window.close()
    } else {
      requestError.value = i18n.t('errors.actionFailed')
    }
  } catch {
    requestError.value = i18n.t('errors.actionFailed')
  } finally {
    isPending.value = false
  }
}
</script>

<template>
  <TaskCard :title="i18n.t(isMeme ? 'memes.collect' : 'image.title')">
    <p class="text-sm text-muted-foreground">
      {{ i18n.t(isMeme ? 'memes.permissionHelp' : 'image.permissionHelp') }}
    </p>
    <p
      v-if="requestError"
      role="alert"
      class="text-sm text-destructive"
    >
      {{ requestError }}
    </p>
    <template #actions>
      <Button
        @click="authorize"
        :disabled="isPending"
      >
        {{ i18n.t(isMeme ? 'memes.collect' : 'image.start') }}
      </Button>
    </template>
  </TaskCard>
</template>
