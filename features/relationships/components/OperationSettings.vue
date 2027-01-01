<script
  lang="ts"
  setup
  generic="T extends SyncPreferences | UnfollowPreferences"
>
import { i18n } from '#i18n'
import HelpDisclosure from '~/components/shared/HelpDisclosure.vue'
import { Button } from '~/components/ui/button'
import { Field } from '~/components/ui/field'
import { Label } from '~/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import { SYNC_CHOICES } from '../constants/syncPreferences'
import { UNFOLLOW_RANGES } from '../constants/unfollow'
import type { SyncPreferences } from '../schemas/syncPreferences'
import type { UnfollowPreferences } from '../schemas/unfollow'

/**
 * Settings are shared with selection and execution in the parent.
 */
interface Props<P> {
  /**
   * Last committed choices.
   */
  preferences: P
  /**
   * Block edits until storage is available and idle.
   */
  disabled: boolean
}

const props = defineProps<Props<T>>()

/**
 * Store one complete set of validated choices at a time.
 */
const emit = defineEmits<{
  save: [preferences: T]
  reset: []
}>()

/**
 * Boolean settings follow the numeric selectors in the form.
 */
const UNFOLLOW_SWITCHES = ['continueOnFailure', 'autoSync'] as const
/**
 * Keep the account limit first and display the full range in each select.
 */
const UNFOLLOW_FIELDS = (
  ['limit', 'intervalSeconds', 'loadSeconds', 'resultSeconds'] as const
).map(key => {
  const [min, max] = UNFOLLOW_RANGES[key]

  return {
    key,
    label: `unfollow.${key}Label` as const,
    unit:
      key === 'limit'
        ? ('unfollow.people' as const)
        : ('unfollow.seconds' as const),
    values: Array.from({ length: max - min + 1 }, (_, index) => min + index),
  }
})
/**
 * Show scroll controls before page and idle deadlines.
 */
const SYNC_FIELDS = (
  ['intervalMs', 'screens', 'loadSeconds', 'idleSeconds'] as const
).map(key => ({
  key,
  label: `followingSync.${key}` as const,
  unit:
    key === 'intervalMs'
      ? ('followingSync.milliseconds' as const)
      : key === 'screens'
        ? ('followingSync.viewports' as const)
        : ('unfollow.seconds' as const),
  values: SYNC_CHOICES[key],
}))

/**
 * Both forms keep a stable operation throughout their mounted lifetime.
 */
const isSync = 'screens' in props.preferences
/**
 * Localized labels for the selected operation.
 */
const scope = isSync ? 'followingSync' : 'unfollow'
/**
 * Available numeric choices for this operation.
 */
const fields = isSync ? SYNC_FIELDS : UNFOLLOW_FIELDS
/**
 * Toggle keys for the selected settings group.
 */
const switches = isSync
  ? (['background', 'adaptive', 'autoClose'] as const)
  : UNFOLLOW_SWITCHES

/**
 * Read the current value from the operation that owns the rendered field.
 * @param key - Field in the active settings group.
 * @returns Stored number or switch state.
 */
function readValue(key: string) {
  const values: Record<string, number | boolean> = props.preferences

  return values[key]
}
</script>

<template>
  <section>
    <Field
      v-for="{ key, values, label, unit } in fields"
      :key
      orientation="horizontal"
      class="grid grid-cols-[minmax(0,1fr)_minmax(8rem,min(46%,11rem))] items-center gap-4 border-b py-3"
    >
      <Label
        :for="`${scope}-${key}`"
        class="text-sm"
        >{{ i18n.t(label) }}</Label
      >
      <Select
        @update:model-value="
          emit('save', { ...preferences, [key]: Number($event) })
        "
        :model-value="Number(readValue(key))"
        :disabled
      >
        <SelectTrigger
          :id="`${scope}-${key}`"
          class="text-xs"
          ><SelectValue>{{
            i18n.t(unit, [String(readValue(key))])
          }}</SelectValue></SelectTrigger
        >
        <SelectContent position="popper">
          <SelectItem
            v-for="n in values"
            :key="n"
            :value="n"
            >{{ i18n.t(unit, [String(n)]) }}</SelectItem
          >
        </SelectContent>
      </Select>
    </Field>
    <Field
      v-for="key in switches"
      :key
      orientation="horizontal"
      class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b py-3"
    >
      <Label
        :for="`${scope}-${key}`"
        class="text-sm/relaxed"
        >{{
          i18n.t(
            key !== 'continueOnFailure' && key !== 'autoSync'
              ? `followingSync.${key}`
              : `unfollow.${key}`,
          )
        }}</Label
      >
      <Switch
        @update:model-value="emit('save', { ...preferences, [key]: $event })"
        :disabled
        :model-value="Boolean(readValue(key))"
        :id="`${scope}-${key}`"
        class="justify-self-end"
      />
    </Field>
    <div class="flex justify-between items-start gap-3 pt-3">
      <HelpDisclosure :title="i18n.t(`${scope}.rules`)"
        ><p>{{ i18n.t(`${scope}.help`) }}</p></HelpDisclosure
      >
      <Button
        @click="emit('reset')"
        :disabled
        variant="ghost"
        size="sm"
        >{{ i18n.t('unfollow.reset') }}</Button
      >
    </div>
  </section>
</template>
