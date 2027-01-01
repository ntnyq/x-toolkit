<script lang="ts" setup>
import { i18n } from '#i18n'
import LabeledField from '~/components/shared/LabeledField.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import {
  Combobox,
  ComboboxAnchor,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxViewport,
} from '~/components/ui/combobox'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { Slider } from '~/components/ui/slider'
import { Switch } from '~/components/ui/switch'
import { Textarea } from '~/components/ui/textarea'
import { label, languageName } from '../client'
import { useAiSettingsDraft } from '../composables/useAiSettingsDraft'
import { PRESETS } from '../constants/presets'
import { DEFAULT_TEMPLATE, SYSTEM_PROMPT } from '../constants/prompts'
import { getProviderIcons, PROVIDER_ICONS } from '../constants/providerIcons'
import { REGIONS } from '../constants/regions'
import { getShortcut } from '../utils/actions'
import AiSelect from './AiSelect.vue'
import Personalization from './Personalization.vue'
import PreferenceGroup from './PreferenceGroup.vue'
import ProviderFields from './ProviderFields.vue'
import ShortcutFields from './ShortcutFields.vue'
import WritingFields from './WritingFields.vue'

/**
 * Share one draft across connection fields, writing preferences and preview.
 */
const {
  settings,
  secrets,
  account,
  handle,
  prefs,
  addAccount,
  removeAccount,
  preset,
  usage,
  status,
  pending,
  choices,
  testProvider,
  sample,
  samplePost,
  isReady,
  revealed,
  selectedModel,
  prompt,
  clearConsent,
  clearData,
  testTemplate,
  addProvider,
  resetCredentials,
  save,
  reload,
} = useAiSettingsDraft()

/**
 * Keep the privacy panel accessible from the first-use prompt.
 */
const privacyRef = useTemplateRef('privacyRef')

/**
 * Share each connection's logo across its models and selected value.
 */
const iconByProviderId = computed(() =>
  getProviderIcons(settings.value.providers),
)

/**
 * Open the privacy group before scrolling to the consent controls.
 */
const isPrivacyRequested = new URLSearchParams(location.search).has('privacy')

/**
 * Expression rules with selectable levels.
 */
const TEXT_RULES = ['emoji', 'slang', 'abbreviations'] as const
/**
 * Language variants may also be entered as free text.
 */
const REGION_OPTIONS = Object.values(REGIONS).flat()
/**
 * Optional wording controls, independent of the overall style.
 */
const LEVELS = ['preserve', 'avoid', 'moderate', 'natural']
/**
 * Optional output constraints.
 */
const FLAGS = [
  'terms',
  'lines',
  'restrained',
  'noDash',
  'noIntro',
  'lowercase',
] as const

onMounted(async () => {
  await reload()

  if (isPrivacyRequested) {
    await nextTick()
    privacyRef.value?.scrollIntoView()
  }
})
</script>

