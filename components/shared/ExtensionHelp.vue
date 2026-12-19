<script lang="ts" setup>
import { BookOpen, ShieldCheck } from '@lucide/vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import HelpDisclosure from './HelpDisclosure.vue'

/**
 * Translation lookup for this view.
 */
const { t } = i18n
/**
 * Installed extension version displayed beside the release notes.
 */
const version = browser.runtime.getManifest().version
</script>

<template>
  <section class="space-y-7 text-sm">
    <h2 class="text-xl font-semibold">{{ t('browsingHistory.about') }}</h2>
    <div class="flex flex-wrap items-center gap-2 rounded-xl border p-4">
      <AppIcon class="size-6" /><strong>{{ t('extension.name') }}</strong
      ><span class="mr-auto text-xs text-muted-foreground">v{{ version }}</span
      ><Button
        as="a"
        href="/changelog.html"
        variant="outline"
        size="sm"
        target="_blank"
        rel="noreferrer"
        ><UiIcon name="external" />{{ t('changelog.view') }}</Button
      >
    </div>
    <div class="divide-y">
      <h3 class="flex items-center gap-2 border-0 pb-2 text-base font-semibold">
        <BookOpen class="size-4" />{{ t('guide.title') }}
      </h3>
      <div class="py-5">
        <strong>{{ t('guide.steps') }}</strong>
        <ol
          class="mt-2 list-decimal space-y-1.5 pl-5 text-[13px] text-muted-foreground"
        >
          <li>{{ t('guide.stepOne') }}</li>
          <li>{{ t('guide.stepTwo') }}</li>
          <li>{{ t('guide.stepThree') }}</li>
        </ol>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 py-5">
        <div class="min-w-48 flex-1">
          <strong>{{ t('panel.options') }}</strong>
          <p class="mt-2 text-[13px] text-muted-foreground">
            {{ t('guide.shortcutHelp') }}
          </p>
        </div>
        <div>
          <kbd class="rounded-sm border px-2 py-1">Alt</kbd> +
          <kbd class="rounded-sm border px-2 py-1">O</kbd>
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 py-5">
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
        >
      </div>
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
