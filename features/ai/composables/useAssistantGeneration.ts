import {
  computed,
  nextTick,
  onMounted,
  ref,
  shallowRef,
  toRaw,
  useTemplateRef,
} from 'vue'
import { browser } from '#imports'
import { activeLocale } from '~/utils/language'
import { runRequest } from '../client'
import { AI_ACTIONS, AI_MESSAGES } from '../constants/messages'
import { ASSISTANT_MODES, COMPOSER_MODES } from '../constants/modes'
import { MAX_PROMPT_SIZE } from '../constants/prompts'
import { getRefinement, selectContext } from '../utils/actions'
import { buildDraft, getPostLimit, getWeight, readDraft } from '../utils/draft'
import { buildPrompt, getModels, resolveLanguage } from '../utils/model'
import { useAssistantCandidates } from './useAssistantCandidates'
import { useAssistantContext } from './useAssistantContext'
import { useAssistantPosition } from './useAssistantPosition'
import type { AssistantProps } from '../types'
import type { parseCandidates } from '../utils/model'

/**
 * Inputs scoped to the mounted assistant panel.
 */
interface UseAssistantGenerationOptions {
  /**
   * Live panel properties.
   */
  props: AssistantProps
  /**
   * Write the selected candidate into the active editor.
   */
  apply: () => void
  /**
   * Discard results belonging to the previous post.
   */
  resetDraft: () => void
}
/**
 * Coordinate prompt validation, provider consent and cancellable streaming.
 * @param options - Dependencies for this editor instance.
 * @returns Editor-local state and handlers.
 */
