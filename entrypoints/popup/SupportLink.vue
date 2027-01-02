<script lang="ts" setup>
import { Heart } from '@lucide/vue'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
</script>

<template>
  <HintTooltip :text="i18n.t('sponsor.open')">
    <a
      :aria-label="
        [i18n.t('sponsor.title'), i18n.t('sponsor.open')].join(' · ')
      "
      href="/options.html#support"
      target="_blank"
      rel="noopener noreferrer"
      class="ml-auto inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-11"
    >
      <Heart
        class="size-3.75 shrink-0"
        aria-hidden="true"
      />
    </a>
  </HintTooltip>
</template>
