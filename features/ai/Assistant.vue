<script lang="ts" setup>
import { SlidersHorizontal, X } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Checkbox, CheckboxGroup } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Label } from '~/components/ui/label'
import { Textarea } from '~/components/ui/textarea'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { activeLocale } from '~/utils/language'
import {
  EXPLANATIONS,
  findCommand,
  getRefinement,
  getShortcut,
  selectContext,
} from './actions'
import { label, languageName, runRequest } from './client'
import {
  buildDraft,
  findExcerptRange,
  getPostLimit,
  getWeight,
  isTextArea,
  readDraft,
  readExcerpt,
} from './draft'
import { replaceDraft } from './editor'
import {
  buildPrompt,
  getModels,
  MAX_PROMPT_SIZE,
  resolveLanguage,
  SYSTEM_PROMPT,
} from './model'
import WritingFields from './WritingFields.vue'
import type { Excerpt } from './draft'
import type { readContext as readPostContext } from './editor'
import type { parseCandidates, Settings } from './model'

/**
 * A mounted instance owns exactly one public composer.
 */
const props = defineProps<{
  /**
   * X's editable surface, excluding attachments and controls.
   */
  editor: HTMLElement
  /**
   * Menu actions cannot write into the underlying post.
   */
  readOnly?: boolean
  /**
   * Task requested by the post bar before any generation.
   * @default 'translate' for read-only posts
   */
  initialMode?: 'translate' | 'summary'
  /**
   * Remove a read-only panel when dismissed.
   */
  onClose?: () => void
  /**
   * Persist only explicit default changes without remounting open composers.
   */
  persistDefaults: (value: Settings, revision: string) => Promise<boolean>
  /**
   * Saved non-secret configuration.
   */
  settings: Settings
  /**
   * Active X account handle.
   */
  handle: string
  /**
   * Refresh original post information when opening the panel.
   */
  readContext: () => ReturnType<typeof readPostContext>
}>()

useEventListener(window, 'resize', position)
useEventListener(window, 'scroll', position, true)

useEventListener(
  props.readOnly ? null : props.editor,
  'keydown',
  handleKey,
  true,
)

useEventListener(
  props.editor.closest('[data-composer]'),
  'focusin',
  handleThreadFocus,
)
useEventListener(props.editor, 'input', handleInput)
useEventListener(props.editor, 'compositionstart', handleComposition)
useEventListener(props.editor, 'compositionend', handleComposition)

/**
 * Root element of the floating panel.
 */
const panelRef = useTemplateRef('panelRef')

/**
 * Anchor for viewport-aware positioning.
 */
const anchorRef = useTemplateRef('anchorRef')

/**
 * Keep the destination visible during first use on narrow screens.
 */
const consentRef = useTemplateRef('consentRef')
/**
 * Focus target for keyboard navigation after generating.
 */
const resultsRef = useTemplateRef('resultsRef')

// Keep select menus in the same top-layer popover and closed shadow tree.
provideOverlayTarget(panelRef)

/**
 * Temporary controls start collapsed each time the assistant opens.
 */
const isPreferencesOpen = shallowRef(false)

/**
 * Each editor receives a private copy of the chosen defaults.
 */
const prefs = ref(
  structuredClone(
    props.settings.accounts.find(a => a.account === props.handle)?.preferences
      ?? props.settings.defaults,
  ),
)
/**
 * Source material is only read from the current page.
 */
const context = shallowRef(props.readContext())
/**
 * Explicit selection for custom context.
 */
const selected = ref([0])
/**
 * Quoted opinions require separate opt-in.
 */
const quoted = ref(false)
/**
 * Optional one-off instruction.
 */
const instruction = ref('')
/**
 * Language history contains codes only.
 */
const recent = ref<string[]>([])
/**
 * Current text, excluding the assistant UI.
 */
const draft = ref(props.readOnly ? '' : readDraft(props.editor))
/**
 * Initial text for regeneration and undo.
 */
const original = ref('')
/**
 * Only treat an unchanged replacement as assistant-authored.
 */
const applied = ref('')
/**
 * Stable text boundaries survive X rebuilding its Draft.js spans.
 */
const fragment = shallowRef<Excerpt>()
/**
 * Preserve the original selection across repeated rewrites.
 */