export function useAssistantGeneration(options: UseAssistantGenerationOptions) {
  const { props, resetDraft, apply } = options
  /**
   * Keep the destination visible during first use on narrow screens.
   */
  const consentRef = useTemplateRef<HTMLElement>('consentRef')
  /**
   * Focus target for keyboard navigation after generating.
   */
  const resultsRef = useTemplateRef<HTMLElement>('resultsRef')
  /**
   * Panel visibility independent of native composer focus.
   */
  const isOpen = ref(!!props.readOnly)

  const { panelRef } = useAssistantPosition({ props, isOpen })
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
  } = useAssistantCandidates({ props, resultsRef })
  const {
    context,
    selected,
    isQuoted,
    draft,
    original,
    applied,
    fragment,
    appliedFragment,
    included,
    selectedFragment,
    input,
    getTargetKey,
    capture,
    detectPostLanguage,
  } = useAssistantContext({
    props,
    isOpen,
    resetDraft,
    hasSummary() {
      return history.value.some(item => item.mode === ASSISTANT_MODES.summary)
    },
  })
  /**
   * Each editor receives a private copy of the chosen defaults.
   */
  const defaults = shallowRef(
    props.settings.accounts.find(a => a.account === props.handle)?.preferences
      ?? props.settings.defaults,
  )
  /**
   * Unsaved changes belong only to this draft.
   */
  const prefs = ref(structuredClone(toRaw(defaults.value)))
  /**
   * Optional one-off instruction.
   */
  const instruction = ref('')
  /**
   * Language history contains codes only.
   */
  const recent = ref<string[]>([])
  /**
   * Additional one-off direction for the selected candidate.
   */
  const adjustment = ref('')
  /**
   * Pending request owner and streaming state.
   */
  const pending = shallowRef<AbortController>()
  /**
   * Incremental preview never writes to X.
   */
  const partial = ref('')
  /**
   * Localized feedback key.
   */
  const status = ref('')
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
   * Resolve checked IDs against the refreshed list, never against stale row positions.
   */
  const choices = computed(() =>
    prefs.value.context === 'custom'
      ? context.value.custom
      : context.value.chain,
  )
  /**
   * Only warn about missing source text for tasks that request post context.
   */
  const isPostMissing = computed(
    () =>
      !context.value.chain[0]?.text
      && context.value.composition !== 'post'
      && (mode.value !== ASSISTANT_MODES.rewrite
        || prefs.value.context !== 'input'),
  )
  /**
   * The context preview uses the same payload as the backend.
   */
  const sources = computed(() =>
    selectContext({
      mode: mode.value,
      scope: prefs.value.context,
      input: input.value,
      chain: choices.value,
      thread: context.value.thread,
      selected: choices.value.flatMap((post, i) =>
        selected.value.includes(post.id) ? [i] : [],
      ),
      included: included.value,
      quoted: isQuoted.value ? context.value.quoted : '',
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
    mode.value !== ASSISTANT_MODES.rewrite
    && ['auto', 'keep'].includes(prefs.value.language)
      ? prefs.value.meaning || activeLocale.value
      : language.value.target,
  )
  /**
   * Build the actual payload for the preview and provider.
   */
  const promptData = computed(() => {
    const part = selectedFragment.value
    const refinement = getRefinement(task.value, adjustment.value)

    return {
      ...sources.value,
      targetLanguage: target.value,
      composition: context.value.composition,
      maxLength:
        part && mode.value === ASSISTANT_MODES.rewrite
          ? Math.max(0, limit.value - getWeight(part.prefix + part.suffix))
          : limit.value,
      profile:
        props.settings.profiles.find(p => p.name === prefs.value.profile)?.text
        || '',
      instruction: instruction.value,
      task:
        mode.value === ASSISTANT_MODES.summary
          ? 'Summarize the provided conversation'
          : mode.value === ASSISTANT_MODES.translate
            ? 'Translate the post and explain slang'
            : ASSISTANT_MODES.rewrite,
      refinement,
      previous:
        refinement && batch.value?.mode === mode.value
          ? current.value?.text || ''
          : '',
      locale: activeLocale.value,
    }
  })
  /**
   * Render the same fields shown to the user before sending.
   */
  const prompt = computed(() => buildPrompt(prefs.value, promptData.value))
  /**
   * Block empty drafts and unbounded conversation payloads before sending.
   */
  const canGenerate = computed(
    () =>
      prompt.value.length <= MAX_PROMPT_SIZE
      && (mode.value === ASSISTANT_MODES.rewrite
        ? !!input.value.trim()
        : !!sources.value.post || !!sources.value.conversation.length),
  )

  /**
   * Ignore composing Enter keystrokes.
   */
  const isComposing = ref(false)

  /**
   * Stop a refinement without hiding the previous candidates and restore action.
   */
  function cancelGeneration() {
    pending.value?.abort()
    pending.value = undefined
    partial.value = ''
    hasConsent.value = false
  }

  /**
   * Run an explicit user action and discard updates after cancellation.
   * @param action - Rewrite, reading task or refinement direction.
   * @param confirmed - Explicit consent for the displayed provider.
   */
  async function generate(action: string = mode.value, confirmed = false) {
    if (isComposing.value || pending.value) {
      return
    }

    if (!isOpen.value) {
      capture()
    }

    isOpen.value = true

    const requestedMode = COMPOSER_MODES.find(item => item === action)

    if (requestedMode && requestedMode !== mode.value) {
      selectMode(
        props.readOnly && requestedMode === ASSISTANT_MODES.rewrite
          ? ASSISTANT_MODES.translate
          : requestedMode,
      )
    }

    replacement.value = undefined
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
      mode.value === ASSISTANT_MODES.rewrite
        ? selectedFragment.value
        : undefined
    const targetId = getTargetKey(context.value)
    const snapshot = promptData.value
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

      // Detection may finish after a new keystroke. Only update the inferred language.
      const source = buildPrompt(prefs.value, {
        ...snapshot,
        targetLanguage: target.value,
        postLanguage: snapshot.post ? sources.value.postLanguage : '',
      })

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

        hasConsent.value = true
        await nextTick()
        consentRef.value?.scrollIntoView({ block: 'nearest' })

        return
      }

      if (confirmed && !props.settings.confirmEach) {
        await browser.storage.local.set({ [key]: destination })
      }

      hasConsent.value = false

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
            type: AI_MESSAGES.rememberLanguage,
            language: prefs.value.language,
          })
          .catch(() => {})
      }

      if (
        !props.editor.isConnected
        || getTargetKey(props.readContext()) !== targetId
      ) {
        status.value = 'changed'

        return
      }

      const items = await runRequest<ReturnType<typeof parseCandidates>>(
        {
          action: AI_ACTIONS.generate,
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

      if (getTargetKey(props.readContext()) !== targetId) {
        resetDraft()

        return
      }

      history.value = [
        ...history.value,
        {
          items,
          task: action,
          source:
            selection && applied.value === before ? original.value : before,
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
        || isComposing.value
        || status.value === 'changed'
      ) {
        status.value = 'changed'
      } else if (
        prefs.value.quick
        && prefs.value.count === 1
        && items.length === 1
        && weight.value <= limit.value
        && mode.value === ASSISTANT_MODES.rewrite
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
   * Regenerate the selected version with the currently selected model.
   */
  function regenerate() {
    const last = batch.value?.mode === mode.value ? batch.value : undefined

    if (last) {
      selectMode(last.mode)
      adjustment.value = last.refinement
    }

    generate(last?.task ?? mode.value)
  }

  onMounted(async () => {
    detectPostLanguage()
    const { aiRecent } = await browser.storage.local.get('aiRecent')

    recent.value = prefs.value.rememberLanguages
      ? (aiRecent as string[]) || []
      : []
  })

  return {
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
    input,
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
    resultsRef,
  }
}
