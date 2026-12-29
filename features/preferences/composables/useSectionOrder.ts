import { createSharedComposable } from '@vueuse/core'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import { storage } from '#imports'
import { PREFERENCE_SECTIONS } from '../constants/sections'
import { getOrderedSections } from '../utils/sectionOrder'
import type { Section } from '../types'

/**
 * Shares the navigation order and reset state with the appearance panel.
 */
export const useSectionOrder = createSharedComposable(() => {
  /**
   * Only stable IDs are persisted, independently of language and theme.
   */
  const sectionOrder = storage.defineItem<string[]>('local:sectionOrder')
  const orderedSections = shallowRef<Section[]>([...PREFERENCE_SECTIONS])
  const isBusy = shallowRef(true)
  const isDefaultOrder = computed(() =>
    orderedSections.value.every(
      (item, index) => item === PREFERENCE_SECTIONS[index],
    ),
  )

  // A change from another settings tab takes precedence over the initial read.
  let hasChanged = false
  const stop = sectionOrder.watch(value => {
    hasChanged = true
    orderedSections.value = getOrderedSections(value)
  })

  onScopeDispose(stop)

  sectionOrder
    .getValue()
    .then(value => {
      if (!hasChanged) {
        orderedSections.value = getOrderedSections(value)
      }
    })
    .catch(() => toast.error(i18n.t('theme.orderReadFailed')))
    .finally(() => {
      isBusy.value = false
    })

  /**
   * Applies changes after a successful write, leaving the previous order on failure.
   * @param items - New order, or omitted to remove the preference.
   */
  async function saveSectionOrder(items?: Section[]) {
    if (isBusy.value || items === orderedSections.value) {
      return
    }

    isBusy.value = true

    try {
      if (items) {
        await sectionOrder.setValue(items.map(item => item.id))
      } else {
        await sectionOrder.removeValue()
      }

      orderedSections.value = items ?? [...PREFERENCE_SECTIONS]
    } catch {
      toast.error(i18n.t('settings.saveFailed'))
    } finally {
      isBusy.value = false
    }
  }

  return {
    orderedSections,
    isBusy,
    isDefaultOrder,
    saveSectionOrder,
  }
})
