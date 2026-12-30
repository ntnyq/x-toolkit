<script lang="ts" setup>
import { useEventListener } from '@vueuse/core'
import * as v from 'valibot'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import SettingsSection from '~/components/shared/SettingsSection.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '~/components/ui/collapsible'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Slider } from '~/components/ui/slider'
import { Switch } from '~/components/ui/switch'
import { Textarea } from '~/components/ui/textarea'
import { MAX_MEDIA_PER_POST, MAX_POST_TEXT_LENGTH } from '~/constants/video'
import {
  FILENAME_PREVIEW_REQUEST,
  FILENAME_TOKEN_NAMES,
  MAX_FILENAME_TEMPLATE_LENGTH,
} from '~/features/preferences/constants/filename'
import { buildFilename } from '~/features/preferences/utils/filename'
import {
  DEFAULT_VIDEO_TITLE_TEMPLATE,
  normalizeVideoTitlePreferences,
  TITLE_TOKENS,
  validateVideoTitleTemplate,
  VideoTitlePreferencesSchema,
} from '~/schemas/preference/videoTitle'
import { createVideoTitleResolver } from '../utils/filename'
import {
  readVideoTitlePreferences,
  videoTitleSetting,
} from '../utils/preferences'
import type { VideoTitleFallbackReason } from 'video-title-extractor'

/**
 * Parent state and current fallback template.
 */
const props = defineProps<{
  /**
   * Saved regular template for unmatched sample posts.
   */
  template: string
  /**
   * Whether regular settings are still loading.
   */
  disabled: boolean
}>()

useEventListener(window, 'beforeunload', onBeforeUnload)

/**
 * Native caret position for inserting variables.
 */
const editorRef = useTemplateRef('editorRef')

/**
 * Editing state is isolated from both the saved policy and sample post.
 */
const draft = ref(normalizeVideoTitlePreferences())
/**
 * Last successful write, used to protect unsaved changes.
 */
const saved = shallowRef(JSON.stringify(draft.value))
/**
 * Prevent overlapping reads and writes.
 */
const isBusy = shallowRef(true)
/**
 * Sample input stays in memory and uses the same capture limit as actual posts.
 */
const text = shallowRef('《末日求生》第二季第3集（上）')
/**
 * Number of videos before selection.
 */
const mediaCount = shallowRef(1)

/**
 * Changed drafts require explicit saving like the regular template.
 */
const isDirty = computed(() => saved.value !== JSON.stringify(draft.value))
/**
 * Reject inverted bounds and malformed templates before preview or storage.
 */
const parsed = computed(() =>
  v.safeParse(VideoTitlePreferencesSchema, draft.value),
)
/**
 * Keep template errors specific to the invalid token or path.
 */
const validationError = computed(
  () =>
    validateVideoTitleTemplate(draft.value.filenameTemplate)
    || (parsed.value.success ? '' : 'videoTitle.invalid'),
)
/**
 * Use a fresh batch for each edit to avoid reusing a previous sample decision.
 */
const preview = computed(() => {
  if (!parsed.value.success || !draft.value.enabled) {
    return
  }

  const request = {
    ...FILENAME_PREVIEW_REQUEST,
    videoTitleContext: { text: text.value, mediaCount: mediaCount.value },
  }

  try {
    return createVideoTitleResolver(parsed.value.output)(request)
  } catch {
    return undefined
  }
})
/**
 * Match regular naming on misses, including the user's current saved template.
 */
const filename = computed(
  () =>
    preview.value?.filename
    ?? buildFilename(FILENAME_PREVIEW_REQUEST, props.template),
)

/**
 * Available variables in the insertion menu.
 */
const tokenNames = computed(() => [
  ...TITLE_TOKENS.map(token => ({
    token,
    label: i18n.t(`videoTitle.${token}`),
  })),
  ...FILENAME_TOKEN_NAMES.map(token => ({
    token,
    label: i18n.t(`filename.${token}`),
  })),
])
/**
 * Editable presets retain optional labels except in the compact format.
 */
const presets = computed(
  () =>
    [
      [i18n.t('videoTitle.standard'), DEFAULT_VIDEO_TITLE_TEMPLATE],
      [i18n.t('videoTitle.compact'), '{series}-{episodeRange}'],
      [i18n.t('filename.quality'), `${DEFAULT_VIDEO_TITLE_TEMPLATE}_{quality}`],
      [i18n.t('filename.author'), `{author}_${DEFAULT_VIDEO_TITLE_TEMPLATE}`],
      [i18n.t('filename.postId'), `${DEFAULT_VIDEO_TITLE_TEMPLATE}_{postId}`],
      [
        i18n.t('videoTitle.episodeTitle'),
        `${DEFAULT_VIDEO_TITLE_TEMPLATE}{episodeTitleLabel}`,
      ],
    ] as const,
)

