<script lang="ts" setup>
import { useEventListener } from '@vueuse/core'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import IconButton from '~/components/shared/IconButton.vue'
import SettingsSection from '~/components/shared/SettingsSection.vue'
import { Button } from '~/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '~/components/ui/collapsible'
import { Field } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { VideoTitleSettings } from '~/features/video-title'
import {
  DEFAULT_FILENAME_TEMPLATE,
  FILENAME_PREVIEW_REQUEST,
  FILENAME_TOKEN_NAMES,
  MAX_FILENAME_TEMPLATE_LENGTH,
} from '../constants/filename'
import { filenameTemplateSetting } from '../utils/downloadPreferences'
import { buildFilename, validateFilenameTemplate } from '../utils/filename'

/**
 * Saved template and form lock supplied by the settings page.
 */
const props = defineProps<{
  /**
   * Persisted filename template used to initialize and synchronize the draft.
   */
  template: string
  /**
   * Whether the parent settings view currently prevents saving.
   */
  disabled: boolean
}>()

useEventListener(window, 'beforeunload', onBeforeUnload)

/**
 * Provides access to the native selection when inserting a token.
 */
const inputRef = useTemplateRef('inputRef')

/**
 * Editable template, including whitespace until the user saves.
 */
const draft = shallowRef(props.template)
/**
 * Prevents a second write while the template is being saved.
 */
const isSaving = shallowRef(false)
/**
 * Token insertion or storage error cleared by the next edit.
 */
const saveError = shallowRef('')
/**
 * Last saved value used to detect unsaved edits.
 */
const savedTemplate = shallowRef(props.template)

/**
 * Ignores surrounding whitespace that would be trimmed on save.
 */
const isDirty = computed(() => draft.value.trim() !== savedTemplate.value)

/**
 * Translation key for the first invalid part, or an empty string.
 */
const validationError = computed(() => validateFilenameTemplate(draft.value))
/**
 * Sample filename generated with the same rules as a download.
 */
const filenamePreview = computed(() =>
  buildFilename(FILENAME_PREVIEW_REQUEST, draft.value),
)

/**
 * Localized descriptions of post and source attribution tokens.
 */
const tokenHelp = [
  i18n.t('filename.help', [
    '{author}',
    '{date}',
    '{postId}',
    '{index}',
    '{quality}',
  ]),
  i18n.t('filename.sources', ['{sourceAuthor}', '{sourcePostId}']),
].join(' ')

/**
 * Requests a browser warning before discarding unsaved changes.
 *
 * @param event - Page unload event to cancel when the template has unsaved edits.
 */
