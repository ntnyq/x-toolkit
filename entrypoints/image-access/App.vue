<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import TaskCard from '~/components/shared/TaskCard.vue'
import { Button } from '~/components/ui/button'
import { IMAGE_PERMISSION } from '~/features/file-jobs'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { AcknowledgementSchema } from '~/schemas/shared/message'

/**
 * Block repeated clicks until permission handling finishes.
 */
const isPending = shallowRef(false)
const requestError = shallowRef('')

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
  <TaskCard :title="i18n.t('image.title')">
    <p class="text-sm text-muted-foreground">
      {{ i18n.t('image.permissionHelp') }}
      <strong class="text-foreground">pbs.twimg.com</strong><br />{{
        i18n.t('image.fallback')
      }}
    </p>
    <p
      v-if="requestError"
      role="alert"
      class="text-sm text-destructive"
    >
      {{ requestError }}
    </p>
    <template #actions
      ><Button
        @click="authorize"
        :disabled="isPending"
        >{{ i18n.t('image.start') }}</Button
      >
    </template>
  </TaskCard>
</template>