<template>
  <section
    v-if="isReady"
    class="ai-options grid grid-cols-1 gap-4.5 wrap-anywhere text-sm"
  >
    <header class="flex items-center justify-between gap-2">
      <h2 class="text-xl font-semibold">{{ label('title') }}</h2>
      <div class="flex items-center gap-1 text-muted-foreground">
        <Label for="ai-enabled">{{
          label(settings.enabled ? 'on' : 'off')
        }}</Label>
        <Switch
          v-model="settings.enabled"
          :aria-label="label('title')"
          id="ai-enabled"
          class="h-5 w-8.5 data-[state=unchecked]:bg-[#bcc7cf] dark:data-[state=unchecked]:bg-muted-foreground"
        />
      </div>
    </header>
    <p class="text-muted-foreground">{{ label('disclosure') }}</p>
    <div
      class="grid min-w-0 grid-cols-1 gap-4 rounded-xl border border-[light-dark(#bdd9ef,#164263)] bg-[light-dark(#f4f9fe,#0b1c2a)] p-4 sm:px-6 sm:py-5.5"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-[17px] font-semibold">{{ label('connection') }}</h3>
        <span
          class="text-[13px] text-highlight-foreground"
          role="status"
        >
          <component
            v-if="selectedModel"
            :is="iconByProviderId.get(selectedModel.provider.id)"
            aria-hidden="true"
            class="mr-2 inline-block size-4 align-text-bottom"
          />{{
            selectedModel?.label
            || label(settings.providers.length ? 'model' : 'noModel')
          }}
        </span>
      </div>
      <p
        v-if="!selectedModel"
        class="text-muted-foreground"
      >
        {{ label('setupHint') }}
      </p>
      <div class="row">
        <AiSelect
          v-model="preset"
          :label="label('providers')"
          :options="
            PRESETS.map(([name], value) => ({
              value,
              icon: PROVIDER_ICONS[name],
              label: name === 'Custom' ? label('custom') : name,
            }))
          "
          class="flex-1 basis-36"
        />
        <Button @click="addProvider">{{ label('addProvider') }}</Button>
      </div>
      <ProviderFields
        @remove="settings.providers.splice(index, 1)"
        @reset-credentials="resetCredentials"
        @test="testProvider"
        v-model="settings.providers[index]!"
        v-model:credentials="secrets[provider.id]!"
        v-model:revealed="revealed[provider.id]"
        v-model:default-model="prefs.model"
        v-for="(provider, index) in settings.providers"
        :key="provider.id"
        :icon="iconByProviderId.get(provider.id)"
        :choices="choices[provider.id]"
        :is-testing="!!pending"
      />
    </div>
    <div>
      <h3 class="mt-2.5 mb-1.5 text-base font-semibold">
        {{ label('preferences') }}
      </h3>
      <PreferenceGroup
        :title="label('scope')"
        :summary="account ? `@${account}` : label('allAccounts')"
      >
        <div class="row">
          <AiSelect
            v-model="account"
            :label="label('scope')"
            :options="[
              { value: '', label: label('general') },
              ...settings.accounts.map(a => ({
                value: a.account,
                label: a.account,
              })),
            ]"
            class="flex-1 basis-36"
          />
          <Input
            v-model="handle"
            class="max-w-40"
            placeholder="@"
          /><Button
            @click="addAccount"
            variant="secondary"
            >{{ label('add') }}</Button
          >
          <Button
            @click="removeAccount"
            v-if="account"
            variant="ghost"
            >{{ label('remove') }}</Button
          >
        </div>
      </PreferenceGroup>
      <PreferenceGroup
        :title="label('writing')"
        :summary="
          i18n.t('ai.writingSummary', [
            languageName(prefs.language),
            label(prefs.style),
          ])
        "
      >
        <WritingFields
          v-model="prefs"
          :settings
          section="language"
        />
        <div class="ai-fields">
          <LabeledField
            v-slot="{ id }"
            :label="label('fallback')"
            ><Input
              v-model="prefs.fallback"
              :id
          /></LabeledField>
          <LabeledField
            v-slot="{ id }"
            :label="label('meaning')"
            ><Input
              v-model="prefs.meaning"
              :placeholder="activeLocale"
              :id
          /></LabeledField>
          <div>
            <Label for="ai-region">{{ label('region') }}</Label>
            <!-- The draft accepts free text as well as the suggested variants. -->
            <Combobox
              v-model="prefs.region"
              :reset-search-term-on-blur="false"
              :reset-search-term-on-select="false"
              :reset-model-value-on-clear="false"
              open-on-click
            >
              <ComboboxAnchor
                class="rounded-lg border border-input bg-background focus-within:ring-2 focus-within:ring-ring [&>div]:border-0"
              >
                <ComboboxInput
                  v-model="prefs.region"
                  :placeholder="label('regionHint')"
                  id="ai-region"
                />
              </ComboboxAnchor>
              <ComboboxList>
                <ComboboxViewport class="p-1">
                  <ComboboxItem
                    v-if="
                      prefs.region && !REGION_OPTIONS.includes(prefs.region)
                    "
                    :key="prefs.region"
                    :value="prefs.region"
                    class="break-all"
                    >{{ prefs.region }}</ComboboxItem
                  >
                  <ComboboxItem
                    v-for="code in REGION_OPTIONS"
                    :key="code"
                    :value="code"
                    >{{ code }}</ComboboxItem
                  >
                </ComboboxViewport>
              </ComboboxList>
            </Combobox>
          </div>
        </div>
        <CollapsibleSection>
          <template #title>{{ label('region') }}</template>
          <div class="ai-fields">
            <Label
              v-for="(variants, code) in REGIONS"
              :key="code"
            >
              {{ languageName(code) }}
              <AiSelect
                v-model="prefs.regions[code]"
                :label="languageName(code)"
                :placeholder="label('selectRegion')"
                :options="[
                  { value: '', label: label('preserve') },
                  ...variants.map(value => ({
                    value,
                    label: languageName(value),
                  })),
                ]"
              />
            </Label>
          </div>
        </CollapsibleSection>
        <Personalization v-model="prefs" />
        <CollapsibleSection>
          <template #title>{{ label('style') }}</template>
          <div class="ai-fields">
            <LabeledField
              v-slot="{ id }"
              :label="label('length')"
              ><Input
                v-model="prefs.length"
                :placeholder="label('lengthHint')"
                :id
            /></LabeledField>
            <Label
              >{{ label('formality') }} {{ prefs.formality
              }}<Slider
                @update:model-value="
                  prefs.formality = $event?.[0] ?? prefs.formality
                "
                :model-value="[prefs.formality]"
                :aria-label="label('formality')"
                :min="1"
                :max="5"
                class="mt-2"
            /></Label>
            <Label
              v-for="s in TEXT_RULES"
              :key="s"
              >{{ s === 'emoji' ? 'Emoji' : label(s)
              }}<AiSelect
                v-model="prefs[s]"
                :label="s === 'emoji' ? 'Emoji' : label(s)"
                :options="
                  LEVELS.map(value => ({ value, label: label(value) }))
                "
            /></Label>
            <Label
              v-for="s in FLAGS"
              :key="s"
              ><Checkbox v-model="prefs[s]" /> {{ label(s) }}</Label
            >
          </div>
        </CollapsibleSection>
        <LabeledField
          v-slot="{ id }"
          :label="label('instruction')"
          ><Textarea
            v-model="prefs.instruction"
            :placeholder="label('instructionHint')"
            :id
            class="placeholder-shown:field-sizing-content"
        /></LabeledField>
        <LabeledField
          v-slot="{ id }"
          :label="label('glossary')"
          ><Textarea
            v-model="prefs.glossary"
            :placeholder="label('glossaryHint')"
            :id
            class="placeholder-shown:field-sizing-content"
        /></LabeledField>
        <fieldset>
          <legend>{{ label('profile') }}</legend>
          <div
            v-for="(p, i) in settings.profiles"
            :key="i"
          >
            <Input
              v-model="p.name"
              :placeholder="label('name')"
            /><Textarea
              v-model="p.text"
              :aria-label="label('profile')"
              :placeholder="label('profileHint')"
              class="placeholder-shown:field-sizing-content"
            /><Button
              @click="settings.profiles.splice(i, 1)"
              variant="ghost"
              >{{ label('remove') }}</Button
            >
          </div>
          <Button
            @click="settings.profiles.push({ name: '', text: '' })"
            variant="outline"
            >{{ label('add') }}</Button
          >
        </fieldset>
      </PreferenceGroup>
      <PreferenceGroup
        :title="label('generation')"
        :summary="
          i18n.t('ai.generationSummary', [
            label(prefs.context === 'post' ? 'postOnly' : prefs.context),
            prefs.count,
          ])
        "
      >
        <WritingFields
          v-model="prefs"
          :settings
          section="generation"
        />
        <Label><Checkbox v-model="prefs.quick" /> {{ label('quick') }}</Label>
      </PreferenceGroup>
      <PreferenceGroup
        :title="label('keysAndTemplate')"
        :summary="
          prefs.shortcuts
            ? i18n.t('ai.keySummary', [
                getShortcut(prefs, 'generate').replaceAll('+', ' + '),
              ])
            : label('keysOff')
        "
      >
        <ShortcutFields v-model="prefs" />
        <h4 class="font-semibold">{{ label('template') }}</h4>
        <p v-pre>
          {{input}} {{sourceLanguage}} {{targetLanguage}} {{post}}
          {{postLanguage}} {{conversation}} {{quotedPost}} {{style}} {{profile}}
          {{maxLength}} {{instruction}}
        </p>
        <Textarea v-model="prefs.template" /><Button
          @click="prefs.template = DEFAULT_TEMPLATE"
          variant="outline"
          >{{ label('reset') }}</Button
        >
        <LabeledField
          v-slot="{ id }"
          :label="label('preview')"
          ><Input
            v-model="sample"
            :id
        /></LabeledField>
        <LabeledField
          v-slot="{ id }"
          :label="label('post')"
          ><Textarea
            v-model="samplePost"
            :id
        /></LabeledField>
        <pre
          >{{ SYSTEM_PROMPT }}{{ '\n'
          }}{{ JSON.stringify(JSON.parse(prompt), null, 2) }}</pre>
        <Button
          @click="testTemplate"
          :disabled="!!pending"
          variant="outline"
          >{{ label('save') }} · {{ label('test') }}</Button
        >
      </PreferenceGroup>
      <div ref="privacyRef">
        <PreferenceGroup
          :title="label('privacyUsage')"
          :summary="label('privacySummary')"
          :default-open="isPrivacyRequested"
        >
          <p>{{ label('retention') }}</p>
          <Label
            ><Checkbox v-model="settings.confirmEach" />
            {{ label('confirmEach') }}</Label
          >
          <Label
            ><Checkbox v-model="prefs.rememberLanguages" />
            {{ label('remember') }}</Label
          >
          <Label
            ><Checkbox v-model="settings.trackUsage" />
            {{ label('track') }}</Label
          >
          <Button
            @click="clearConsent(provider)"
            v-for="provider in settings.providers"
            :key="provider.id"
            variant="outline"
            >{{ label('forget') }} · {{ provider.name }}</Button
          >
          <p>{{ label('usage') }} · {{ usage.calls }} / {{ usage.tokens }}</p>
          <div
            v-for="row in usage.models"
            :key="row.provider + row.model"
          >
            {{
              settings.providers.find(p => p.id === row.provider)?.name || '—'
            }}
            / {{ row.model }} · {{ row.calls }} / {{ row.tokens }}
          </div>
          <Button
            @click="clearData"
            variant="outline"
            >{{ label('clearData') }}</Button
          >
        </PreferenceGroup>
      </div>
    </div>
    <footer
      class="sticky bottom-0 flex items-center justify-end gap-3 border-t bg-background py-3"
    >
      <output class="max-h-32 overflow-auto">{{ status }}</output>
      <Button
        @click="reload"
        v-if="!pending"
        variant="ghost"
        >{{ label('cancel') }}</Button
      >
      <Button
        @click="pending.abort()"
        v-if="pending"
        >{{ label('cancel') }}</Button
      ><Button
        @click="save()"
        v-else
        >{{ label('save') }}</Button
      >
    </footer>
  </section>
