<script lang="ts" setup>
import { SlidersHorizontal, X } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { toRaw } from 'vue'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Checkbox, CheckboxGroup } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Label } from '~/components/ui/label'
import { Textarea } from '~/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { label, languageName, runRequest } from '../client'
import { useAssistantGeneration } from '../composables/useAssistantGeneration'
import { useAssistantShortcuts } from '../composables/useAssistantShortcuts'
import { EXPLANATIONS } from '../constants/editor'
import { AI_ACTIONS } from '../constants/messages'
import {
  ASSISTANT_MODES,
  COMPOSER_MODES,
  READING_MODES,
} from '../constants/modes'
import { MAX_PROMPT_SIZE, SYSTEM_PROMPT } from '../constants/prompts'
import { getShortcut } from '../utils/actions'
import {
  buildDraft,
  findExcerptRange,
  readDraft,
  replaceDraft,
} from '../utils/draft'
import { resolveLanguage } from '../utils/model'
import WritingFields from './WritingFields.vue'
import type { AssistantProps, Settings } from '../types'

const props = defineProps<AssistantProps>()

/**
 * Shared request state for panel controls and editor shortcuts.
 */
const generation = useAssistantGeneration({ props, resetDraft, apply })
const { handleKey } = useAssistantShortcuts({ props, apply, close, generation })

useEventListener(
  props.editor.closest('[data-composer]'),
  'focusin',
  handleThreadFocus,
)
useEventListener(props.editor, 'input', handleInput)

const {
  replacement,
  history,
  version,
  index,
  hasConsent,
  mode,
  task,
  batch,
  current,
  selectMode,
  selectCandidate,
  changeVersion,
  context,
  selected,
  isQuoted,
  draft,
  original,
  applied,
  fragment,
  appliedFragment,
  included,
  getTargetKey,
  capture,
  panelRef,
  isOpen,
  defaults,
  prefs,
  instruction,
  recent,
  adjustment,
  pending,
  partial,
  status,
  model,
  language,
  choices,
  isPostMissing,
  sources,
  limit,
  weight,
  target,
  prompt,
  canGenerate,
  isComposing,
  cancelGeneration,
  generate,
  regenerate,
} = generation

// Keep select menus in the same top-layer popover and closed shadow tree.
provideOverlayTarget(panelRef)

/**
 * The split button opens preferences directly. Generation starts with them collapsed.
 */
const isPreferencesOpen = shallowRef(false)

/**
 * Editor and menu surfaces share translation and summary commands.
 */
const modes = computed(() => (props.readOnly ? READING_MODES : COMPOSER_MODES))
/**
 * Annotations can be turned off individually to limit token consumption.
 */
const explanations = computed(() =>
  EXPLANATIONS.filter(key => prefs.value.annotations.includes(key)),
)

/**
 * Common adjustments kept visible without opening the extra menu.
 */
const PRIMARY_ADJUSTMENTS = ['brief', 'natural', 'friendly', 'casual']

/**
 * Quick adjustments applied to the current text.
 */
const ADJUSTMENTS = [
  'formal',
  'humorous',
  'tactful',
  'literal',
  'noEmoji',
  'noSlang',
  'rephrase',
]

/**
 * Keep the inactive post's history, but stop pending replacements on focus change.
 * @param event - Focus entering the shared thread composer.
 */
function handleThreadFocus(event: FocusEvent) {
  if (
    isOpen.value
    && event.target instanceof HTMLTextAreaElement
    && event.target !== props.editor
    && event.target.closest('[data-compose-post-id]')
  ) {
    close()
  }
}

/**
 * Invalidate stale selections on native input.
 */
function handleInput() {
  replacement.value = undefined
  draft.value = readDraft(props.editor)
  fragment.value = undefined

  // X can reuse an emptied composer after publishing.
  if (!draft.value && !isComposing.value) {
    resetDraft()

    return
  }

  if (pending.value || current.value) {
    status.value = 'changed'
  }
}

/**
 * Discard temporary preferences and results when X reuses an editor.
 */
function resetDraft() {
  close()
  prefs.value = structuredClone(toRaw(defaults.value))
  selected.value = [context.value.chain[0]?.id ?? '']
  isQuoted.value = false
  history.value = []
  original.value = ''
  applied.value = ''
  fragment.value = undefined
  appliedFragment.value = undefined
  version.value = -1
  index.value = 0
  adjustment.value = ''
  instruction.value = ''
  status.value = ''
}

