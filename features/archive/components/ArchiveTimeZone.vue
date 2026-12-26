<script lang="ts" setup>
import { Check, ChevronsUpDown } from '@lucide/vue'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import {
  Combobox,
  ComboboxAnchor,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
  ComboboxViewport,
} from '~/components/ui/combobox'
import { TimeZoneSchema } from '~/schemas/archive/model'

/**
 * Calendar zone committed by selecting a result, independent of the search text.
 */
const zone = defineModel<string>({ required: true })

/**
 * Filter text used to include valid aliases in search results.
 */
const query = shallowRef('')

/**
 * Include UTC and the selected browser zone even when omitted from the canonical list.
 */
const zones = computed(() => [
  ...new Set(['UTC', zone.value, ...Intl.supportedValuesOf('timeZone')]),
])

/**
 * Keep valid Intl aliases and offsets available alongside canonical zones.
 */
const choices = computed(() => {
  const input = query.value

  // Avoid showing a second copy when the typed zone differs only in case.
  return input
    && v.is(TimeZoneSchema, input)
    && !zones.value.some(item => item.toLowerCase() === input.toLowerCase())
    ? [input, ...zones.value]
    : zones.value
})
</script>

<template>
  <Combobox
    v-model="zone"
    class="col-span-full min-w-0"
  >
    <ComboboxAnchor as-child>
      <ComboboxTrigger
        :aria-label="`${i18n.t('archive.timeZone')}: ${zone}`"
        tabindex="0"
        as-child
      >
        <Button
          variant="outline"
          class="w-full justify-between font-normal"
        >
          <span class="truncate">{{ zone }}</span>
          <ChevronsUpDown class="opacity-50" />
        </Button>
      </ComboboxTrigger>
    </ComboboxAnchor>
    <ComboboxList>
      <ComboboxInput
        v-model="query"
        :display-value="() => ''"
        :aria-label="i18n.t('archive.timeZone')"
        :placeholder="i18n.t('archive.timeZone')"
        maxlength="80"
      />
      <ComboboxViewport class="p-1">
        <ComboboxEmpty>{{ i18n.t('archive.empty') }}</ComboboxEmpty>
        <ComboboxItem
          v-for="choice in choices"
          :key="choice"
          :value="choice"
        >
          {{ choice }}
          <ComboboxItemIndicator><Check /></ComboboxItemIndicator>
        </ComboboxItem>
      </ComboboxViewport>
    </ComboboxList>
  </Combobox>
</template>
