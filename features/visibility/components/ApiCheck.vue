<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import LabeledField from '~/components/shared/LabeledField.vue'
import { Button } from '~/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '~/components/ui/collapsible'
import { Input } from '~/components/ui/input'
import { ARCHIVE_API_PERMISSION } from '~/features/archive'
import { queryVisibility, TokenSchema } from '../utils/api'
import { getParents } from '../utils/profile'
import type { Snapshot } from '../types'

/**
 * Profile chosen in the extension page. No credential passes through the page bridge.
 */
const props = defineProps<{
  /**
   * Target of this explicit paid query.
   */
  snapshot: Snapshot
}>()

/**
 * A collapsed form has no token and never triggers a permission prompt.
 */
const isEnabled = shallowRef(false)
/**
 * User input stays in this component only until submission or cancellation.
 */
const access = shallowRef('')
/**
 * Cancel the outstanding permission continuation or fetch on close.
 */
const controller = shallowRef<AbortController>()
/**
 * Keep reduced results distinct from website observations.
 */
const results = shallowRef<Awaited<ReturnType<typeof queryVisibility>>>([])
/**
 * Permission or validation errors shown without echoing user input.
 */
const requestError = shallowRef<'hybrid.denied' | 'hybrid.error'>()

/**
 * Explain the exact request ceiling before the user authorizes the lookup.
 */
const limit = computed(() =>
  getParents(props.snapshot.signals.samples).length ? 2 : 1,
)

/**
 * Discard all sensitive form state without revoking other tools' host access.
 */
function reset() {
  controller.value?.abort()
  controller.value = undefined
  isEnabled.value = false
  access.value = ''
  results.value = []
  requestError.value = undefined
}

/**
 * Request only the existing optional X API origin, directly from the button click.
 */
async function query() {
  const token = access.value.trim()

  if (!isEnabled.value || controller.value || !v.is(TokenSchema, token)) {
    return
  }

  // Freeze the approved targets and request count across the permission prompt.
  const snapshot = props.snapshot
  const current = new AbortController()

  controller.value = current
  access.value = ''
  requestError.value = undefined
  results.value = []

  try {
    const isAllowed = await browser.permissions.request(ARCHIVE_API_PERMISSION)

    if (current.signal.aborted) {
      return
    }

    if (!isAllowed) {
      requestError.value = 'hybrid.denied'

      return
    }

    // The whole run shares one deadline and never retries a billable request.
    const timer = setTimeout(() => current.abort(), 20000)

    try {
      const data = await queryVisibility(snapshot, token, current.signal)

      if (controller.value === current) {
        results.value = data
      }
    } finally {
      clearTimeout(timer)
    }
  } catch {
    if (controller.value === current) {
      requestError.value = 'hybrid.error'
    }
  } finally {
    if (controller.value === current) {
      controller.value = undefined
    }
  }
}

onUnmounted(() => {
  return reset()
})
</script>

<template>
  <Collapsible
    @update:open="$event ? (isEnabled = true) : reset()"
    :open="isEnabled"
    class="space-y-3 border-t border-border pt-4"
    ><CollapsibleTrigger as-child>
      <Button
        variant="outline"
        size="sm"
        >{{ i18n.t(isEnabled ? 'hybrid.disable' : 'hybrid.enable') }}</Button
      >
    </CollapsibleTrigger>
    <p
      v-if="!isEnabled"
      class="text-[13px] text-muted-foreground"
    >
      {{ i18n.t('hybrid.fee') }}
    </p>
    <CollapsibleContent class="space-y-3">
      <p class="text-muted-foreground">{{ i18n.t('hybrid.cost', [limit]) }}</p>
      <LabeledField
        v-slot="{ id }"
        :label="i18n.t('common.bearerToken')"
        class="block space-y-1"
        ><Input
          v-model="access"
          :disabled="!!controller"
          :id
          type="password"
          autocomplete="off"
          maxlength="4096"
          spellcheck="false"
      /></LabeledField>
      <Button
        @click="query"
        :disabled="!!controller || !v.is(TokenSchema, access.trim())"
        size="sm"
        >{{ i18n.t(controller ? 'hybrid.busy' : 'hybrid.confirm') }}</Button
      >
      <p
        v-if="requestError"
        role="alert"
        class="text-destructive"
      >
        {{ i18n.t(requestError) }}
      </p>
      <div
        v-for="row in results"
        :key="String(row.replies)"
        class="bg-muted/50 rounded-lg p-3 space-y-1"
      >
        <h4 class="font-medium">
          {{ i18n.t(row.replies ? 'hybrid.direct' : 'hybrid.apiSearch') }}
        </h4>
        <p
          v-if="row.error"
          role="alert"
          class="text-destructive"
        >
          {{ i18n.t(row.error) }}
        </p>
        <template v-else>
          <p>{{ i18n.t('hybrid.returned', [row.count, row.hits.length]) }}</p>
          <p
            v-if="row.more"
            class="text-muted-foreground"
          >
            {{ i18n.t('hybrid.more') }}
          </p>
          <div class="flex flex-wrap gap-2">
            <a
              v-for="id in row.hits"
              :key="id"
              :href="`https://x.com/i/status/${id}`"
              target="_blank"
              rel="noreferrer"
              class="underline"
              >{{ id }}</a
            >
          </div>
        </template>
      </div>
    </CollapsibleContent>
  </Collapsible>
</template>
