<script lang="ts" setup>
import { Heart } from '@lucide/vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Badge } from '~/components/ui/badge'
import { useSponsorLinks } from '~/composables/useSponsorLinks'
import { CHANGELOG_ENTRIES } from '~/constants/changelog'

/**
 * Visibility of support links outside the About card.
 */
const { showSponsorLinks } = useSponsorLinks()

/**
 * Formats release dates in UTC for the active interface language.
 */
const dateFormatter = computed(
  () =>
    new Intl.DateTimeFormat(i18n.t('extension.language'), {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }),
)
/**
 * Release entries with dates formatted for the current locale.
 */
const entries = computed(() =>
  CHANGELOG_ENTRIES.map(entry => ({
    ...entry,
    formattedDate: dateFormatter.value.format(
      new Date(`${entry.date}T00:00:00Z`),
    ),
  })),
)

/**
 * Installed version highlighted in the release history.
 */
const currentVersion = browser.runtime.getManifest().version
</script>

<template>
  <div class="mx-auto max-w-170 px-5 py-8 sm:py-10">
    <h2 class="text-2xl font-semibold">{{ i18n.t('changelog.title') }}</h2>
    <p class="mt-3 text-sm/relaxed text-muted-foreground">
      {{ i18n.t('changelog.description') }}
    </p>
    <p class="mt-3 text-xs text-muted-foreground">
      {{ i18n.t('changelog.installedVersion', [currentVersion]) }}
    </p>
    <div class="mt-8 space-y-6">
      <template
        v-for="entry in entries"
        :key="entry.version"
      >
        <section
          :aria-labelledby="`release-${entry.version}`"
          class="rounded-xl border border-border p-5 sm:p-6"
        >
          <div class="flex flex-wrap items-center gap-3">
            <h3
              :id="`release-${entry.version}`"
              class="text-lg font-semibold"
            >
              v{{ entry.version }}
            </h3>
            <Badge
              v-if="entry.version === currentVersion"
              variant="secondary"
              >{{ i18n.t('changelog.currentVersion') }}</Badge
            >
            <time
              :datetime="entry.date"
              class="text-xs text-muted-foreground"
              >{{ entry.formattedDate }}</time
            >
          </div>
          <ul class="mt-5 space-y-4">
            <li
              v-for="change in entry.changes"
              :key="change.key"
              class="flex flex-col items-start gap-2 text-sm/relaxed sm:flex-row sm:gap-3"
            >
              <Badge
                variant="outline"
                class="rounded-sm text-muted-foreground"
                >{{ i18n.t(change.type) }}</Badge
              >
              <span>{{ i18n.t(change.key) }}</span>
            </li>
          </ul>
        </section>
        <p
          v-if="showSponsorLinks && entry.version === currentVersion"
          class="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground wrap-anywhere"
        >
          {{ i18n.t('sponsor.updates') }}
          <a
            href="/options.html#support"
            class="inline-flex min-h-9 items-center gap-2 rounded-sm font-semibold text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
          >
            <Heart
              class="size-4 shrink-0"
              aria-hidden="true"
            />{{ i18n.t('sponsor.title') }}
          </a>
        </p>
      </template>
    </div>
  </div>
</template>
