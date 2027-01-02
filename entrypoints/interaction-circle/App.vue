<script lang="ts" setup>
import { RefreshCw, Users } from '@lucide/vue'
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import { formatDay, HistoryAccount } from '~/features/browsing-history'
import {
  CIRCLE_INTERACTION_KINDS,
  CIRCLE_PARTICIPANT_LIMITS,
  MAX_CIRCLE_EXCLUDED_USERS,
  useCircleTask,
} from '~/features/interaction-circle'
import CirclePreview from '~/features/interaction-circle/components/CirclePreview.vue'
import type { CirclePicture } from '~/features/interaction-circle'

/**
 * Theme and overlay root shared with standalone extension pages.
 */
const { themeStyle } = useTheme()

/**
 * Destination for themed select menus.
 */
const overlayRef = useTemplateRef('overlayRef')

provideOverlayTarget(overlayRef)
/**
 * Local ranking query and background collection lifecycle.
 */
const {
  account,
  avatars,
  accounts,
  viewerId,
  refresh,
  period,
  limit,
  excluded,
  earliestDay,
  today,
  activeRunId,
  start,
  end,
  range,
  dates,
  direction,
  kinds,
  result,
  requestError,
  isPending,
  executeCircleAction,
} = useCircleTask()

/**
 * Export side in pixels.
 */
const size = shallowRef(2048)
/**
 * Background shared by preview and PNG.
 */
const background = shallowRef<CirclePicture['background']>('white')
/**
 * Include identifying text only when explicitly selected.
 */
const caption = shallowRef(false)
/**
 * Focused participant for the inline breakdown.
 */
const selectedId = shallowRef('')

/**
 * Ranked rows remaining after exclusions.
 */
const peers = computed(() => result.value?.ranking ?? [])
/**
 * Selected participant, if still displayed.
 */
const selected = computed(() =>
  peers.value.find(peer => peer.peerId === selectedId.value),
)
/**
 * Keep the owner first and preserve ranking order during image loading.
 */
const profiles = computed(() => [
  {
    userId: viewerId.value,
    handle: account.value?.handle,
    avatarUrl: result.value?.owner?.avatarUrl,
  },
  ...peers.value.map(peer => peer.profile ?? { userId: peer.peerId }),
])
/**
 * Totals describe the full filtered result, before image limits.
 */
const stats = computed(
  () =>
    `${i18n.t('circle.people')} ${result.value?.participants} · ${i18n.t('circle.total')} ${result.value?.totals?.total}`,
)
/**
 * Layout changes reuse the same profile array and decoded images.
 */
const picture = computed<CirclePicture>(() => ({
  profiles: profiles.value,
  background: background.value,
  caption: caption.value
    ? [`@${account.value?.handle}`, `${dates.value} · ${stats.value}`]
    : undefined,
}))
/**
 * Explain whether a query is still running or needs more records.
 */
const emptyMessage = computed(() => {
  if (activeRunId.value) {
    return i18n.t('circle.running')
  }

  return i18n.t(result.value?.runs.length ? 'circle.filtered' : 'circle.empty')
})

/**
 * Presets count local days including today. Zero enables manual dates.
 */
const PERIODS = [
  [1, 'today'],
  [7, 'week'],
  [30, 'month'],
  [0, 'custom'],
] as const
/**
 * The unfiltered direction includes both incoming and outgoing events.
 */
const DIRECTIONS = ['all', 'outgoing', 'incoming'] as const
/**
 * Canvas fill choices.
 */
const BACKGROUNDS = ['white', 'dark', 'transparent'] as const
/**
 * Color samples matching the canvas fills.
 */
const SWATCHES = {
  white: '#fff',
  dark: '#121821',
  transparent: 'repeating-conic-gradient(#fff 0 25%,#ccd1d8 0 50%) 0/12px 12px',
}
/**
 * Available image dimensions in pixels.
 */
const SIZES = [1024, 2048, 4096]
/**
 * Time zone used for local calendar boundaries.
 */
