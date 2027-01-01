<script lang="ts" setup>
import LabeledField from '~/components/shared/LabeledField.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { Textarea } from '~/components/ui/textarea'
import { label } from '../client'
import AiSelect from './AiSelect.vue'
import type { Component } from 'vue'
import type { Credentials, Provider } from '../types'

/**
 * Connection-specific discovery and presentation state.
 */
defineProps<{
  /**
   * Logo selected by endpoint and provider name.
   */
  icon?: Component
  /**
   * Model IDs returned by the latest discovery request.
   */
  choices?: string[]
  /**
   * Prevent overlapping connection tests.
   */
  isTesting: boolean
}>()

/**
 * Delegate persistence, endpoint changes and network requests to the owner.
 */
const emit = defineEmits<{
  remove: []
  resetCredentials: [provider: Provider]
  test: [provider: Provider, model?: string, probe?: boolean]
}>()

/**
 * Live non-secret configuration for a single connection.
 */
const provider = defineModel<Provider>({ required: true })
/**
 * Secret fields are replaced whenever the endpoint changes.
 */
const credentials = defineModel<Credentials>('credentials', { required: true })
/**
 * Reveal the key only for the currently edited connection.
 */
const isRevealed = defineModel<boolean>('revealed')
/**
 * Default model for the currently selected account.
 */
const defaultModel = defineModel<string>('defaultModel', { required: true })

/**
 * Supported API dialects.
 */
const PROTOCOLS = ['OpenAI', 'Anthropic', 'Gemini', 'Azure OpenAI']
/**
 * Credential locations.
 */
const STORAGE_MODES = ['session', 'local', 'none']
</script>

