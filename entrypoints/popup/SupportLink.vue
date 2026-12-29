<script lang="ts" setup>
import { Heart } from '@lucide/vue'
import { useElementSize, useMediaQuery } from '@vueuse/core'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'

/**
 * Space left by both tabs, including the live media count.
 */
const { width } = useElementSize(useTemplateRef<HTMLElement>('spaceRef'))
/**
 * Measure both translations independently of the visible link.
 */
const { width: fullWidth } = useElementSize(
  useTemplateRef<HTMLElement>('fullRef'),
)
/**
 * Minimum readable label for the active locale.
 */
const { width: shortWidth } = useElementSize(
  useTemplateRef<HTMLElement>('shortRef'),
)
/**
 * Match the compact layout of media rows in narrow popups.
 */
const compact = useMediaQuery('(max-width: 330px)')

/**
 * Reserve 15px for the heart and 5px for the gap. Never displace either tab.
 */
const label = computed(() => {
  const available = width.value - 20

  if (!compact.value && fullWidth.value && fullWidth.value <= available) {
    return i18n.t('sponsor.title')
  }

  return shortWidth.value && shortWidth.value <= available
    ? i18n.t('sponsor.short')
    : ''
})
</script>

<template>
  <div
    ref="spaceRef"
    class="relative flex min-w-0 flex-1 justify-end text-xs font-medium whitespace-nowrap"
  >
    <div
      aria-hidden="true"
      class="invisible absolute inset-0 overflow-hidden"
    >
      <span
        ref="fullRef"
        class="block w-max"
        >{{ i18n.t('sponsor.title') }}</span
      >
      <span
        ref="shortRef"
        class="block w-max"
        >{{ i18n.t('sponsor.short') }}</span
      >
    </div>
    <HintTooltip
      v-if="label"
      :text="i18n.t('sponsor.open')"
    >
      <a
        :aria-label="[label, i18n.t('sponsor.open')].join(' · ')"
        href="/options.html#support"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex h-9.75 items-center gap-1.25 rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      >
        <Heart
          class="size-3.75 shrink-0"
          aria-hidden="true"
        />{{ label }}
      </a>
    </HintTooltip>
  </div>
</template>
