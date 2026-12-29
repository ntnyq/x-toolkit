<script lang="ts" setup>
import { ref } from 'vue'
import { i18n } from '#i18n'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'

defineProps<{
  /**
   * Show manual style changes even when fine-tuning is collapsed.
   */
  adjusted: boolean
}>()

/**
 * Settings groups in display order, keyed by their translation and slot names.
 */
const SECTIONS = [
  'presets',
  'mode',
  'scope',
  'content',
  'layout',
  'adjust',
] as const

/**
 * One open group per dialog, or null when the active heading is collapsed.
 */
const activeSection = ref<(typeof SECTIONS)[number] | null>('presets')
</script>

<template>
  <CollapsibleSection
    @update:open="activeSection = $event ? section : null"
    v-for="section in SECTIONS"
    :key="section"
    :open="activeSection === section"
    class="border-b last:border-b-0"
    trigger-class="py-3.5 text-sm font-semibold hover:text-primary"
    content-class="pb-4"
  >
    <template #title>
      {{ i18n.t(`postCard.${section}`) }}
      <small
        v-if="section === 'adjust' && adjusted"
        class="ms-2 text-muted-foreground"
        >{{ i18n.t('postCard.adjusted') }}</small
      >
    </template>
    <slot :name="section" />
  </CollapsibleSection>
</template>