/**
 * Open the language, style and model controls from the toolbar arrow.
 */
function togglePreferences() {
  if (isOpen.value && isPreferencesOpen.value) {
    close()

    return
  }

  if (!isOpen.value) {
    capture()
    isOpen.value = true
  }

  isPreferencesOpen.value = true
}

/**
 * Use the clicked candidate even if another response has keyboard focus.
 * @param value - Candidate index in the visible batch.
 * @param action - Explicit operation requested on this result.
 */
function handleCandidate(value: number, action: 'copy' | 'replace') {
  selectCandidate(value)

  if (action === 'copy') {
    copy()
  } else {
    apply()
  }
}

/**
 * Close the panel and discard any request owned by it.
 * @param dispose - Skip the parent callback while already unmounting.
 */
function close(dispose = false) {
  replacement.value = undefined
  cancelGeneration()
  isPreferencesOpen.value = false
  isOpen.value = false
  selectMode(
    props.readOnly ? ASSISTANT_MODES.translate : ASSISTANT_MODES.rewrite,
  )

  if (!dispose) {
    props.onClose?.()
  }
}

/**
 * Open settings in a privileged extension tab.
 */
function configure(privacy = false) {
  runRequest(
    {
      action: privacy ? AI_ACTIONS.privacy : AI_ACTIONS.settings,
      model: '',
      provider: '',
      destination: '',
      prompt: '',
      count: 1,
    },
    new AbortController().signal,
  ).catch(() => {
    status.value = 'network'
  })
}

/**
 * Save only preference fields, never the current draft or context.
 */
async function saveDefaults() {
  const { aiSettings, aiRevision } = await browser.storage.local.get([
    'aiSettings',
    'aiRevision',
  ])
  const settings = aiSettings as Settings
  const account = settings.accounts.find(a => a.account === props.handle)

  const next = structuredClone(toRaw(prefs.value))

  if (account) {
    account.preferences = next
  } else {
    settings.defaults = next
  }

  const saved = await props.persistDefaults(
    settings,
    typeof aiRevision === 'string' ? aiRevision : '',
  )

  if (saved) {
    defaults.value = next
  }

  status.value = saved ? 'saved' : 'settingsChanged'
}

/**
 * Replace only the target editor, retaining undo text even on failure.
 * @param restore - Restore the initial draft instead of the current result.
 */
function apply(restore = false) {
  const value = restore ? original.value : current.value?.text

  if (
    !value
    || isComposing.value
    || pending.value
    || props.readOnly
    || mode.value !== ASSISTANT_MODES.rewrite
    || batch.value?.mode !== ASSISTANT_MODES.rewrite
  ) {
    return
  }

  const before = readDraft(props.editor)
  const part = restore ? undefined : batch.value?.selection

  if (batch.value.targetId !== getTargetKey(props.readContext())) {
    status.value = 'changed'

    return
  }

  // Never turn a stale selection into a whole-post edit.
  const range = part ? findExcerptRange(props.editor, part) : undefined

  if (part && !range) {
    status.value = 'changed'

    return
  }

  if (restore && before !== applied.value) {
    status.value = 'changed'

    return
  }

  if (
    !restore
    && before !== batch.value.source
    && before !== applied.value
    && (replacement.value?.draft !== before
      || replacement.value.version !== version.value
      || replacement.value.index !== index.value)
  ) {
    replacement.value = {
      draft: before,
      version: version.value,
      index: index.value,
    }
    status.value = 'confirmReplace'

    return
  }

  replacement.value = undefined
  const expected = buildDraft(value, part)

  if (
    !replaceDraft(props.editor, value, range)
    || readDraft(props.editor) !== expected
  ) {
    status.value = 'failed'

    return
  }

  draft.value = expected

  if (restore) {
    fragment.value = appliedFragment.value
    appliedFragment.value = undefined
    original.value = ''
    applied.value = ''
  } else {
    // Keep the first source across repeated refinements of the same selection.
    if (
      before !== applied.value
      || part?.prefix !== appliedFragment.value?.prefix
      || part?.suffix !== appliedFragment.value?.suffix
    ) {
      original.value = before
      appliedFragment.value = part && {
        ...part,
        text: before.slice(
          part.prefix.length,
          before.length - part.suffix.length,
        ),
      }
    }

    applied.value = expected
    fragment.value = undefined
  }

  status.value = ''
  // React can roll back a rejected native edit on the following frame.
  requestAnimationFrame(() => {
    if (
      props.editor.isConnected
      && draft.value === expected
      && readDraft(props.editor) !== expected
    ) {
      draft.value = readDraft(props.editor)
      status.value = 'failed'
    }
  })
}

