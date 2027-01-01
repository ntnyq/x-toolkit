import { computed, ref, shallowRef } from 'vue'
import { ASSISTANT_MODES } from '../constants/modes'
import type { Ref } from 'vue'
import type { AssistantMode } from '../constants/modes'
import type { AssistantProps, Excerpt } from '../types'
import type { parseCandidates } from '../utils/model'

/**
 * Inputs scoped to the mounted assistant panel.
 */
interface UseAssistantCandidatesOptions {
  /**
   * Initial action for this surface.
   */
  props: Pick<AssistantProps, 'initialMode' | 'readOnly'>
  /**
   * Keyboard navigation target.
   */
  resultsRef: Readonly<Ref<HTMLElement | null>>
}
/**
 * Keep candidate history and selection local to each editor.
 * @param options - Dependencies for this editor instance.
 * @returns Editor-local state and handlers.
 */
export function useAssistantCandidates(options: UseAssistantCandidatesOptions) {
  const { props, resultsRef } = options
  /**
   * Only a second explicit action on the same candidate may overwrite newer edits.
   */
  const replacement = shallowRef<{
    draft: string
    version: number
    index: number
  }>()
  /**
   * Editor-local version history.
   */
  const history = shallowRef<
    {
      items: ReturnType<typeof parseCandidates>
      task: string
      source: string
      selection?: Excerpt
      mode: AssistantMode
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
  const hasConsent = ref(false)
  /**
   * Base mode determines which source text is sent to the assistant.
   */
  const mode = ref<AssistantMode>(
    props.readOnly
      ? (props.initialMode ?? ASSISTANT_MODES.translate)
      : ASSISTANT_MODES.rewrite,
  )
  /**
   * The current request can refine a previous response without changing the base mode.
   */
  const task = ref<string>(mode.value)
  /**
   * Selected generation batch.
   */
  const batch = computed(() => history.value[version.value])
  /**
   * Selected plain-text result.
   */
  const current = computed(() =>
    batch.value?.mode === mode.value
      ? batch.value.items[index.value]
      : undefined,
  )

  /**
   * Update the request preview before the next generation.
   * @param value - Explicitly chosen action.
   */
  function selectMode(value: AssistantMode) {
    replacement.value = undefined

    if (batch.value?.mode !== value) {
      version.value = history.value.findLastIndex(item => item.mode === value)
      index.value = 0
    }

    mode.value = value
    task.value = value
    hasConsent.value = false
  }

  /**
   * Keep keyboard navigation on the list after a mouse selection.
   * @param value - Candidate index.
   */
  function selectCandidate(value: number) {
    if (index.value !== value) {
      replacement.value = undefined
    }

    index.value = value
    resultsRef.value?.focus({ preventScroll: true })
  }

  /**
   * Switch batches without carrying an out-of-range candidate index.
   * @param offset - One step forward or back.
   */
  function changeVersion(offset: number) {
    version.value += offset
    selectMode(batch.value?.mode || ASSISTANT_MODES.rewrite)
    index.value = 0
  }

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
  }
}