const appliedFragment = shallowRef<Excerpt>()
/**
 * Additional one-off direction for the selected candidate.
 */
const adjustment = ref('')
/**
 * The conversation preview controls exactly which posts reach the provider.
 */
const included = ref<string[]>(context.value.thread.map(post => post.id))
/**
 * Pending request owner and streaming state.
 */
const pending = shallowRef<AbortController>()
/**
 * Incremental preview never writes to X.
 */
const partial = ref('')
/**
 * Editor-local version history.
 */
const history = shallowRef<
  {
    items: ReturnType<typeof parseCandidates>
    task: string
    source: string
    selection?: Excerpt
    mode: string
    targetId: string
    refinement: string
    model: string
    language: string
    style: string
  }[]
>([])
/**
 * Active version in chronological order.
 */
const version = ref(-1)
/**
 * Currently selected candidate.
 */
const index = ref(0)
/**
 * Destination requiring first-use confirmation.
 */
const consent = ref(false)
/**
 * Localized feedback key.
 */
const status = ref('')
/**
 * Current assistant mode.
 */
const task = ref<string>(
  props.readOnly ? (props.initialMode ?? 'translate') : 'rewrite',
)
/**
 * Choose reading actions before sending to expose their exact context.
 */
const mode = ref<string>(
  props.readOnly ? (props.initialMode ?? 'translate') : 'rewrite',
)
/**
 * Panel visibility independent of native composer focus.
 */
const open = ref(!!props.readOnly)

/**
 * Model selection must match the saved connection, including after removal.
 */
const model = computed(() => {
  const models = getModels(props.settings.providers)

  return prefs.value.model
    ? models.find(m => m.key === prefs.value.model)
    : models[0]
})
/**
 * Follow the direct post before considering any parent languages.
 */
const language = computed(() =>
  resolveLanguage(prefs.value, context.value.chain),
)
/**
 * Selected source for this generation.
 */
const selectedFragment = computed(
  () =>
    fragment.value
    || (applied.value && applied.value === draft.value
      ? appliedFragment.value
      : undefined),
)
/**
 * A refinement always starts from the original meaning, including after writeback.
 */
const input = computed(
  () =>
    selectedFragment.value?.text
    || (applied.value === draft.value && applied.value
      ? original.value
      : draft.value),
)
/**
 * Selected generation batch.
 */
const batch = computed(() => history.value[version.value])
/**
 * Selected plain-text result.
 */
const current = computed(() => batch.value?.items[index.value])
/**
 * The context preview uses the same payload as the backend.
 */
const sources = computed(() =>
  selectContext({
    mode: mode.value,
    scope: prefs.value.context,
    input: input.value,
    chain: context.value.chain,
    thread: context.value.thread,
    selected: selected.value,
    included: included.value,
    quoted: quoted.value ? context.value.quoted : '',
  }),
)
/**
 * Count the complete post even when only a fragment is being polished.
 */
const limit = computed(() => getPostLimit(props.editor))
/**
 * Preview and quick replacement use the same weighted character count.
 */
const weight = computed(() =>
  getWeight(buildDraft(current.value?.text || '', batch.value?.selection)),
)
/**
 * Reading actions target the explanation locale unless manually overridden.
 */
const target = computed(() =>
  mode.value !== 'rewrite' && ['auto', 'keep'].includes(prefs.value.language)
    ? prefs.value.meaning || activeLocale.value
    : language.value.target,
)
/**
 * Build the actual payload for the preview and provider.
 */
const prompt = computed(() => {
  const part = selectedFragment.value
  const refinement = getRefinement(task.value, adjustment.value)

  return buildPrompt(prefs.value, {
    ...sources.value,
    targetLanguage: target.value,
    composition: context.value.composition,
    maxLength:
      part && mode.value === 'rewrite'
        ? Math.max(0, limit.value - getWeight(part.prefix + part.suffix))
        : limit.value,
    profile:
      props.settings.profiles.find(p => p.name === prefs.value.profile)?.text
      || '',
    instruction: instruction.value,
    task:
      mode.value === 'summary'
        ? 'Summarize the provided conversation'
        : mode.value === 'translate'
          ? 'Translate the post and explain slang'
          : 'rewrite',
    refinement,
    previous:
      refinement && batch.value?.mode === mode.value
        ? current.value?.text || ''
        : '',
    locale: activeLocale.value,
  })
})
/**
 * Editor and menu surfaces share translation and summary commands.
 */
