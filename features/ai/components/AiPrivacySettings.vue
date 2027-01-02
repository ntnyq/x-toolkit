<script lang="ts" setup>
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Label } from '~/components/ui/label'
import { label } from '../client'
import PreferenceGroup from './PreferenceGroup.vue'
import type { AiUsage, Provider } from '../types'

defineProps<{
  /**
   * Connections whose consent can be revoked.
   */
  providers: Provider[]
  /**
   * Local counters without prompt text.
   */
  usage: AiUsage
  /**
   * Open the panel for direct privacy links.
   */
  isPrivacyRequested: boolean
}>()

/**
 * Delegate consent and usage changes to the settings draft.
 */
const emit = defineEmits<{
  /**
   * Remove consent for a single connection.
   */
  clearConsent: [provider: Provider]
  /**
   * Clear local assistant data.
   */
  clearData: []
}>()

/**
 * Require approval before sending a request.
 */
const confirmEach = defineModel<boolean>('confirmEach', { required: true })
/**
 * Retain preferred languages for the selected account.
 */
const rememberLanguages = defineModel<boolean>('rememberLanguages', {
  required: true,
})
/**
 * Keep local token counters.
 */
const trackUsage = defineModel<boolean>('trackUsage', { required: true })
</script>

<template>
  <PreferenceGroup
    :title="label('privacyUsage')"
    :summary="label('privacySummary')"
    :default-open="isPrivacyRequested"
  >
    <p>{{ label('retention') }}</p>
    <Label><Checkbox v-model="confirmEach" /> {{ label('confirmEach') }}</Label>
    <Label
      ><Checkbox v-model="rememberLanguages" /> {{ label('remember') }}</Label
    >
    <Label><Checkbox v-model="trackUsage" /> {{ label('track') }}</Label>
    <Button
      @click="emit('clearConsent', provider)"
      v-for="provider in providers"
      :key="provider.id"
      variant="outline"
      >{{ label('forget') }} · {{ provider.name }}</Button
    >
    <p>{{ label('usage') }} · {{ usage.calls }} / {{ usage.tokens }}</p>
    <div
      v-for="row in usage.models"
      :key="row.provider + row.model"
    >
      {{ providers.find(p => p.id === row.provider)?.name || '—' }}
      / {{ row.model }} · {{ row.calls }} / {{ row.tokens }}
    </div>
    <Button
      @click="emit('clearData')"
      variant="outline"
      >{{ label('clearData') }}</Button
    >
  </PreferenceGroup>
</template>