function onBeforeUnload(event: BeforeUnloadEvent) {
  if (isDirty.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}

/**
 * Wraps a bare token name in the delimiters used by the template.
 *
 * @param name - Placeholder name without the surrounding braces.
 */
function formatToken(name: string) {
  return `{${name}}`
}

/**
 * Replaces selected text or inserts at the caret if the result fits.
 *
 * @param name - Supported token name without braces.
 */
function insertToken(name: string) {
  const input = inputRef.value?.inputElement

  if (!input || input.disabled) {
    return
  }

  const token = formatToken(name)
  const start = input.selectionStart ?? input.value.length
  const end = input.selectionEnd ?? start

  input.focus()

  if (
    input.value.length - (end - start) + token.length
    > MAX_FILENAME_TEMPLATE_LENGTH
  ) {
    saveError.value = i18n.t('filename.tooLong')

    return
  }

  input.setRangeText(token, start, end, 'end')
  draft.value = input.value
  saveError.value = ''
}

/**
 * Focuses invalid input or persists the trimmed template when enabled.
 */
async function saveTemplate() {
  if (validationError.value) {
    inputRef.value?.inputElement?.focus()

    return
  }

  if (props.disabled || isSaving.value) {
    return
  }

  isSaving.value = true
  saveError.value = ''

  try {
    await filenameTemplateSetting.setValue(draft.value.trim())
    savedTemplate.value = draft.value.trim()
    toast.success(i18n.t('filename.saved'))
  } catch {
    saveError.value = i18n.t('filename.saveFailed')
  } finally {
    isSaving.value = false
  }
}

watch(
  () => props.template,
  value => {
    // Keep local edits when another view changes the saved template.
    if (!isDirty.value) {
      draft.value = value
    }

    savedTemplate.value = value
  },
)
watch(draft, () => {
  saveError.value = ''
})
</script>

<template>
  <SettingsSection
    :title="i18n.t('filename.template')"
    icon="file"
  >
    <form
      @submit.prevent="saveTemplate"
      class="space-y-3"
    >
      <Field
        :data-invalid="!!validationError"
        class="gap-3"
      >
        <Input
          v-model="draft"
          ref="inputRef"
          :disabled="disabled || isSaving"
          :aria-invalid="!!validationError"
          :aria-label="i18n.t('filename.template')"
          :spellcheck="false"
          :maxlength="MAX_FILENAME_TEMPLATE_LENGTH"
          id="filename-template"
          name="filename-template"
          aria-describedby="filename-help filename-error"
          autocomplete="off"
          class="w-full font-mono text-xs md:text-xs"
        />
        <Collapsible as-child
          ><fieldset
            :disabled="disabled || isSaving"
            class="min-w-0 space-y-2"
          >
            <legend
              class="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              {{ i18n.t('filename.variables') }}
              <CollapsibleTrigger as-child
                ><IconButton
                  :label="tokenHelp"
                  icon="help"
                  class="-my-1.5"
                />
              </CollapsibleTrigger>
            </legend>
            <span
              id="filename-help"
              class="sr-only"
              >{{ tokenHelp }}</span
            ><CollapsibleContent
              aria-hidden="true"
              class="text-xs/relaxed text-muted-foreground"
              >{{ tokenHelp }}</CollapsibleContent
            >
            <div class="flex flex-wrap gap-1.5">
              <HintTooltip
                v-for="token in FILENAME_TOKEN_NAMES"
                :key="token"
                :text="formatToken(token)"
                ><Button
                  @click="insertToken(token)"
                  type="button"
                  size="sm"
                  variant="outline"
                  class="h-9 md:h-7 border-0 bg-secondary px-2 text-xs shadow-none"
                >
                  {{ i18n.t(`filename.${token}`) }}
                  <code class="sr-only">{{ formatToken(token) }}</code>
                </Button></HintTooltip
              >
            </div>
          </fieldset></Collapsible
        >
        <p
          id="filename-error"
          role="alert"
          class="text-xs text-destructive empty:hidden"
        >
          {{ validationError ? i18n.t(validationError) : saveError }}
        </p></Field
      >
      <div
        v-if="!validationError"
        aria-live="polite"
        class="flex items-start gap-2 rounded-lg bg-highlight p-3 text-[13px] leading-relaxed text-highlight-foreground"
      >
        <UiIcon
          name="file"
          class="size-4"
        />
        <p class="min-w-0 break-all">
          <span class="mb-1 block">{{ i18n.t('filename.preview') }} </span
          >{{ filenamePreview }}
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <span class="order-last text-xs text-muted-foreground">{{
          i18n.t('filename.extension')
        }}</span>
        <Button
          :disabled="disabled || isSaving || !isDirty"
          type="submit"
          size="sm"
          >{{
            isSaving ? i18n.t('common.saving') : i18n.t('filename.save')
          }}</Button
        >
        <Button
          @click="draft = DEFAULT_FILENAME_TEMPLATE"
          :disabled="disabled || isSaving"
          type="button"
          variant="outline"
          size="sm"
          class="text-xs text-muted-foreground"
          >{{ i18n.t('filename.reset') }}</Button
        >
      </div>
    </form>
  </SettingsSection>
  <VideoTitleSettings
    :template="savedTemplate"
    :disabled
  />
</template>
