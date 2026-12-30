<script lang="ts" setup>
import {
  ArrowUpRight,
  CalendarMinus,
  CheckCircle2,
  CirclePlay,
  Clapperboard,
  ExternalLink,
  Film,
  Images,
  Link,
  ListChecks,
  Radio,
  Share2,
  TextAlignStart,
} from '@lucide/vue'
import { formatDurationClock } from '@ntnyq/utils'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '~/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_STATE_LABELS,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { buildShareLinks, ShareDialog } from '~/features/sharing'
import { summarizeDownloads } from '../utils/downloadLinks'
import type { ShareLinks } from '~/features/sharing'
import type { LinkedTask, Visit } from '~/schemas/browsing-history/model'

/**
 * Inputs for one row of the account timeline.
 */
interface Props {
  /**
   * Daily visit for the current viewer.
   */
  visit: Visit
  /**
   * Tasks retained by the queue, scoped to this viewer.
   */
  tasks: LinkedTask[]
  /**
   * Literal search string for excerpt highlighting.
   */
  query: string
  /**
   * Event timestamp selected by the sort mode.
   */
  time: number
  /**
   * Marks the first entry in the results.
   */
  first: boolean
}

/**
 * Current row and its display context.
 */
const props = defineProps<Props>()

/**
 * Passes row actions to the owning view.
 */
const emit = defineEmits<{
  author: [name: string]
  remove: [all: boolean]
  select: []
  copy: [url: string]
}>()

/**
 * Whether to reveal the full locally saved excerpt.
 */
const isExpanded = shallowRef(false)
/**
 * Optional format chooser alongside the existing direct copy action.
 */
const shareLinks = shallowRef<ShareLinks>()
/**
 * Whether linked tasks are visible below the daily entry.
 */
const isDetailsOpen = shallowRef(false)

/**
 * Canonical post link without query parameters.
 */
const link = computed(() => `https://x.com/i/status/${props.visit.postId}`)
/**
 * Live download counts and matching tasks for this post.
 */
const summary = computed(() => summarizeDownloads(props.visit, props.tasks))
/**
 * Most recent unfinished or unsuccessful task, excluding covers.
 */
const status = computed(() =>
  summary.value.related.find(
    item =>
      item.kind !== MEDIA_KINDS.poster
      && item.state !== DOWNLOAD_STATES.complete,
  ),
)
/**
 * Primary action for complete, interrupted or selectable media.
 */
const actionLabel = computed(() => {
  if (summary.value.finished) {
    return i18n.t('browsingHistory.details')
  }

  return i18n.t(
    status.value?.state === DOWNLOAD_STATES.interrupted
      ? 'common.retry'
      : 'selection.videos',
  )
})

/**
 * One label per type with a count or the single item duration.
 */
const media = computed(() =>
  [...new Set(props.visit.media.map(item => item.kind))].map(kind => {
    const matches = props.visit.media.filter(item => item.kind === kind)
    const duration = matches[0]?.durationMs
    const suffix =
      matches.length > 1
        ? ` × ${matches.length}`
        : duration
          ? ` ${formatDurationClock(Math.round(duration / 1000), {
              mode: 'totalMinutes',
            })}`
          : ''

    return {
      kind,
      label: i18n.t(`archive.${kind}`) + suffix,
    }
  }),
)
/**
 * Literal text segments before, within and after the first search match.
 */
const excerpt = computed(() => {
  const text = props.visit.excerpt ?? props.visit.postId
  const query = props.query.trim()
  const start = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1

  return start < 0
    ? [text]
    : [
        text.slice(0, start),
        text.slice(start, start + query.length),
        text.slice(start + query.length),
      ]
})

/**
 * Local time of day in the extension language.
 */
