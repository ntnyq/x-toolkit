import { computed, ref, shallowRef } from 'vue'
import { browser } from '#imports'
import { isTextArea, readDraft, readExcerpt } from '../utils/draft'
import type { Ref } from 'vue'
import type { AssistantProps, Excerpt } from '../types'
import type { readContext as readPostContext } from '../utils/editor'

/**
 * Inputs scoped to the mounted assistant panel.
 */
interface UseAssistantContextOptions {
  /**
   * Live panel properties.
   */
  props: AssistantProps
  /**
   * Panel visibility.
   */
  isOpen: Ref<boolean>
  /**
   * Discard results belonging to the previous post.
   */
  resetDraft: () => void
  /**
   * Keep explicit thread selection after summarization.
   */
  hasSummary: () => boolean
}
/**
 * Capture draft boundaries and refresh source posts before generation.
 * @param options - Dependencies for this editor instance.
 * @returns Editor-local state and handlers.
 */
export function useAssistantContext(options: UseAssistantContextOptions) {
  const { props, isOpen, resetDraft, hasSummary } = options
  /**
   * Source material is only read from the current page.
   */
  const context = shallowRef(props.readContext())
  /**
   * Explicit selection for custom context.
   */
  const selected = ref([context.value.chain[0]?.id ?? ''])
  /**
   * Quoted opinions require separate opt-in.
   */
  const isQuoted = ref(false)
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
   * The conversation preview controls exactly which posts reach the provider.
   */
  const included = ref<string[]>(context.value.thread.map(post => post.id))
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
   * Some reply and quote previews lack a permalink. Bind those results to their text.
   * @param snapshot - Public context for the active composer.
   * @returns An editor-local key, never sent to the provider.
   */
  function getTargetKey(snapshot: ReturnType<typeof readPostContext>) {
    const direct = snapshot.chain[0]

    return JSON.stringify([snapshot.composition, direct?.id || direct?.text])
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

    if (
      direct
      && old?.id === direct.id
      && old.text === direct.text
      && old.language
      && !direct.language
    ) {
      direct.language = old.language
    }

    if (getTargetKey(next) !== getTargetKey(context.value)) {
      context.value = next
      resetDraft()
    }

    if (!isOpen.value && !hasSummary()) {
      included.value = next.thread.map(post => post.id)
    } else {
      included.value = included.value.filter(id =>
        next.thread.some(item => item.id === id),
      )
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
      const direct = { ...post, language: code }

      context.value = {
        ...context.value,
        chain: [direct, ...context.value.chain.slice(1)],
        custom: [direct, ...context.value.custom.slice(1)],
      }
    }
  }

  return {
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
  }
}
