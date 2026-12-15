<script lang="ts" setup>
import { i18n } from '#i18n'
import ExtensionHelp from '~/components/shared/ExtensionHelp.vue'
import SettingsSection from '~/components/shared/SettingsSection.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Button } from '~/components/ui/button'
import { Toaster } from '~/components/ui/sonner'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import DownloadSettings from '~/features/preferences/DownloadSettings.vue'
import ThemeSettings from '~/features/preferences/ThemeSettings.vue'

const { themeStyle } = useTheme()

const overlayRef = useTemplateRef('overlayRef')

provideOverlayTarget(overlayRef)
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background text-foreground font-sans"
  >
    <SurfaceHeader
      :title="i18n.t('extension.name')"
      class="border-b border-border px-5 py-4 sm:px-8"
    >
      <a
        :aria-label="i18n.t('guide.title')"
        :title="i18n.t('guide.title')"
        href="/welcome.html"
        class="flex size-8 items-center justify-center rounded-md text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
        ><UiIcon name="help"
      /></a>
    </SurfaceHeader>
    <div class="mx-auto max-w-146 px-5 py-8 sm:py-10">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-2xl font-semibold">{{ i18n.t('common.settings') }}</h2>
        <span class="flex items-center gap-1 text-[11px] text-muted-foreground"
          ><UiIcon
            name="check"
            class="size-3"
          />{{ i18n.t('settings.autoSave') }}</span
        >
      </div>
      <DownloadSettings />
      <ThemeSettings />
      <SettingsSection
        :title="i18n.t('changelog.title')"
        icon="history"
      >
        <p class="text-xs text-muted-foreground leading-relaxed">
          {{ i18n.t('changelog.description') }}
        </p>
        <Button
          as="a"
          href="/changelog.html"
          target="_blank"
          rel="noreferrer"
          variant="outline"
          size="sm"
        >
          {{ i18n.t('changelog.view') }}
          <UiIcon name="external" />
        </Button>
      </SettingsSection>
      <ExtensionHelp />
    </div>
    <Toaster position="bottom-right" />
    <div ref="overlayRef" />
  </main>
</template>