const clock = computed(
  () =>
    new Intl.DateTimeFormat(i18n.t('extension.language'), {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
)

/**
 * Icons for the supported history media types.
 */
const MEDIA_ICONS = {
  video: Clapperboard,
  photo: Images,
  animated_gif: Film,
  replay: Radio,
}

/**
 * Translation lookup for this view.
 */
const { t } = i18n
</script>

<template>
  <article
    class="grid grid-cols-[42px_1fr] gap-2 text-sm min-[700px]:grid-cols-[60px_1fr] min-[700px]:gap-7"
  >
    <time
      class="relative pt-5 text-[13px] tabular-nums text-muted-foreground min-[700px]:border-r"
    >
      <span
        :class="first && 'border-foreground! bg-foreground!'"
        class="absolute top-6 -right-1.25 hidden size-2.25 rounded-full border border-input bg-background ring-4 ring-background min-[700px]:block"
      />
      {{ clock.format(time) }}</time
    >
    <Collapsible
      v-model:open="isDetailsOpen"
      class="min-w-0 border-b py-5"
    >
      <div
        class="flex flex-col gap-2 min-[700px]:flex-row min-[700px]:items-center"
      >
        <div class="min-w-0 flex-1 space-y-1.5">
          <div class="flex flex-wrap items-center gap-3">
            <Button
              @click="emit('author', `@${visit.author}`)"
              v-if="visit.author"
              variant="link"
              class="h-auto cursor-pointer whitespace-normal p-0 font-semibold wrap-anywhere"
            >
              @{{ visit.author }}
            </Button>
            <span class="border-l pl-3 text-xs text-muted-foreground">{{
              t(
                visit.source === 'search'
                  ? 'browsingHistory.searchSource'
                  : `browsingHistory.${visit.source}`,
              )
            }}</span>
          </div>
          <Button
            @click="isExpanded = !isExpanded"
            :aria-expanded="isExpanded"
            variant="link"
            class="block h-auto max-w-full whitespace-normal p-0 text-left font-normal leading-relaxed wrap-anywhere hover:no-underline"
          >
            <span :class="isExpanded ? 'block' : 'line-clamp-2'"
              >{{ excerpt[0]
              }}<mark
                v-if="excerpt[1]"
                class="rounded-sm bg-amber-400/35 text-inherit"
                >{{ excerpt[1] }}</mark>{{ excerpt[2] }}</span
            >
          </Button>
          <div
            class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground [&_svg]:size-3.5"
          >
            <span
              v-for="item in media"
              :key="item.kind"
              class="flex items-center gap-1"
              ><component :is="MEDIA_ICONS[item.kind]" />{{ item.label }}</span
            >
            <span
              v-if="!media.length"
              class="flex items-center gap-1"
              ><TextAlignStart />{{ t('browsingHistory.text') }}</span
            >
            <Badge
              v-if="visit.opened"
              variant="secondary"
              class="flex items-center gap-1"
              ><ExternalLink />{{ t('browsingHistory.opened') }}</Badge
            >
            <Badge
              v-if="visit.played"
              variant="secondary"
              class="flex items-center gap-1"
              ><CirclePlay />{{ t('browsingHistory.played') }}</Badge
            >
            <CollapsibleTrigger
              v-if="summary.related.length"
              as-child
              ><Button
                variant="link"
                class="h-auto cursor-pointer flex-wrap gap-1 p-0 text-xs font-normal text-inherit"
              >
                <span
                  v-if="summary.completed.size && summary.reliable"
                  class="flex items-center gap-1 text-emerald-600"
                  ><CheckCircle2 v-if="summary.finished" /><template
                    v-else-if="visit.media.length <= 4"
                    ><span
                      v-for="n in visit.media.length"
                      :key="n"
                      :class="
                        summary.completed.has(n) ? 'bg-emerald-600' : 'bg-input'
                      "
                      class="h-1.5 w-2 rounded-xs" /></template
                  >{{ t('browsingHistory.downloaded') }}
                  {{ summary.completed.size }}/{{ visit.media.length }}</span
                >
                <span v-else-if="!status">{{ t('history.tab') }}</span>
                <Badge
                  v-if="status && !summary.finished"
                  :class="
                    status.state === DOWNLOAD_STATES.interrupted
                      ? 'text-destructive'
                      : 'text-sky-600'
                  "
                  variant="secondary"
                  >{{ t(DOWNLOAD_STATE_LABELS[status.state]) }}
                  {{
                    status.percent !== undefined
                    && status.state === DOWNLOAD_STATES.inProgress
                      ? `${status.percent}%`
                      : ''
                  }}</Badge
                >
              </Button></CollapsibleTrigger
            >
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-1">
          <Button
            :href="link"
            as="a"
            target="_blank"
            rel="noreferrer"
            variant="ghost"
            size="sm"
            class="text-xs text-muted-foreground"
            ><ArrowUpRight />{{ t('image.source') }}</Button
          >
          <Button
            @click="
              summary.finished
                ? (isDetailsOpen = !isDetailsOpen)
                : emit('select')
            "
            v-if="media.length"
            :variant="isDetailsOpen ? 'default' : 'outline'"
            size="sm"
            class="text-xs"
          >
            <ListChecks v-if="summary.finished" /><UiIcon
              v-else
              :name="
                status?.state === DOWNLOAD_STATES.interrupted
                  ? 'refresh'
                  : 'download'
              "
            />{{ actionLabel }}
          </Button>
          <DropdownMenu
            ><HintTooltip :text="t('common.more')"
              ><DropdownMenuTrigger as-child
                ><Button
                  :aria-label="t('common.more')"
                  variant="ghost"
                  size="icon-sm"
                  ><UiIcon name="more" /></Button></DropdownMenuTrigger
            ></HintTooltip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem @select="emit('copy', link)"
                ><Link />{{ t('browsingHistory.copy') }}</DropdownMenuItem
              >
              <DropdownMenuItem
                @select="
                  shareLinks = buildShareLinks(visit.postId, visit.author)
                "
                ><Share2 />{{ t('sharing.title') }}</DropdownMenuItem
              >
              <DropdownMenuItem @select="emit('remove', false)"
                ><CalendarMinus />{{
                  t('browsingHistory.remove')
                }}</DropdownMenuItem
              >
              <DropdownMenuItem
                @select="emit('remove', true)"
                class="text-destructive"
                ><UiIcon name="trash" />{{
                  t('browsingHistory.removeAll')
                }}</DropdownMenuItem
              >
            </DropdownMenuContent></DropdownMenu
          >
          <ShareDialog
            @close="shareLinks = undefined"
            v-if="shareLinks"
            :links="shareLinks"
          />
        </div>
      </div>
      <CollapsibleContent
        v-if="summary.related.length"
        class="mt-4 divide-y rounded-xl bg-secondary px-4 py-2 text-xs"
      >
        <div class="flex flex-wrap items-center justify-between py-1">
          <strong>{{ t('browsingHistory.details') }}</strong
          ><HintTooltip :text="t('browsingHistory.againHint')"
            ><Button
              @click="emit('select')"
              size="sm"
              variant="ghost"
              class="text-xs"
              ><UiIcon name="download" />{{
                t('browsingHistory.again')
              }}</Button
            ></HintTooltip
          >
        </div>
        <div
          v-for="task in summary.related"
          :key="task.queueId"
          class="flex flex-wrap items-center gap-3 py-3"
        >
          <span>{{ t(`archive.${task.kind}`) }} {{ task.index }}</span
          ><span class="mr-auto text-muted-foreground">{{ task.format }}</span>
          <Badge
            :class="
              task.state === DOWNLOAD_STATES.complete && 'text-emerald-600'
            "
            variant="secondary"
            >{{ t(DOWNLOAD_STATE_LABELS[task.state]) }}</Badge
          ><time class="text-muted-foreground"
            >{{ new Date(task.startedAt).toLocaleDateString() }}
            {{ clock.format(task.startedAt) }}</time
          >
        </div>
      </CollapsibleContent>
    </Collapsible>
  </article>
</template>