const modes = computed(() =>
  props.readOnly
    ? ['translate', 'summary']
    : ['rewrite', 'translate', 'summary'],
)
/**
 * Annotations can be turned off individually to limit token consumption.
 */
const explanations = computed(() =>
  EXPLANATIONS.filter(key => prefs.value.annotations.includes(key)),
)
/**
 * Block empty drafts and unbounded conversation payloads before sending.
 */
const canGenerate = computed(
  () =>
    prompt.value.length <= MAX_PROMPT_SIZE
    && (mode.value === 'rewrite'
      ? !!input.value.trim()
      : !!sources.value.post || !!sources.value.conversation.length),
)

/**
 * Ignore composing Enter keystrokes.
 */
let composing = false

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
    open.value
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
  draft.value = readDraft(props.editor)
  fragment.value = undefined

  // X can reuse an emptied composer after publishing.
  if (!draft.value.trim() && !pending.value && history.value.length) {
    close()
    history.value = []
    original.value = ''
    applied.value = ''
    appliedFragment.value = undefined
    version.value = -1
    adjustment.value = ''
    instruction.value = ''
  }

  if (pending.value || current.value) {
    status.value = 'changed'
  }
}

/**
 * Suppress generation during an IME session.
 * @param event - Composition boundary.
 */
function handleComposition(event: Event) {
  composing = event.type === 'compositionstart'
}

/**
 * Update the request preview before the next generation.
 * @param value - Explicitly chosen action.
 */
function selectMode(value: string) {
  mode.value = value
  task.value = value
  consent.value = false
}

/**
 * Keep keyboard navigation on the list after a mouse selection.
 * @param value - Candidate index.
 */