<template>
  <CollapsibleSection default-open>
    <template #title>
      <component
        :is="icon"
        aria-hidden="true"
        class="mr-2 inline-block size-4 align-text-bottom"
      />{{ provider.name }} · {{ provider.models.length }} · {{ provider.url }}
    </template>
    <div class="row">
      <Label
        ><Checkbox v-model="provider.enabled" /> {{ label('enabled') }}</Label
      ><Button
        @click="emit('remove')"
        variant="outline"
        >{{ label('remove') }}</Button
      >
    </div>
    <div class="ai-fields">
      <LabeledField
        v-slot="{ id }"
        :label="label('name')"
        ><Input
          v-model="provider.name"
          :id
      /></LabeledField>
      <Label
        >API<AiSelect
          v-model="provider.protocol"
          :options="PROTOCOLS.map(value => ({ value, label: value }))"
          label="API"
      /></Label>
    </div>
    <LabeledField
      v-slot="{ id }"
      :label="label('apiBaseUrl')"
      ><Input
        @input="emit('resetCredentials', provider)"
        v-model.trim="provider.url"
        :id
    /></LabeledField>
    <LabeledField
      v-slot="{ id }"
      :label="label('apiKey')"
    >
      <AiSelect
        v-model="provider.storage"
        :options="STORAGE_MODES.map(value => ({ value, label: label(value) }))"
        :label="label('apiKey')"
        :id="provider.storage === 'none' ? id : undefined"
      />
      <Input
        v-model="credentials.key"
        v-if="provider.storage !== 'none'"
        :type="isRevealed ? 'text' : 'password'"
        :id
        autocomplete="new-password"
      />
    </LabeledField>
    <Label v-if="provider.storage !== 'none'"
      ><Checkbox v-model="isRevealed" /> {{ label('showKey') }}</Label
    >
    <CollapsibleSection>
      <template #title>{{ label('advanced') }}</template>
      <div class="ai-fields">
        <LabeledField
          v-slot="{ id }"
          :label="label('temperature')"
          ><Input
            v-model="provider.temperature"
            :id
            inputmode="decimal"
        /></LabeledField>
        <LabeledField
          v-slot="{ id }"
          :label="label('maxTokens')"
          ><Input
            v-model="provider.tokens"
            :id
            inputmode="numeric"
        /></LabeledField>
        <LabeledField
          v-slot="{ id }"
          :label="label('timeout')"
          ><Input
            v-model.number="provider.timeout"
            :id
            type="number"
            min="1"
            max="600"
        /></LabeledField>
        <Label
          >{{ label('backup')
          }}<AiSelect
            v-model="provider.backup"
            :label="label('backup')"
            :options="[
              { value: '', label: '—' },
              ...provider.models
                .filter(model => model.id)
                .map(model => ({
                  value: model.id,
                  icon,
                  label: model.name || model.id,
                  disabled: model.hidden,
                })),
            ]"
        /></Label>
        <small>{{ label('omit') }}</small>
        <Label
          ><Checkbox v-model="provider.stream" /> {{ label('stream') }}</Label
        >
        <Label
          ><Checkbox v-model="provider.retry" /> {{ label('retry') }}</Label
        >
      </div>
      <LabeledField
        v-slot="{ id }"
        :label="label('path')"
        ><Input
          v-model="provider.path"
          :id
      /></LabeledField>
      <LabeledField
        v-slot="{ id }"
        :label="label('headers')"
        ><Input
          v-model="credentials.headers"
          :id
          type="password"
      /></LabeledField>
      <LabeledField
        v-slot="{ id }"
        :label="label('params')"
        ><Textarea
          v-model="credentials.params"
          :id
      /></LabeledField>
    </CollapsibleSection>
    <div class="row">
      <Button
        @click="emit('test', provider, undefined, true)"
        :disabled="isTesting"
        variant="outline"
        >{{ label('save') }} · {{ label('connectOnly') }}</Button
      >
      <Button
        @click="emit('test', provider)"
        :disabled="isTesting"
        variant="outline"
        >{{ label('save') }} · {{ label('connect') }}</Button
      >
      <Button
        @click="
          provider.models.push({
            id: '',
            name: '',
            favorite: false,
            hidden: false,
          })
        "
        variant="secondary"
        >+ {{ label('addModel') }}</Button
      >
    </div>
    <AiSelect
      @update:model-value="
        $event
        && provider.models.push({
          id: $event,
          name: '',
          favorite: false,
          hidden: false,
        })
      "
      v-if="choices?.length"
      :placeholder="label('add')"
      :label="label('add')"
      :options="
        (choices || []).map(value => ({
          value,
          icon,
          label: value,
          disabled: provider.models.some(model => model.id === value),
        }))
      "
      model-value=""
    />
    <div
      v-for="(model, modelIndex) in provider.models"
      :key="modelIndex"
      class="my-3 grid gap-2 rounded-md bg-muted/40 p-2"
    >
      <div class="ai-fields">
        <Input
          v-model.trim="model.id"
          :placeholder="label('modelId')"
        /><Input
          v-model="model.name"
          :placeholder="label('name')"
        />
      </div>
      <div class="row">
        <Label
          ><Checkbox v-model="model.favorite" /> {{ label('favorite') }}</Label
        >
        <Label><Checkbox v-model="model.hidden" /> {{ label('hidden') }}</Label>
        <Button
          @click="
            provider.models.splice(
              modelIndex - 1,
              0,
              ...provider.models.splice(modelIndex, 1),
            )
          "
          :disabled="!modelIndex"
          size="sm"
          variant="outline"
          >↑</Button
        >
        <Button
          @click="
            provider.models.splice(
              modelIndex + 1,
              0,
              ...provider.models.splice(modelIndex, 1),
            )
          "
          :disabled="modelIndex === provider.models.length - 1"
          variant="outline"
          size="sm"
          >↓</Button
        >
        <Button
          @click="defaultModel = `${provider.id}/${model.id}`"
          :disabled="!provider.enabled || !model.id || model.hidden"
          :variant="
            defaultModel === `${provider.id}/${model.id}`
              ? 'default'
              : 'outline'
          "
          size="sm"
          >{{ label('defaults') }}</Button
        >
        <Button
          @click="emit('test', provider, model.id)"
          :disabled="!model.id || isTesting"
          size="sm"
          variant="outline"
          >{{ label('save') }} · {{ label('test') }}</Button
        >
        <Button
          @click="provider.models.splice(modelIndex, 1)"
          size="sm"
          variant="ghost"
          >{{ label('remove') }}</Button
        >
      </div>
    </div>
  </CollapsibleSection>
</template>
