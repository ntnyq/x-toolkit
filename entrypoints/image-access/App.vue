<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { useTheme } from '~/composables/useTheme'
import { IMAGE_PERMISSION } from '~/features/file-jobs/constants'
import { AcknowledgementSchema } from '~/schemas/shared/message'

const { themeStyle } = useTheme()

const pending = shallowRef(false)
const requestError = shallowRef('')

async function authorize(event: MouseEvent) {
  if (!event.isTrusted || pending.value) {
    return
  }

  pending.value = true

  try {
    requestError.value = ''

    if (!(await browser.permissions.request(IMAGE_PERMISSION))) {
      requestError.value = i18n.t('image.permissionDenied')

      return
    }

    const response: unknown = await browser.runtime.sendMessage({
      type: 'image-access-granted',
    })

    if (v.is(AcknowledgementSchema, response)) {
      window.close()
    } else {
      requestError.value = i18n.t('errors.actionFailed')
    }
  } catch {
    requestError.value = i18n.t('errors.actionFailed')
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background px-4 py-12 font-sans text-foreground"
  >
    <section
      class="mx-auto max-w-md space-y-4 rounded-xl border border-border bg-card p-6"
    >
      <h1 class="text-lg font-semibold">{{ i18n.t('image.title') }}</h1>
      <p class="text-sm text-muted-foreground">
        {{ i18n.t('image.permissionHelp') }}
      </p>
      <p
        v-if="requestError"
        role="alert"
        class="text-sm text-destructive"
      >
        {{ requestError }}
      </p>
      <Button
        @click="authorize"
        :disabled="pending"
        >{{ i18n.t('image.start') }}</Button
      >
    </section>
  </main>
</template>