const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * Ask before permanently removing the selected account's records.
 */
async function clearRecords() {
  await executeCircleAction('clear')

  if (!requestError.value) {
    excluded.value.clear()
  }
}

/**
 * Toggle one kind without mutating the current query snapshot.
 * @param kind - Interaction type selected in the filter group.
 */
function toggleKind(kind: (typeof CIRCLE_INTERACTION_KINDS)[number]) {
  kinds.value = kinds.value.includes(kind)
    ? kinds.value.filter(key => key !== kind)
    : [...kinds.value, kind]
}

watch(viewerId, () => {
  selectedId.value = ''
})
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background font-sans text-sm text-foreground"
  >
    <SurfaceHeader
      :title="i18n.t('extension.name')"
      class="border-b sm:px-8"
    >
      <HistoryAccount
        v-model="viewerId"
        v-if="accounts.length"
        :accounts
        class="max-w-[42vw]"
      />
      <IconButton
        @click="refresh"
        :disabled="isPending"
        :label="i18n.t('circle.refresh')"
        icon="refresh"
      />
    </SurfaceHeader>
    <div class="min-h-[calc(100vh-54px)] bg-muted/40">
      <div class="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-8">
        <header class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-2xl font-semibold tracking-tight">
              {{ i18n.t('circle.title') }}
            </h2>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ dates ? `${dates} · ${zone}` : i18n.t('circle.invalidRange') }}
            </p>
          </div>
          <Button
            @click="executeCircleAction('cancel')"
            v-if="activeRunId"
            :disabled="isPending"
            >{{ i18n.t('circle.stop') }}</Button
          >
          <Button
            @click="executeCircleAction('start')"
            v-else
            :disabled="isPending || !account?.connected || !range"
            ><RefreshCw />{{ i18n.t('circle.update') }}</Button
          >
        </header>
        <p
          v-if="requestError"
          role="alert"
          class="text-destructive"
        >
          {{ i18n.t(requestError) }}
        </p>
        <p
          v-if="!account?.connected && !isPending"
          role="status"
        >
          {{ i18n.t('circle.login') }}
        </p>
        <p class="text-xs/relaxed text-muted-foreground">
          {{ i18n.t('circle.notice') }}
        </p>
        <div class="grid items-start gap-5 md:grid-cols-[19rem_minmax(0,1fr)]">
          <aside
            class="order-2 min-w-0 space-y-5 rounded-xl border bg-background p-5 md:order-1"
          >
            <fieldset
              :disabled="!!activeRunId"
              class="space-y-2"
            >
              <legend class="mb-2 font-medium">
                {{ i18n.t('circle.period') }}
              </legend>
              <div class="flex rounded-lg bg-muted p-1">
                <Button
                  @click="period = days"
                  v-for="[days, label] in PERIODS"
                  :key="days"
                  :aria-pressed="period === days"
                  size="sm"
                  variant="ghost"
                  class="flex-1 px-1 text-xs aria-pressed:bg-background aria-pressed:shadow-sm"
                  >{{ i18n.t(`circle.${label}`) }}</Button
                >
              </div>
              <template v-if="!period">
                <Input
                  v-model="start"
                  :aria-label="i18n.t('circle.start')"
                  :min="earliestDay"
                  :max="today"
                  type="date"
                />
                <Input
                  v-model="end"
                  :aria-label="i18n.t('circle.endDate')"
                  :min="start"
                  :max="today"
                  type="date"
                />
              </template>
            </fieldset>
            <fieldset>
              <legend class="mb-2 font-medium">
                {{ i18n.t('circle.direction') }}
              </legend>
              <div class="flex rounded-lg bg-muted p-1">
                <Button
                  @click="direction = value === 'all' ? undefined : value"
                  v-for="value in DIRECTIONS"
                  :key="value"
                  :aria-pressed="(direction ?? 'all') === value"
                  variant="ghost"
                  size="sm"
                  class="flex-1 px-1 text-xs aria-pressed:bg-background aria-pressed:shadow-sm"
                  >{{ i18n.t(`circle.${value}`) }}</Button
                >
              </div>
            </fieldset>
            <fieldset>
              <legend class="mb-2 font-medium">
                {{ i18n.t('circle.kinds') }}
              </legend>
              <div class="flex flex-wrap gap-2">
                <Button
                  @click="toggleKind(kind)"
                  v-for="kind in CIRCLE_INTERACTION_KINDS"
                  :key="kind"
                  :aria-pressed="kinds.includes(kind)"
                  variant="outline"
                  size="xs"
                  class="aria-pressed:border-primary/30 aria-pressed:bg-primary/10 aria-pressed:text-primary"
                  >{{ kinds.includes(kind) ? '✓ ' : ''
                  }}{{ i18n.t(`circle.${kind}`) }}</Button
                >
              </div>
            </fieldset>
            <div class="space-y-2 border-t pt-4">
              <p class="font-medium">{{ i18n.t('circle.limit') }}</p>
              <Select v-model="limit"
                ><SelectTrigger
                  :aria-label="i18n.t('circle.limit')"
                  class="w-full"
                  ><SelectValue /></SelectTrigger
                ><SelectContent
                  ><SelectItem
                    v-for="n in CIRCLE_PARTICIPANT_LIMITS"
                    :key="n"
                    :value="n"
                    >{{ n }}</SelectItem
                  ></SelectContent
                ></Select
              >
            </div>
            <fieldset>
              <legend class="mb-2 font-medium">
                {{ i18n.t('circle.background') }}
              </legend>
              <div class="flex items-center gap-3">
                <Button
                  @click="background = color"
                  v-for="color in BACKGROUNDS"
                  :key="color"
                  :style="{ background: SWATCHES[color] }"
                  :aria-pressed="background === color"
                  :aria-label="i18n.t(`circle.${color}`)"
                  variant="outline"
                  size="icon-sm"
                  class="rounded-full aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2"
                />
                <span class="text-xs text-muted-foreground">{{
                  i18n.t(`circle.${background}`)
                }}</span>
              </div>
            </fieldset>
            <div class="space-y-2">
              <p class="font-medium">{{ i18n.t('circle.size') }}</p>
              <Select v-model="size"
                ><SelectTrigger
                  :aria-label="i18n.t('circle.size')"
                  class="w-full"
                  ><SelectValue /></SelectTrigger
                ><SelectContent
                  ><SelectItem
                    v-for="n in SIZES"
                    :key="n"
                    :value="n"
                    >{{ n }} × {{ n }} px</SelectItem
                  ></SelectContent
                ></Select
              >
            </div>
            <label class="flex items-center gap-2 text-xs"
              ><Checkbox v-model="caption" />{{
                i18n.t('circle.caption')
              }}</label
            >
            <details
              v-if="result?.runs.length"
              :open="!!activeRunId"
              class="rounded-lg bg-muted/60 p-3 text-xs"
            >
              <summary class="cursor-pointer font-medium">
                {{ i18n.t('circle.sources') }}
              </summary>
              <div
                v-for="item in result.runs"
                :key="item.source"
                class="mt-3"
              >
                <div class="flex justify-between">
                  <strong>{{ i18n.t(`circle.${item.source}`) }}</strong
                  >{{
                    i18n.t(
                      `circle.${item.status === 'limit' ? 'limitReached' : item.status}`,
                    )
                  }}
                </div>
                {{ item.posts }} ·
                {{ item.earliestMs ? formatDay(item.earliestMs) : '—' }}
              </div>
              <AlertDialog>
                <AlertDialogTrigger as-child
                  ><Button
                    :disabled="isPending || !!activeRunId"
                    variant="ghost"
                    size="sm"
                    class="mt-3 text-destructive"
                    >{{ i18n.t('circle.clear') }}</Button
                  ></AlertDialogTrigger
                >
                <AlertDialogContent>
                  <AlertDialogTitle
                    >{{ i18n.t('circle.clear') }} · @{{
                      account?.handle
                    }}</AlertDialogTitle
                  >
                  <AlertDialogDescription>{{
                    i18n.t('circle.confirm')
                  }}</AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{{
                      i18n.t('common.cancel')
                    }}</AlertDialogCancel>
                    <AlertDialogAction @click="clearRecords">{{
                      i18n.t('circle.clear')
                    }}</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </details>
          </aside>
          <section class="order-1 min-w-0 space-y-4 md:order-2">
            <div
              class="flex min-h-80 flex-col rounded-xl border bg-background md:min-h-136"
            >
              <div
                class="flex flex-wrap items-center justify-between gap-2 p-5"
              >
                <h3 class="font-semibold">{{ i18n.t('circle.preview') }}</h3>
                <span class="text-xs text-muted-foreground"
                  >{{ i18n.t('circle.shown') }} {{ peers.length }}</span
                >
              </div>
              <CirclePreview
                @select="selectedId = $event"
                v-if="peers.length && !activeRunId"
                :avatars
                :picture
                :size
                :filename="`interaction-circle_${dates.replace(' – ', '_')}.png`"
                ><strong class="mr-auto text-xs">{{
                  stats
                }}</strong></CirclePreview
              >
              <div
                v-else
                class="m-auto flex flex-col items-center gap-4 p-6 text-center text-muted-foreground"
                role="status"
              >
                <Users
                  class="size-10"
                  stroke-width="1.25"
                />
                {{ emptyMessage }}
                <Button
                  @click="excluded.clear()"
                  v-if="excluded.size"
                  variant="outline"
                  >{{ i18n.t('circle.restore') }}</Button
                >
                <Button disabled>{{ i18n.t('circle.download') }}</Button>
              </div>
            </div>
            <div
              v-if="peers.length"
              class="rounded-xl border bg-background p-4"
            >
              <div class="flex items-center justify-between gap-2">
                <h3 class="font-semibold">{{ i18n.t('circle.ranking') }}</h3>
                <Button
                  @click="excluded.clear()"
                  v-if="excluded.size"
                  variant="outline"
                  size="sm"
                  >{{ i18n.t('circle.restore') }} ({{ excluded.size }})</Button
                >
              </div>
              <div
                v-if="selected"
                class="my-3 space-y-2 rounded-lg bg-muted p-3 text-xs"
                aria-live="polite"
              >
                <div class="flex items-center justify-between gap-2">
                  <strong class="truncate"
                    >@{{ selected.profile?.handle ?? selected.peerId }}</strong
                  ><Button
                    @click="excluded.add(selected.peerId)"
                    :disabled="excluded.size >= MAX_CIRCLE_EXCLUDED_USERS"
                    variant="outline"
                    size="sm"
                    >{{ i18n.t('circle.exclude') }}</Button
                  >
                </div>
                <div class="flex flex-wrap gap-3">
                  <span
                    v-for="kind in CIRCLE_INTERACTION_KINDS"
                    :key="kind"
                    >{{ i18n.t(`circle.${kind}`) }} {{ selected[kind] }}</span
                  >
                </div>
                <time>{{ new Date(selected.lastMs).toLocaleString() }}</time>
              </div>
              <ol class="mt-2 max-h-64 overflow-auto">
                <li
                  v-for="(peer, index) in peers"
                  :key="peer.peerId"
                >
                  <Button
                    @click="selectedId = peer.peerId"
                    :aria-pressed="selectedId === peer.peerId"
                    variant="ghost"
                    class="w-full justify-start aria-pressed:bg-muted"
                    ><span class="w-9 text-muted-foreground">{{
                      index + 1
                    }}</span
                    ><span class="truncate"
                      >@{{ peer.profile?.handle ?? peer.peerId }}</span
                    ><span class="ml-auto">{{ peer.total }}</span></Button
                  >
                </li>
              </ol>
            </div>
          </section>
        </div>
      </div>
    </div>
    <div ref="overlayRef" />
  </main>
</template>
