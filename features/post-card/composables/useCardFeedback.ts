import { computed } from 'vue'
import { i18n } from '#i18n'
import type { useCardPreview } from './useCardPreview'

/**
 * Derive guidance and navigation labels from the actual rendered layout.
 * @param preview - Reactive card layout, export and selection state.
 * @returns Display conditions, page bounds and localized feedback.
 */
export function useCardFeedback(preview: ReturnType<typeof useCardPreview>) {
  const {
    posts,
    layout,
    isOversized,
    options,
    hasMultiplePages,
    message,
    isBusy,
    isLoading,
    size,
    position,
    path,
    current,
    count,
    isTall,
  } = preview
  /**
   * Keep zero counts distinct from unavailable public metrics.
   */
  const hasStats = computed(() =>
    posts.value.some(post => post.stats.some(Boolean)),
  )
  /**
   * Hide the quote control for standalone posts.
   */
  const hasQuote = computed(() => posts.value.some(post => post.quote))

  /**
   * Describe omitted content or the active long-post strategy.
   */
  const info = computed(() => {
    const omitted = layout.value?.omitted

    if (omitted) {
      return omitted === 'media'
        ? i18n.t('postCard.omitMedia')
        : omitted === 'quote'
          ? i18n.t('postCard.omitQuote')
          : i18n.t('postCard.omitText')
    }

    if (isOversized.value) {
      return i18n.t('postCard.large')
    }

    return options.mode === 'full'
      ? i18n.t('postCard.extend')
      : hasMultiplePages.value
        ? i18n.t('postCard.split')
        : i18n.t('postCard.fits')
  })
  /**
   * Live feedback, prioritizing errors over general guidance.
   */
  const status = computed(
    () =>
      message.value
      || (isBusy.value || (isLoading.value && !size.value)
        ? i18n.t('postCard.busy')
        : isOversized.value
          ? i18n.t('postCard.large')
          : !options.author || !options.avatar
            ? i18n.t('postCard.privacy')
            : hasMultiplePages.value
              ? i18n.t('postCard.current')
              : i18n.t('postCard.local')),
  )

  /**
   * Number of possible starts through the selected post.
   */
  const startCount = computed(() => position.value + 1)
  /**
   * Number of possible ends from the selected post onward.
   */
  const endCount = computed(() => path.value.length - position.value)
  /**
   * Compact navigation label for narrow screens.
   */
  const pageLabel = computed(() =>
    hasMultiplePages.value
      ? `${current.value + 1} / ${count.value}`
      : isTall.value
        ? i18n.t('postCard.long')
        : layout.value?.omitted
          ? i18n.t('postCard.cut')
          : size.value
            ? '1 / 1'
            : '',
  )

  return {
    hasStats,
    hasQuote,
    info,
    status,
    startCount,
    endCount,
    pageLabel,
  }
}