/**
 * Keep a custom pattern editable while offering presets in the same menu.
 */
const selectedPreset = computed(
  () =>
    presets.value.find(
      ([, value]) => value === draft.value.filenameTemplate,
    )?.[0] ?? i18n.t('videoTitle.custom'),
)

/**
 * Supported episode widths, including unpadded numbers.
 */
const PADDING_OPTIONS = [0, 2, 3, 4] as const
/**
 * Basic filters for episodes and parts.
 */
const BASIC_RULES = [
  'requireEpisode',
  'allowEpisodeRange',
  'allowPart',
] as const
/**
 * Additional post and season constraints.
 */
const ADVANCED_RULES = ['requireSeason', 'allowMultipleMedia'] as const
/**
 * Optional numeric filters for the model.
 */
const BOUNDS = [
  'minEpisode',
  'maxEpisode',
  'minSeriesLength',
  'maxSeriesLength',
] as const
/**
 * Exact title lists edited one series per line.
 */
const LISTS = ['includeSeries', 'excludeSeries'] as const
/**
 * Fields shown for an accepted title.
 */
const RESULT_FIELDS = [
  'series',
  'season',
  'episode',
  'episodeEnd',
  'part',
  'episodeTitle',
] as const
/**
 * Model decision codes mapped to localized explanations.
 */
const REASONS = {
  'multiple-media': 'multipleMedia',
  'invalid-media-count': 'invalid',
  'post-too-long': 'postTooLong',
  'no-candidate': 'noCandidate',
  'low-confidence': 'lowConfidence',
  ambiguous: 'ambiguous',
  'series-too-short': 'length',
  'series-too-long': 'length',
  'series-not-included': 'seriesNotIncluded',
  'series-excluded': 'seriesExcluded',
  'missing-episode': 'missingEpisode',
  'missing-season': 'missingSeason',
  'episode-range': 'rangeDisabled',
  'episode-out-of-bounds': 'episodeOutOfBounds',
  part: 'partDisabled',
  rejected: 'error',
} as const satisfies Record<VideoTitleFallbackReason, string>

/**
 * Protect unsaved edits across tab closure.
 * @param event - Browser navigation request.
 */