/**
 * Copy the selected result without HTML or provider metadata.
 */
async function copy() {
  try {
    await navigator.clipboard.writeText(current.value?.text || '')
    status.value = 'copied'
  } catch {
    status.value = 'failed'
  }
}

onUnmounted(() => {
  close(true)
})

defineExpose({
  /**
   * Open the reply panel without submitting draft text to a provider.
   */
  openReply() {
    if (!isOpen.value) {
      capture()
      isOpen.value = true
    }

    // Wait for the palette focus trap to unmount before focusing the popover.
    requestAnimationFrame(() => panelRef.value?.focus())
  },
})
</script>

<template>
  <div
    @mousedown.prevent="capture"
    @click.stop
    v-if="!readOnly"
    ref="anchorRef"
    :title="
      [
        languageName(language.target),
        model?.label,
        prefs.shortcuts ? getShortcut(prefs, 'generate') : '',
      ].join(' · ')
    "
    class="trigger"
  >
    <Button
      @click="pending ? cancelGeneration() : generate(ASSISTANT_MODES.rewrite)"
      :aria-label="pending ? label('cancel') : label('generate')"
      :disabled="!pending && !draft.trim()"
      variant="ghost"
      size="sm"
    >
      {{ pending ? '◼' : '✦' }}<span> AI</span></Button
    ><Button
      @click="togglePreferences"
      :aria-expanded="isOpen && isPreferencesOpen"
      :aria-label="label('title')"
      variant="ghost"
      size="sm"
    >
      ▾
    </Button>
  </div>
  <section
    @keydown.stop="handleKey"
    @click.stop
    @mousedown.stop
    v-if="isOpen"
    ref="panelRef"
    :aria-label="label('title')"
    tabindex="-1"
    popover="manual"
  >
    <header>
      <strong>✦ {{ label('title') }}</strong>
      <Button
        @click="isPreferencesOpen = !isPreferencesOpen"
        :aria-expanded="isPreferencesOpen"
        :aria-label="label('preferences')"
        :title="label('preferences')"
        :class="{ selected: isPreferencesOpen }"
        variant="ghost"
        size="sm"
      >
        <SlidersHorizontal :size="16" />
      </Button>
      <Button
        @click="close()"
        :aria-label="label('cancel')"
        variant="ghost"
        size="sm"
      >
        <X :size="16" />
      </Button>
    </header>
    <fieldset :disabled="!!pending">
      <ToggleGroup
        @update:model-value="selectMode"
        v-if="context.chain[0]?.text"
        :model-value="mode"
        :aria-label="label('title')"
        :disabled="!!pending"
        class="actions modes bg-transparent p-0"
        wrap
      >
        <ToggleGroupItem
          v-for="item in modes"
          :key="item"
          :value="item"
          >{{ label(`${item}Tab`) }}</ToggleGroupItem
        ></ToggleGroup
      >
      <div
        v-if="isPreferencesOpen"
        class="preferences"
      >
        <WritingFields
          v-model="prefs"
          :settings
          :recent
          :reading="mode !== ASSISTANT_MODES.rewrite"
          :target
          :detected="
            languageName(
              resolveLanguage({ ...prefs, language: 'auto' }, context.chain)
                .target,
            )
          "
        />
        <div class="actions">
          <Button
            @click="configure()"
            variant="ghost"
            size="sm"
          >
            {{ label('providers') }}
          </Button>
          <Button
            @click="saveDefaults"
            variant="ghost"
            size="sm"
          >
            {{ label('defaults') }}
          </Button>
        </div>
      </div>
      <small v-if="mode === ASSISTANT_MODES.rewrite && language.fallback"
        >{{ label('fallback') }} · {{ languageName(language.target) }}</small
      >
      <small v-if="isPostMissing">{{ label('missing') }}</small>
      <CollapsibleSection
        v-if="mode === ASSISTANT_MODES.summary && context.thread.length"
      >
        <template #title>
          {{ label('conversation') }} · {{ included.length }} /
          {{ context.thread.length }}
        </template>
        <CheckboxGroup
          v-model="included"
          :aria-label="label('conversation')"
          class="conversation-list"
          ><Label
            v-for="post in context.thread"
            :key="post.id"
            ><Checkbox :value="post.id" /><span>{{ post.text }}</span></Label
          ></CheckboxGroup
        >
      </CollapsibleSection>
      <div
        v-if="mode === ASSISTANT_MODES.rewrite && prefs.context === 'custom'"
      >
        <CheckboxGroup
          v-model="selected"
          :aria-label="label('context')"
          class="conversation-list"
          ><Label
            v-for="post in choices"
            :key="post.id"
            ><Checkbox :value="post.id" />{{ post.text }}</Label
          ></CheckboxGroup
        >
      </div>
      <Label
        v-if="
          context.quoted
          && (mode !== ASSISTANT_MODES.rewrite || prefs.context !== 'input')
        "
        ><Checkbox v-model="isQuoted" />{{ label('quote') }} ·
        {{ context.quoted }}</Label
      >
      <Textarea
        v-model="instruction"
        :aria-label="label('instruction')"
        :placeholder="label('instruction')"
        rows="2"
      />
      <div class="actions request">
        <CollapsibleSection>
          <template #title>{{ label('preview') }}</template>
          <div
            :aria-label="label('preview')"
            class="preview-posts"
            tabindex="0"
            role="region"
          >
            <p v-if="sources.input">
              <b>{{ label('draft') }}</b>{{ sources.input }}
            </p>
            <p v-if="sources.post">
              <b>{{ label('post') }}</b>{{ sources.post }}
            </p>
            <p
              v-for="(item, i) in sources.conversation"
              :key="i"
            >
              <b>{{ label('conversation') }} {{ i + 1 }}</b>{{ item }}
            </p>
            <p v-if="sources.quotedPost">
              <b>{{ label('quote') }}</b>{{ sources.quotedPost }}
            </p>
          </div>
          <CollapsibleSection>
            <template #title>{{ label('advanced') }}</template>
            <pre
              >{{ SYSTEM_PROMPT }}{{ '\n'
              }}{{ JSON.stringify(JSON.parse(prompt), null, 2) }}</pre>
          </CollapsibleSection>
        </CollapsibleSection>
        <small v-if="prompt.length > MAX_PROMPT_SIZE">{{
          label('tooLarge')
        }}</small>
        <Button
          @click="configure()"
          v-if="!model && !isPreferencesOpen"
          class="primary"
          size="sm"
        >
          {{ label('providers') }}
        </Button>
        <Button
          @click="generate()"
          v-if="model && !hasConsent && !pending"
          :disabled="!canGenerate"
          size="sm"
          class="primary"
        >
          {{ label('generate') }}
        </Button>
      </div>
    </fieldset>
    <aside
      v-if="hasConsent && model"
      ref="consentRef"
    >
      <b>{{ model.label }}</b>
      <small>{{ model.provider.url }}</small>
      {{ label('disclosure') }}
      <div class="actions">
        <Button
          @click="configure(true)"
          variant="ghost"
          size="sm"
        >
          {{ label('privacyTitle') }}
        </Button>
        <Button
          @click="cancelGeneration"
          variant="ghost"
          size="sm"
        >
          {{ label('cancel') }}
        </Button>
        <Button
          @click="generate(task, true)"
          :disabled="!canGenerate || !!pending"
          size="sm"
          class="primary"
        >
          {{ label('generate') }}
        </Button>
      </div>
    </aside>
    <div v-if="pending">
      <Button
        @click="cancelGeneration"
        variant="ghost"
        size="sm"
      >
        {{ label('cancel') }} …
      </Button>
      <pre>{{ partial }}</pre>
    </div>
    <output aria-live="polite">{{ status ? label(status) : '' }}</output>
    <Button
      @click="generate(task)"
      v-if="
        ['network', 'expired', 'rate', 'empty', 'localOffline'].includes(status)
        && !pending
      "
      variant="ghost"
      size="sm"
    >
      {{ label('retryNow') }}
    </Button>
    <Button
      @click="configure()"
      v-if="
        model
        && [
          'permission',
          'key',
          'address',
          'localDenied',
          'params',
          'limit',
        ].includes(status)
      "
      variant="ghost"
      size="sm"
      >{{ label('providers') }}</Button
    >
    <article v-if="current && batch && !pending">
      <small>{{ batch.model }}</small>
      <div class="actions">
        <Button
          @click="changeVersion(-1)"
          :disabled="!version"
          variant="ghost"
          size="sm"
        >
          ←</Button
        >{{ version + 1 }} / {{ history.length }} · {{ batch.language }} ·
        {{ label(batch.style)
        }}<Button
          @click="changeVersion(1)"
          :disabled="version === history.length - 1"
          variant="ghost"
          size="sm"
        >
          →
        </Button>
      </div>
      <div
        ref="resultsRef"
        :aria-label="label('count')"
        role="group"
        tabindex="0"
      >
        <div
          v-for="(item, i) in batch.items"
          :key="i"
          :class="{ selected: i === index }"
          class="candidate"
        >
          <Button
            @click="selectCandidate(i)"
            :aria-pressed="i === index"
            variant="ghost"
            size="sm"
            class="candidate-text"
          >
            <small v-if="batch.items.length > 1"
              >{{ i + 1 }} / {{ batch.items.length }} · </small
            ><bdi>{{ item.text }}</bdi>
          </Button>
          <div
            v-if="batch.items.length > 1"
            class="actions"
          >
            <Button
              @click="handleCandidate(i, 'copy')"
              variant="ghost"
              size="sm"
            >
              {{ label('copy') }}
            </Button>
            <Button
              @click="handleCandidate(i, 'replace')"
              v-if="batch.mode === ASSISTANT_MODES.rewrite && !readOnly"
              size="sm"
              class="primary"
            >
              {{
                label(
                  replacement && replacement.index === i
                    ? 'confirmAction'
                    : 'replace',
                )
              }}
            </Button>
          </div>
        </div>
      </div>
      <small
        v-if="batch.mode === ASSISTANT_MODES.rewrite"
        :class="{ warn: weight > limit }"
        >{{ weight }} / {{ limit }}
        {{ weight > limit ? label('overLimit') : '' }}</small
      >
      <CollapsibleSection v-if="explanations.length">
        <template #title>{{ label('meaning') }}</template>
        <p
          v-for="key in explanations"
          :key
        >
          {{ label(key) }} · {{ current[key] || '—' }}
        </p>
      </CollapsibleSection>
      <div class="actions">
        <Button
          @click="regenerate"
          variant="ghost"
          size="sm"
        >
          {{ label('regenerate') }}</Button
        ><Button
          @click="copy"
          v-if="batch.items.length === 1"
          variant="ghost"
          size="sm"
        >
          {{ label('copy') }}
        </Button>
        <Button
          @click="apply(true)"
          v-if="original && batch.mode === ASSISTANT_MODES.rewrite"
          variant="ghost"
          size="sm"
        >
          {{ label('restore') }}</Button
        ><Button
          @click="apply()"
          v-if="
            batch.items.length === 1
            && batch.mode === ASSISTANT_MODES.rewrite
            && !readOnly
          "
          size="sm"
          class="primary"
        >
          {{ label(replacement ? 'confirmAction' : 'replace') }}
        </Button>
      </div>
      <div class="actions">
        <Button
          @click="generate(s)"
          v-for="s in PRIMARY_ADJUSTMENTS"
          :key="s"
          variant="ghost"
          size="sm"
        >
          {{ label(s) }}
        </Button>
      </div>
      <CollapsibleSection>
        <template #title>{{ label('more') }}</template>
        <div class="actions">
          <Button
            @click="generate(s)"
            v-for="s in ADJUSTMENTS"
            :key="s"
            variant="ghost"
            size="sm"
          >
            {{ label(s) }}
          </Button>
        </div>
        <Textarea
          v-model="adjustment"
          :placeholder="label('adjustment')"
        />
        <Button
          @click="generate('custom')"
          :disabled="!adjustment.trim()"
          variant="ghost"
          size="sm"
        >
          {{ label('custom') }}
        </Button>
      </CollapsibleSection>
    </article>
  </section>
</template>