function selectCandidate(value: number) {
  index.value = value
  resultsRef.value?.focus({ preventScroll: true })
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
 * Switch batches without carrying an out-of-range candidate index.
 * @param offset - One step forward or back.
 */
function changeVersion(offset: number) {
  version.value += offset
  selectMode(batch.value?.mode || 'rewrite')
  index.value = 0
}

/**
 * Place above or below the trigger, clamped to the available viewport.
 */
function position() {
  const rect = (
    props.readOnly ? props.editor : anchorRef.value
  )?.getBoundingClientRect()
  const el = panelRef.value

  if (!rect || !el) {
    return
  }

  if (props.readOnly) {
    el.style.left = `${Math.max(8, (innerWidth - el.offsetWidth) / 2)}px`
    el.style.top = '8vh'
    el.style.maxHeight = '84vh'

    return
  }

  const above = rect.top > innerHeight - rect.bottom

  el.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8))}px`
  el.style.top = above ? 'auto' : `${rect.bottom + 6}px`
  el.style.bottom = above ? `${innerHeight - rect.top + 6}px` : 'auto'
  el.style.maxHeight = `${Math.max(140, (above ? rect.top : innerHeight - rect.bottom) - 16)}px`
}

/**
 * Refresh text selection before focus leaves the contenteditable.
 */
function capture() {
  if (!props.readOnly) {
    const selection = window.getSelection()

    if (isTextArea(props.editor)) {
      fragment.value = readExcerpt(props.editor)
    } else if (
      selection?.rangeCount
      && props.editor.contains(selection.anchorNode)
      && props.editor.contains(selection.focusNode)
    ) {
      fragment.value = selection.isCollapsed
        ? undefined
        : readExcerpt(props.editor, selection.getRangeAt(0))
    }

    draft.value = readDraft(props.editor)
  }

  const next = props.readContext()
  const old = context.value.chain[0]
  const direct = next.chain[0]

  if (direct && old?.text === direct.text && old.language && !direct.language) {
    direct.language = old.language
  }

  if (direct?.id !== old?.id) {
    selected.value = [0]
    quoted.value = false
    history.value = []
    original.value = ''
    applied.value = ''
    appliedFragment.value = undefined
    version.value = -1
    adjustment.value = ''
    instruction.value = ''
  }

  if (!open.value) {
    included.value = next.thread.map(post => post.id)
  }

  context.value = next
  detectPostLanguage()
}

/**
 * Use the browser's local detector for posts missing original metadata.
 * Discard late detections when focus moved to another post.
 */
async function detectPostLanguage() {
  const post = context.value.chain[0]

  if (!post?.text || post.language || !browser.i18n.detectLanguage) {
    return
  }

  const detection = await browser.i18n
    .detectLanguage(post.text)
    .catch(() => undefined)
  const code = detection?.languages[0]?.language

  if (
    code
    && code !== 'und'
    && detection?.isReliable
    && context.value.chain[0] === post
  ) {
    context.value = {
      ...context.value,
      chain: [{ ...post, language: code }, ...context.value.chain.slice(1)],
    }
  }
}

/**
 * Stop a refinement without hiding the previous candidates and restore action.
 */
function cancelGeneration() {
  pending.value?.abort()
  pending.value = undefined
  partial.value = ''
  consent.value = false
}

/**
 * Close the panel and discard any request owned by it.
 * @param dispose - Skip the parent callback while already unmounting.
 */
function close(dispose = false) {
  cancelGeneration()
  isPreferencesOpen.value = false
  open.value = false
  selectMode(props.readOnly ? 'translate' : 'rewrite')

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
      action: privacy ? 'privacy' : 'settings',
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

  status.value = (await props.persistDefaults(
    settings,
    typeof aiRevision === 'string' ? aiRevision : '',
  ))
    ? 'saved'
    : 'settingsChanged'
}

/**
 * Replace only the target editor, retaining undo text even on failure.
 * @param restore - Restore the initial draft instead of the current result.
 */
function apply(restore = false) {
  const value = restore ? original.value : current.value?.text

  if (
    !value
    || composing
    || pending.value
    || props.readOnly
    || batch.value?.mode !== 'rewrite'
  ) {
    return
  }

  const before = readDraft(props.editor)
  const part = restore ? undefined : batch.value?.selection

  if (batch.value.targetId !== (props.readContext().chain[0]?.id || '')) {
    status.value = 'changed'

    return
  }

  // Never turn a stale selection into a whole-post edit.
  const range = part ? findExcerptRange(props.editor, part) : undefined

  if (
    part
    && (!range || (before !== batch.value.source && before !== applied.value))
  ) {
    status.value = 'changed'

    return
  }

  if (restore && before !== applied.value) {
    status.value = 'changed'

    return
  }

  const expected = buildDraft(value, part)

  if (
    !replaceDraft(props.editor, value, range)
    || readDraft(props.editor) !== expected
  ) {
    status.value = 'failed'

    return
  }

  if (!restore && before !== applied.value) {
    original.value = before
  }

  draft.value = expected
  applied.value = restore ? '' : expected
  appliedFragment.value = part

  if (restore) {
    original.value = ''
    fragment.value = batch.value.selection
  } else {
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
 * Run an explicit user action and discard updates after cancellation.
 * @param action - Rewrite, reading task or refinement direction.
 * @param confirmed - Explicit consent for the displayed provider.
 */
async function generate(action = mode.value, confirmed = false) {
  if (composing || pending.value) {
    return
  }

  if (!open.value) {
    capture()
  }

  open.value = true

  if (['translate', 'summary', 'rewrite'].includes(action)) {
    mode.value = props.readOnly && action === 'rewrite' ? 'translate' : action
  }

  task.value = action
  const chosen = model.value

  if (!chosen) {
    status.value = 'model'

    return
  }

  if (!canGenerate.value) {
    status.value =
      prompt.value.length > MAX_PROMPT_SIZE ? 'tooLarge' : 'missing'

    return
  }

  const controller = new AbortController()

  pending.value = controller
  const before = props.readOnly ? '' : readDraft(props.editor)
  const selection =
    mode.value === 'rewrite' ? selectedFragment.value : undefined
  const targetId = context.value.chain[0]?.id || ''
  let usedModel = chosen.label
  const destination = chosen.provider.url
  const key = `aiConsent:${chosen.provider.id}`

  status.value = ''
  partial.value = ''

  try {
    await detectPostLanguage()

    if (controller.signal.aborted) {
      return
    }

    const source = prompt.value

    if (source.length > MAX_PROMPT_SIZE) {
      throw new Error('tooLarge')
    }

    if (
      !confirmed
      && (props.settings.confirmEach
        || (await browser.storage.local.get(key))[key] !== destination)
    ) {
      if (controller.signal.aborted) {
        return
      }

      consent.value = true
      await nextTick()
      consentRef.value?.scrollIntoView({ block: 'nearest' })

      return
    }

    if (confirmed && !props.settings.confirmEach) {
      await browser.storage.local.set({ [key]: destination })
    }

    consent.value = false

    if (controller.signal.aborted) {
      return
    }

    if (
      prefs.value.rememberLanguages
      && !['auto', 'keep'].includes(prefs.value.language)
    ) {
      recent.value = [
        ...new Set([prefs.value.language, ...recent.value]),
      ].slice(0, 5)
      browser.runtime
        .sendMessage({
          type: 'remember-ai-language',
          language: prefs.value.language,
        })
        .catch(() => {})
    }

    if (
      !props.editor.isConnected
      || props.readContext().chain[0]?.id !== targetId
    ) {
      status.value = 'changed'

      return
    }

    const items = await runRequest<ReturnType<typeof parseCandidates>>(
      {
        action: 'generate',
        confirmed,
        provider: chosen.provider.id,
        model: chosen.id,
        destination,
        prompt: source,
        count: prefs.value.count,
      },
      controller.signal,
      text => {
        partial.value =
          text
            .match(/"text"\s*:\s*"((?:\\.|[^"\\])*)/)?.[1]
            ?.replaceAll('\\n', '\n') ?? (text.startsWith('{') ? '…' : text)
      },
      actual => {
        usedModel =
          getModels(props.settings.providers).find(
            m => m.provider.id === chosen.provider.id && m.id === actual,
          )?.label || chosen.label
      },
    )

    if (controller.signal.aborted || !props.editor.isConnected) {
      return
    }

    history.value = [
      ...history.value,
      {
        items,
        task: action,
        source: selection && applied.value === before ? original.value : before,
        selection,
        mode: mode.value,
        targetId,
        refinement: adjustment.value,
        model: usedModel,
        language: JSON.parse(source).targetLanguage,
        style: prefs.value.style,
      },
    ]

    if (items.length < prefs.value.count) {
      status.value = 'partial'
    }

    version.value = history.value.length - 1
    index.value = 0
    pending.value = undefined

    if (
      (!props.readOnly && before !== readDraft(props.editor))
      || composing
      || status.value === 'changed'
      || props.readContext().chain[0]?.id !== targetId
    ) {
      status.value = 'changed'
    } else if (
      prefs.value.quick
      && prefs.value.count === 1
      && items.length === 1
      && weight.value <= limit.value
      && mode.value === 'rewrite'
    ) {
      apply()
    }

    await nextTick()

    if (
      !status.value
      && prefs.value.shortcuts
      && (items.length > 1 || !prefs.value.quick)
    ) {
      resultsRef.value?.focus({ preventScroll: true })
    }

    // Keep the beginning of long translations and the first candidate visible.
    resultsRef.value?.scrollIntoView({ block: 'start' })
  } catch (error) {
    if (!controller.signal.aborted) {
      status.value = error instanceof Error ? error.message : 'network'
      await nextTick()
      panelRef.value
        ?.querySelector('output')
        ?.scrollIntoView({ block: 'nearest' })
    }
  } finally {
    if (!controller.signal.aborted) {
      pending.value = undefined
      partial.value = ''
    }
  }
}

/**
 * Handle shortcuts only on the focused editor or candidate list.
 * @param event - Native key event from the active surface.
 */
function handleKey(event: KeyboardEvent) {
  if (!event.isTrusted || composing) {
    return
  }

  const command = findCommand(event, prefs.value)

  if (!command) {
    return
  }

  const navigating = ['previous', 'next', 'replace'].includes(command)

  if (navigating && (!batch.value || event.target !== resultsRef.value)) {
    return
  }

  if (command === 'cancel' && !open.value) {
    return
  }

  event.preventDefault()
  event.stopPropagation()

  if (command === 'cancel') {
    if (pending.value && batch.value) {
      cancelGeneration()
    } else {
      close()
    }

    return
  }

  if (navigating && batch.value) {
    if (command === 'replace') {
      apply()
    } else {
      index.value =
        (index.value + batch.value.items.length + (command === 'next' ? 1 : -1))
        % batch.value.items.length
      nextTick(() =>
        resultsRef.value?.children[index.value]?.scrollIntoView({
          block: 'nearest',
        }),
      )
    }

    return
  }

  if (event.repeat || pending.value) {
    return
  }

  if (event.currentTarget === props.editor) {
    capture()
  }

  if (command === 'regenerate') {
    regenerate()
  } else {
    generate(event.currentTarget === props.editor ? 'rewrite' : mode.value)
  }
}

/**
 * Regenerate the selected version with the currently selected model.
 */
function regenerate() {
  const last = batch.value

  if (last) {
    selectMode(last.mode)
    adjustment.value = last.refinement
  }

  generate(last?.task ?? mode.value)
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

watch(
  open,
  async visible => {
    if (visible) {
      await nextTick()

      if (
        panelRef.value?.showPopover
        && !panelRef.value.matches(':popover-open')
      ) {
        panelRef.value.showPopover()
      }

      position()

      if (props.readOnly) {
        panelRef.value?.focus()
      }
    }
  },
  { immediate: true },
)

onMounted(async () => {
  detectPostLanguage()
  const { aiRecent } = await browser.storage.local.get('aiRecent')

  recent.value = prefs.value.rememberLanguages
    ? (aiRecent as string[]) || []
    : []
})

onUnmounted(() => {
  close(true)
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
      @click="pending ? cancelGeneration() : generate('rewrite')"
      :aria-label="pending ? label('cancel') : label('generate')"
      :disabled="!pending && !draft.trim()"
      variant="ghost"
      size="sm"
    >
      {{ pending ? '◼' : '✦' }}<span> AI</span></Button
    ><Button
      @click="open ? close() : (open = true)"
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
    v-if="open"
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
      <div
        v-if="context.chain[0]?.text"
        class="actions modes"
      >
        <Button
          @click="selectMode(item)"
          v-for="item in modes"
          :key="item"
          :aria-pressed="mode === item"
          :class="{ selected: mode === item }"
          variant="ghost"
          size="sm"
        >
          {{ label(`${item}Tab`) }}
        </Button>
      </div>
      <div
        v-if="isPreferencesOpen"
        class="preferences"
      >
        <WritingFields
          v-model="prefs"
          :settings
          :recent
          :reading="mode !== 'rewrite'"
          :target
          :detected="
            languageName(
              resolveLanguage({ ...prefs, language: 'auto' }, context.chain)
                .target,
            )
          "
        />
        <small v-if="mode === 'rewrite' && language.fallback"
          >{{ label('fallback') }} · {{ languageName(language.target) }}</small
        >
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
      <small
        v-if="!context.chain[0]?.text && (readOnly || isPreferencesOpen)"
        >{{ label('missing') }}</small
      >
      <CollapsibleSection v-if="mode === 'summary' && context.thread.length">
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
      <div v-if="mode === 'rewrite' && prefs.context === 'custom'">
        <CheckboxGroup
          v-model="selected"
          :aria-label="label('context')"
          ><Label
            v-for="(post, i) in context.chain"
            :key="post.id"
            ><Checkbox :value="i" />{{ post.text }}</Label
          ></CheckboxGroup
        >
      </div>
      <Label
        v-if="
          context.quoted && (mode !== 'rewrite' || prefs.context !== 'input')
        "
        ><Checkbox v-model="quoted" />{{ label('quote') }} ·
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
          v-if="model && !consent && !pending"
          :disabled="!canGenerate"
          size="sm"
          class="primary"
        >
          {{ label('generate') }}
        </Button>
      </div>
    </fieldset>
    <aside
      v-if="consent && model"
      ref="consentRef"
    >
      <b>{{ model.label }}</b>
      <small>{{ model.provider.url }}</small>
      {{ label('privacy') }}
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
              v-if="batch.mode === 'rewrite' && !readOnly"
              size="sm"
              class="primary"
            >
              {{ label('replace') }}
            </Button>
          </div>
        </div>
      </div>
      <small
        v-if="batch.mode === 'rewrite'"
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
          v-if="original && batch.mode === 'rewrite'"
          variant="ghost"
          size="sm"
        >
          {{ label('restore') }}</Button
        ><Button
          @click="apply()"
          v-if="
            batch.items.length === 1 && batch.mode === 'rewrite' && !readOnly
          "
          size="sm"
          class="primary"
        >
          {{ label('replace') }}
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
