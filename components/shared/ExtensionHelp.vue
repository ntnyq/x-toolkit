<script lang="ts" setup>
import { ShieldCheck } from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Item } from '~/components/ui/item'
import { Kbd, KbdGroup } from '~/components/ui/kbd'
import { Separator } from '~/components/ui/separator'
import HelpDisclosure from './HelpDisclosure.vue'

/**
 * Translation lookup for this view.
 */
const { t } = i18n
</script>

<template>
  <section class="space-y-7 text-sm">
    <h2 class="text-xl font-semibold">{{ t('guide.title') }}</h2>
    <div>
      <div class="pb-5">
        <strong>{{ t('guide.steps') }}</strong>
        <ol
          class="mt-3 list-inside list-decimal space-y-2 leading-relaxed marker:font-semibold marker:text-highlight-foreground [&>li]:rounded-lg [&>li]:bg-muted/60 [&>li]:px-4 [&>li]:py-2.5"
        >
          <li>{{ t('guide.stepOne') }}</li>
          <li>{{ t('guide.stepTwo') }}</li>
          <li>{{ t('guide.stepThree') }}</li>
        </ol>
      </div>
      <Separator /><Item class="justify-between gap-3 border-0 px-0 py-5">
        <div class="min-w-48 flex-1">
          <strong>{{ t('panel.options') }}</strong>
          <p class="mt-2 text-[13px] text-muted-foreground">
            {{ t('guide.shortcutHelp') }}
          </p>
        </div>
        <KbdGroup
          ><Kbd class="border shadow-xs">Alt</Kbd> +
          <Kbd class="border shadow-xs">O</Kbd></KbdGroup
        >
      </Item>
      <Separator /><Item class="justify-between gap-3 border-0 px-0 py-5">
        <div class="min-w-48 flex-1">
          <strong>{{ t('browsingHistory.title') }}</strong>
          <p class="mt-2 text-[13px] text-muted-foreground">
            {{ t('browsingHistory.find') }}
          </p>
        </div>
        <Button
          as="a"
          href="#browsing-history"
          variant="outline"
          size="sm"
          ><UiIcon name="history" />{{ t('browsingHistory.settings') }}</Button
        > </Item
      ><Separator />
      <HelpDisclosure
        :title="t('guide.troubleshootingTitle')"
        class="py-4 text-sm"
        ><p>{{ t('guide.troubleshootingHelp') }}</p>
        <p>{{ t('guide.formatsHelp') }}</p>
        <p>{{ t('guide.languageHelp') }}</p></HelpDisclosure
      >
    </div>
    <div>
      <h3 class="mb-3 flex items-center gap-2 text-base font-semibold">
        <ShieldCheck class="size-4" />{{ t('browsingHistory.privacy') }}
      </h3>
      <div class="space-y-2 text-[13px] leading-relaxed text-muted-foreground">
        <p>{{ t('browsingHistory.privacyHelp') }}</p>
        <p>{{ t('guide.privacyHelp') }} {{ t('download.notice') }}</p>
      </div>
    </div>
  </section>
</template>