</template>

<style scoped>
fieldset,
.ai-options :deep([data-slot='collapsible-section']) {
  min-width: 0;
  border: 1px solid var(--xtk-line, var(--xtk-default-line));
  border-radius: 12px;
  padding: 16px;
  display: grid;
  gap: 12px;
}
.ai-options :deep([data-slot='collapsible-section']) {
  margin-top: 10px;
}
.ai-options :deep([data-slot='collapsible-content'] > * + *) {
  margin-top: 12px;
}
legend {
  padding: 0 6px;
}
.ai-options :deep(.row [data-slot='button']) {
  max-width: 100%;
  height: auto;
  white-space: normal;
}
legend,
.ai-options :deep([data-slot='collapsible-trigger']) {
  font-weight: 600;
  cursor: pointer;
}
.ai-options :deep(.row) {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.ai-options :deep(.ai-fields) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
  gap: 12px;
}
.ai-options :deep(.ai-fields > div),
.ai-options :deep(label) {
  display: block;
  min-width: 0;
  line-height: 1.8;
}
.ai-options :deep(label:has(> [data-slot='checkbox'])) {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ai-options :deep([data-slot='input']) {
  background: var(--xtk-input, var(--xtk-default-input));
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--xtk-line, var(--xtk-default-line));
  border-radius: 8px;
  padding: 6px 9px;
}
.ai-options :deep(input[type='search']) {
  width: 100%;
}
pre,
output {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
