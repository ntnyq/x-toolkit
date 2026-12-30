<script lang="ts" setup>
import { CalendarDays, Gift, Heart, Info } from '@lucide/vue'
import { i18n } from '#i18n'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { useSponsorLinks } from '~/composables/useSponsorLinks'
import { PATREON_MEMBERSHIP_URL, PATREON_SHOP_URL } from '~/constants/project'

/**
 * Visibility of support links outside the About card.
 */
const { showSponsorLinks, isBusy, hasError, setSponsorLinks } =
  useSponsorLinks()

/**
 * Billing terms and destinations in reading order. Blend accents with theme ink
 * so system dark mode works without an explicit theme attribute.
 */
const SUPPORT_OPTIONS = [
  {
    title: 'sponsor.once',
    billing: 'sponsor.noRenewal',
    icon: Gift,
    tone: 'bg-emerald-500/10 text-[color-mix(in_srgb,var(--xtk-default-ink)_55%,#10b981)]',
    detail: 'sponsor.products',
    action: 'sponsor.shop',
    href: PATREON_SHOP_URL,
  },
  {
    title: 'sponsor.monthly',
    billing: 'sponsor.renews',
    icon: CalendarDays,
    tone: 'bg-violet-500/10 text-[color-mix(in_srgb,var(--xtk-default-ink)_55%,#8b5cf6)]',
    detail: 'sponsor.membership',
    action: 'sponsor.tiers',
    href: PATREON_MEMBERSHIP_URL,
  },
] as const
</script>

<template>
  <Card
    class="@container gap-4 p-4 sm:p-5 wrap-anywhere"
    role="region"
    aria-labelledby="support"
  >
    <div class="flex items-start gap-3">
      <span
        class="grid size-9 shrink-0 place-items-center rounded-xl bg-rose-500/10 text-[color-mix(in_srgb,var(--xtk-default-ink)_30%,#f43f5e)]"
      >
        <Heart
          class="size-5"
          aria-hidden="true"
        />
      </span>
      <div class="min-w-0">
        <h3
          id="support"
          tabindex="-1"
          class="scroll-mt-12 text-base font-semibold focus:outline-none"
        >
          {{ i18n.t('sponsor.title') }}
        </h3>
        <p
          class="mt-1 text-pretty text-[13px] leading-relaxed text-muted-foreground"
        >
          {{ i18n.t('sponsor.description') }}
        </p>
      </div>
    </div>
    <div class="grid gap-3 @min-[34rem]:grid-cols-2">
      <div
        v-for="option in SUPPORT_OPTIONS"
        :key="option.href"
        class="flex min-w-0 flex-col gap-3 rounded-xl border bg-secondary/50 p-3 @min-[34rem]:p-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4
            :id="option.title"
            class="flex items-center gap-2 font-semibold"
          >
            <component
              :is="option.icon"
              aria-hidden="true"
              class="size-4 shrink-0"
            />{{ i18n.t(option.title) }}
          </h4>
          <Badge
            :class="option.tone"
            :id="option.billing"
            variant="secondary"
            class="max-w-full whitespace-normal text-xs"
            >{{ i18n.t(option.billing) }}</Badge
          >
        </div>
        <p
          :id="option.detail"
          class="text-pretty text-[13px] leading-relaxed text-muted-foreground"
        >
          {{ i18n.t(option.detail) }}
        </p>
        <Button
          :href="option.href"
          :aria-describedby="
            [
              option.title,
              option.billing,
              option.detail,
              'support-notice',
            ].join(' ')
          "
          as="a"
          variant="outline"
          target="_blank"
          rel="noopener noreferrer"
          class="mt-auto h-auto min-h-11 w-full rounded-lg text-center whitespace-normal focus-visible:ring-ring"
        >
          {{ i18n.t(option.action)
          }}<UiIcon
            name="external"
            class="size-4 shrink-0"
            aria-hidden="true"
          />
        </Button>
      </div>
    </div>
    <p
      id="support-notice"
      class="flex items-start gap-2 text-xs/relaxed text-muted-foreground"
    >
      <Info
        class="mt-0.5 size-3.5 shrink-0"
        aria-hidden="true"
      />{{ i18n.t('sponsor.notice') }}
    </p>
    <div class="flex items-center justify-between gap-4 border-t pt-4">
      <Label
        for="show-sponsor-links"
        class="leading-snug"
      >
        {{ i18n.t('sponsor.showLinks') }}
      </Label>
      <Switch
        @update:model-value="setSponsorLinks"
        :model-value="showSponsorLinks"
        :disabled="isBusy"
        id="show-sponsor-links"
      />
    </div>
    <p
      v-if="hasError"
      role="alert"
      class="text-sm text-destructive"
    >
      {{ i18n.t('sponsor.preferenceError') }}
    </p>
  </Card>
</template>