function onBeforeUnload(event: BeforeUnloadEvent) {
  if (isDirty.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}

/**
 * Clearing the maximum length restores the model's default of 60 characters.
 * @param key - Numeric filter being edited.
 * @param input - Native number control with an optional empty value.
 */
function setBound(
  key: 'minEpisode' | 'maxEpisode' | 'minSeriesLength' | 'maxSeriesLength',
  input: HTMLInputElement,
) {
  if (input.value) {
    draft.value[key] = input.valueAsNumber
  } else if (key === 'maxSeriesLength') {
    draft.value.maxSeriesLength = 60
  } else {
    delete draft.value[key]
  }
}

/**
 * Insert a token without replacing text outside the current selection.
 * @param name - Bare placeholder name.
 */
function insertToken(name: string) {
  const input = editorRef.value?.inputElement

  if (!input) {
    return
  }

  input.focus()
  input.setRangeText(
    `{${name}}`,
    input.selectionStart ?? 0,
    input.selectionEnd ?? 0,
    'end',
  )
  draft.value.filenameTemplate = input.value
}

/**
 * Persist a validated plain object without sample text or Vue proxies.
 */
async function save() {
  if (!parsed.value.success || isBusy.value || props.disabled) {
    return
  }

  isBusy.value = true

  try {
    const policy = parsed.value.output

    await videoTitleSetting.setValue(policy)
    draft.value = policy
    saved.value = JSON.stringify(policy)
    toast.success(i18n.t('settings.saved'))
  } catch {
    toast.error(i18n.t('settings.saveFailed'))
  } finally {
    isBusy.value = false
  }
}

onMounted(async () => {
  try {
    draft.value = await readVideoTitlePreferences()
    saved.value = JSON.stringify(draft.value)
    isBusy.value = false
  } catch {
    toast.error(i18n.t('settings.readFailed'))
  }
})
</script>

<template>
  <SettingsSection
    :title="i18n.t('videoTitle.title')"
    icon="video"
  >
    <template #actions
      ><Switch
        v-model="draft.enabled"
        :disabled="disabled || isBusy"
        :aria-label="i18n.t('videoTitle.title')"
    /></template>
    <p class="text-xs/relaxed text-muted-foreground">
      {{ i18n.t('videoTitle.help') }}
    </p>
    <form @submit.prevent="save">
      <fieldset
        :disabled="disabled || isBusy"
        class="min-w-0 space-y-4 text-xs"
      >
        <template v-if="draft.enabled">
          <div class="flex flex-wrap items-center gap-3">
            <Label for="confidence">{{
              i18n.t('videoTitle.minConfidence')
            }}</Label>
            <Slider
              @update:model-value="
                draft.minConfidence = ($event?.[0] ?? 0) / 100
              "
              :model-value="[Math.round(draft.minConfidence * 100)]"
              :aria-label="i18n.t('videoTitle.minConfidence')"
              :max="100"
              :step="1"
              :disabled="disabled || isBusy"
              class="min-w-20 flex-1"
            />
            <Input
              @input="
                draft.minConfidence =
                  ($event.target as HTMLInputElement).valueAsNumber / 100
              "
              :model-value="Math.round(draft.minConfidence * 100)"
              id="confidence"
              type="number"
              class="w-20 shrink-0"
              min="0"
              max="100"
              required
            />%
          </div>
          <div class="flex flex-wrap gap-2 items-center justify-between">
            <Label for="title-pattern">{{
              i18n.t('videoTitle.template')
            }}</Label>
            <Select
              v-model="draft.filenameTemplate"
              :disabled="disabled || isBusy"
            >
              <SelectTrigger
                :aria-label="i18n.t('videoTitle.template')"
                class="w-40"
                ><SelectValue>{{ selectedPreset }}</SelectValue></SelectTrigger
              >
              <SelectContent
                ><SelectItem
                  v-for="[name, value] in presets"
                  :key="value"
                  :value
                  >{{ name }}</SelectItem
                ></SelectContent
              >
            </Select>
          </div>
          <Input
            v-model="draft.filenameTemplate"
            ref="editorRef"
            :maxlength="MAX_FILENAME_TEMPLATE_LENGTH"
            id="title-pattern"
            type="text"
            spellcheck="false"
            class="w-full font-mono text-xs md:text-xs"
          />
          <div class="flex flex-wrap gap-1.5">
            <HintTooltip
              v-for="{ token, label } in tokenNames"
              :key="token"
              :text="`{${token}}`"
              ><Button
                @click="insertToken(token)"
                type="button"
                size="sm"
                variant="secondary"
                class="h-7 px-2 text-xs"
                >{{ label }}</Button
              ></HintTooltip
            >
          </div>
          <p class="text-muted-foreground">{{ i18n.t('videoTitle.labels') }}</p>
          <div
            class="rounded-lg bg-secondary p-3 break-all"
            aria-live="polite"
          >
            {{ i18n.t('filename.preview') }}
            <p class="mt-1 font-mono">{{ filename }}</p>
          </div>
          <div class="flex items-center justify-between gap-2">
            <Label for="episode-padding">{{
              i18n.t('videoTitle.padding')
            }}</Label>
            <Select
              v-model="draft.episodePadding"
              :disabled="disabled || isBusy"
            >
              <SelectTrigger
                id="episode-padding"
                class="w-40"
                ><SelectValue
              /></SelectTrigger>
              <SelectContent
                ><SelectItem
                  v-for="n in PADDING_OPTIONS"
                  :key="n"
                  :value="n"
                  >{{ n || i18n.t('videoTitle.none') }}</SelectItem
                ></SelectContent
              >
            </Select>
          </div>
          <Label
            v-for="key in BASIC_RULES"
            :key
            class="flex items-center gap-2"
            ><Checkbox
              v-model="draft[key]"
              :disabled="disabled || isBusy"
            />{{ i18n.t(`videoTitle.${key}`) }}</Label
          >
          <Collapsible class="border-t pt-3">
            <CollapsibleTrigger
              class="group flex w-full items-center justify-between py-1 text-sm font-medium"
              >{{ i18n.t('videoTitle.advanced')
              }}<UiIcon
                name="chevronDown"
                class="size-4 text-muted-foreground group-data-[state=open]:rotate-180" /></CollapsibleTrigger
            ><CollapsibleContent class="space-y-4 pt-3">
              <Label
                v-for="key in ADVANCED_RULES"
                :key
                class="flex items-center gap-2"
                ><Checkbox
                  v-model="draft[key]"
                  :disabled="disabled || isBusy"
                />{{ i18n.t(`videoTitle.${key}`) }}</Label
              >
              <Label class="flex items-center gap-2"
                >{{ i18n.t('videoTitle.minConfidenceGap')
                }}<Input
                  @input="
                    draft.minConfidenceGap =
                      ($event.target as HTMLInputElement).valueAsNumber / 100
                  "
                  :model-value="Math.round(draft.minConfidenceGap * 100)"
                  type="number"
                  class="w-20 shrink-0"
                  min="0"
                  max="100"
                  required
                />%</Label
              >
              <div class="grid gap-3 sm:grid-cols-2">
                <Label
                  v-for="key in BOUNDS"
                  :key
                  class="flex items-center justify-between gap-2"
                  >{{ i18n.t(`videoTitle.${key}`) }}
                  <Input
                    @input="setBound(key, $event.target as HTMLInputElement)"
                    :model-value="draft[key] ?? ''"
                    type="number"
                    class="w-20 shrink-0"
                    min="1"
                  />
                </Label>
              </div>
              <p class="text-muted-foreground">
                {{ i18n.t('videoTitle.lists') }}
              </p>
              <div class="grid gap-3 sm:grid-cols-2">
                <Label
                  v-for="key in LISTS"
                  :key
                  >{{ i18n.t(`videoTitle.${key}`)
                  }}<Textarea
                    @update:model-value="
                      draft[key] = String($event).split('\n')
                    "
                    :model-value="draft[key].join('\n')"
                    class="mt-2 text-sm"
                    rows="3"
                  />
                </Label>
              </div> </CollapsibleContent
          ></Collapsible>
          <Collapsible class="border-t pt-3">
            <CollapsibleTrigger
              class="group flex w-full items-center justify-between py-1 text-sm font-medium"
              >{{ i18n.t('videoTitle.test')
              }}<UiIcon
                name="chevronDown"
                class="size-4 text-muted-foreground group-data-[state=open]:rotate-180" /></CollapsibleTrigger
            ><CollapsibleContent class="space-y-4 pt-3">
              <Label class="block leading-normal"
                >{{ i18n.t('videoTitle.text')
                }}<Textarea
                  v-model="text"
                  :maxlength="MAX_POST_TEXT_LENGTH"
                  class="mt-2 text-sm"
                  rows="3"
                />
              </Label>
              <Label class="flex items-center gap-2"
                >{{ i18n.t('videoTitle.count')
                }}<Input
                  @update:model-value="mediaCount = Number($event)"
                  :model-value="mediaCount"
                  :max="MAX_MEDIA_PER_POST"
                  type="number"
                  class="w-20 shrink-0"
                  min="1"
              /></Label>
              <div
                aria-live="polite"
                class="space-y-2 break-all rounded-lg bg-secondary p-3"
              >
                <template v-if="preview">
                  <p>
                    {{ i18n.t('videoTitle.confidence') }}
                    {{ (preview.result.confidence * 100).toFixed(2) }}% ·
                    {{ i18n.t('videoTitle.minConfidence') }}
                    {{ Math.round(draft.minConfidence * 100) }}%
                  </p>
                  <p v-if="preview.result.fallback">
                    {{ i18n.t('videoTitle.fallback') }} ·
                    {{ i18n.t(`videoTitle.${REASONS[preview.result.reason]}`) }}
                  </p>
                  <template v-else>
                    <strong>{{ i18n.t('videoTitle.success') }}</strong>
                    <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                      <template
                        v-for="key in RESULT_FIELDS"
                        :key
                        ><dt>{{ i18n.t(`videoTitle.${key}`) }}</dt>
                        <dd>{{ preview.result[key] ?? '—' }}</dd></template
                      >
                    </dl>
                  </template>
                </template>
                <p v-else>{{ i18n.t('videoTitle.error') }}</p>
                <p class="font-mono">{{ filename }}</p>
              </div>
            </CollapsibleContent></Collapsible
          >
        </template>
        <p
          v-if="validationError"
          role="alert"
          class="text-destructive"
        >
          {{
            validationError === 'videoTitle.missingSeries'
              ? i18n.t(validationError, { series: '{series}' })
              : i18n.t(validationError)
          }}
        </p>
        <div
          v-if="draft.enabled || isDirty"
          class="flex flex-wrap gap-2"
        >
          <Button
            :disabled="!!validationError || !isDirty"
            type="submit"
            size="sm"
            >{{ i18n.t('videoTitle.save') }}</Button
          >
          <Button
            @click="
              draft = {
                ...normalizeVideoTitlePreferences(),
                enabled: draft.enabled,
              }
            "
            type="button"
            size="sm"
            variant="outline"
            >{{ i18n.t('filename.reset') }}</Button
          >
        </div>
      </fieldset>
    </form>
  </SettingsSection>
</template>
