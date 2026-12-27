<script lang="ts" setup>
import { i18n } from '#i18n'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { useTheme } from '~/composables/useTheme'
import ProfileSignals from '~/features/visibility/ProfileSignals.vue'
import ReportHistory from '~/features/visibility/ReportHistory.vue'

/**
 * Use the extension's own theme on the standalone page.
 */
const { themeStyle } = useTheme()
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background text-foreground font-sans text-sm"
  >
    <SurfaceHeader
      :title="i18n.t('extension.name')"
      class="border-b border-border px-5 py-4 sm:px-8"
    />
    <div class="max-w-3xl mx-auto px-4 py-8 space-y-6">
      <header class="space-y-2">
        <h1 class="font-semibold text-2xl">{{ i18n.t('visibility.title') }}</h1>
        <p class="text-muted-foreground">{{ i18n.t('visibility.local') }}</p>
      </header>
      <Tabs
        default-value="checks"
        class="gap-4"
      >
        <TabsList
          :aria-label="i18n.t('visibility.title')"
          class="border-b"
        >
          <TabsTrigger
            value="checks"
            class="text-sm whitespace-normal"
            >{{ i18n.t('visibility.checks') }}</TabsTrigger
          >
          <TabsTrigger
            value="reports"
            class="text-sm whitespace-normal"
            >{{ i18n.t('visibility.report') }}</TabsTrigger
          >
        </TabsList>
        <TabsContent
          value="checks"
          class="space-y-4 data-[state=inactive]:hidden"
          force-mount
          ><ProfileSignals
        /></TabsContent>
        <TabsContent
          value="reports"
          class="data-[state=inactive]:hidden"
          force-mount
          ><ReportHistory
        /></TabsContent>
      </Tabs>
    </div>
  </main>
</template>
