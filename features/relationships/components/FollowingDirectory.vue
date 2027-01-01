<script lang="ts" setup>
import {
  ArrowDown,
  ArrowUp,
  BadgeCheck,
  ChevronDown,
  Download,
  Info,
  ShieldCheck,
  ShieldPlus,
} from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import IconButton from '~/components/shared/IconButton.vue'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { ScrollArea } from '~/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '~/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { NoteEditor } from '~/features/notes'
import { BlobSaveCancelledError } from '~/utils/download/blobSaveErrors'
import { saveBlob } from '~/utils/download/saveBlob'
import { activeLocale } from '~/utils/language'
import {
  DIRECTORY_FORMATS,
  DIRECTORY_SORTS,
  DIRECTORY_VIEWS,
  HISTORY_FILTERS,
  RELATIONSHIP_DIRECTIONS,
} from '../constants/directory'
import { FOLLOW_BACK_HISTORY } from '../constants/following'
import {
  buildDirectoryExport,
  filterDirectory,
  getDirectoryRows,
} from '../utils/directory'
import type { NoteTarget } from '~/features/notes'
import type { DirectoryFormat } from '../constants/directory'
import type { getFollowingSummary } from '../services/followingStore'
import type { DirectorySort, DirectoryView } from '../types/directory'
import type { FollowingSnapshot } from '../types/following'

/**
 * Current viewer data and write lock from the sync manager.
 */
interface Props {
  /**
   * Maximum number of reviewed accounts per batch.
   */
  unfollowLimit: number
  /**
   * One committed list, including retained exceptions and earlier detections.
   */
  account: FollowingSnapshot
  /**
   * Counts shared with the parent summary.
   */
  summary: ReturnType<typeof getFollowingSummary>
  /**
   * Prevent writes during sync and database updates.
   */
  disabled: boolean
  /**
   * Show the read-only change log in the activity tab.
   * @default false
   */
  history?: boolean
}

/**
 * Committed account data and controls supplied by the following manager.
 */
const props = defineProps<Props>()

/**
 * Send explicit account selections to the manager for review or persistence.
 */
const emit = defineEmits<{
  /**
   * Apply an explicit membership state to all selected IDs.
   */
  updateAllowed: [ids: string[], allow: boolean]
  /**
   * Request review of the current outgoing selection.
   */
  review: [ids: string[]]
}>()

/**
 * Capture the viewer and member separately from exported and selectable rows.
 */
const noteTarget = shallowRef<NoteTarget>()

/**
 * Preserve the original landing view for existing users.
 */
const view = ref<DirectoryView>(
  props.history ? 'changes' : RELATIONSHIP_DIRECTIONS.outgoing,
)
/**
 * Restrict selection and exports to the displayed follow-back category.
 */
const historyFilter = ref<(typeof HISTORY_FILTERS)[number]>('all')
/**
 * Search text belongs to the current view.
 */
const query = ref('')
/**
 * Sort independently of membership and stored order.
 */
const sort = ref<DirectorySort>('order')
/**
 * Invert the selected sort's default direction.
 */
const isReversed = ref(false)
/**
 * Render large results in groups of fifty.
 */
const limit = ref(50)
/**
 * Selections may include matching accounts beyond the visible page.
 */
const selected = shallowRef(new Set<string>())
/**
 * Guard against duplicate save dialogs.
 */
const isSaving = ref(false)
/**
 * Surface native save errors without treating cancellation as a failure.
 */
const hasExportFailed = ref(false)

/**
 * Show unsearched totals for each view.
 */
const totals = computed(() => ({
  following: props.account.members.length,
  mutual: props.summary.counts.mutual,
  outgoing: props.summary.visible.length,
  unknown: props.summary.counts.unknown,
  allowed: props.account.allowed.length,
  changes: props.account.changes?.length ?? 0,
}))
/**
 * Preserve the newest-first order of history regardless of the member sort.
 */
const isHistoryView = computed(() => view.value === 'changes')
/**
 * Build the active list only when the snapshot or view changes.
 */
const rows = computed(() => getDirectoryRows(props.account, view.value))
/**
 * Export, selection and display share the same filter.
 */
const matches = computed(() =>
  filterDirectory(
    view.value === RELATIONSHIP_DIRECTIONS.outgoing
      && historyFilter.value !== 'all'
      ? rows.value.filter(
          item => item.followBackHistory === historyFilter.value,
        )
      : rows.value,
    query.value,
    isHistoryView.value ? 'order' : sort.value,
    !isHistoryView.value && isReversed.value,
  ),
)
/**
 * Resolve mixed selections without changing existing exceptions unnecessarily.
 */
const selection = computed(() =>
  matches.value.filter(item => selected.value.has(item.id)),
)
/**
 * Allow adding or removing only eligible members in a mixed selection.
 */
const addIds = computed(() =>
  selection.value.filter(item => !item.allowed).map(item => item.id),
)
/**
 * Include former members when removing exceptions.
 */
const removeIds = computed(() =>
  selection.value.filter(item => item.allowed).map(item => item.id),
)
/**
 * Reflect the actual direction, including the descending default for followers.
 */
const isDescending = computed(() =>
  sort.value === 'followers' ? !isReversed.value : isReversed.value,
)

/**
 * Report a partial selection when only some matches are checked.
 */
const selectionState = computed(() => {
  if (!selected.value.size) {
    return false
  }

  return selected.value.size === matches.value.length ? true : 'indeterminate'
})

/**
 * Changes have their own search and export in the activity tab.
 */
const MEMBER_VIEWS = DIRECTORY_VIEWS.filter(key => key !== 'changes')
/**
 * Local file types supported by both lists and history.
 */
const EXPORT_FORMATS = [DIRECTORY_FORMATS.csv, DIRECTORY_FORMATS.json] as const

/**
 * Replace the set atomically so a bulk selection causes a single render.
 * @param checked - Select every filtered account when true.
 */
function selectMatches(checked: boolean) {
  selected.value = new Set(checked ? matches.value.map(item => item.id) : [])
}

/**
 * Keep only the first selected accounts in the current sort order.
 */
function selectBatch() {
  selected.value = new Set(addIds.value.slice(0, props.unfollowLimit))
}

/**
 * Toggle a single stable user ID.
 * @param id - Visible member or retained exception.
 */
function toggleSelected(id: string) {
  const next = new Set(selected.value)

  if (!next.delete(id)) {
    next.add(id)
  }

  selected.value = next
}

/**
 * Save all filtered rows, even if only the first page is mounted.
 * @param format - CSV for spreadsheets or JSON for lossless IDs.
 */
async function exportMatches(format: DirectoryFormat) {
  isSaving.value = true
  hasExportFailed.value = false

  try {
    await saveBlob(buildDirectoryExport(matches.value, format), {
      filename: `x-toolkit-${props.account.handle}-${view.value}-${props.account.at}.${format}`,
      saveAs: true,
      signal: new AbortController().signal,
    })
  } catch (error) {
    hasExportFailed.value = !(error instanceof BlobSaveCancelledError)
  } finally {
    isSaving.value = false
  }
}

watch(view, () => {
  query.value = ''
  historyFilter.value = 'all'
  hasExportFailed.value = false
})
watch(sort, () => {
  isReversed.value = false
})
watch([view, query, historyFilter, () => props.account], () => {
  selected.value = new Set()
})
// Keep loaded rows visible when only allowlist membership changes.
watch([view, query, historyFilter, () => props.account.at], () => {
  limit.value = 50
})
</script>

<template>
  <div class="@container grid min-w-0 gap-3">
    <template v-if="!isHistoryView">
      <ToggleGroup
        v-model="view"
        :aria-label="i18n.t('relationships.filter')"
        class="hidden @2xl:grid grid-cols-5 items-stretch"
        ><ToggleGroupItem
          v-for="key in MEMBER_VIEWS"
          :key
          :value="key"
          class="px-1.5 gap-1 shrink min-w-0 h-auto py-2 whitespace-normal"
        >
          {{ i18n.t(`relationships.${key}`) }}
          <span class="tabular-nums opacity-80">{{ totals[key] }}</span>
        </ToggleGroupItem>
      </ToggleGroup>

      <Select v-model="view">
        <SelectTrigger
          :aria-label="i18n.t('relationships.filter')"
          class="@2xl:hidden"
          ><SelectValue
            >{{ i18n.t(`relationships.${view}`) }} ·
            {{ totals[view] }}</SelectValue
          ></SelectTrigger
        >
        <SelectContent
          ><SelectItem
            v-for="key in MEMBER_VIEWS"
            :key
            :value="key"
            >{{ i18n.t(`relationships.${key}`) }} ·
            {{ totals[key] }}</SelectItem
          ></SelectContent
        >
      </Select>
    </template>
    <p
      v-if="isHistoryView"
      class="text-muted-foreground"
    >
      {{ i18n.t('relationships.historyHint') }}
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <Button
        v-if="view === 'allowed'"
        variant="outline"
        as-child
      >
        <a href="#backup">{{ i18n.t('backup.title') }}</a>
      </Button>
      <Input
        v-model="query"
        :aria-label="i18n.t('relationships.search')"
        :placeholder="i18n.t('relationships.search')"
        class="min-w-0 flex-1 basis-44 @max-sm:basis-full"
        type="search"
      />
      <div
        v-if="view === RELATIONSHIP_DIRECTIONS.outgoing"
        class="grid min-w-0 gap-2 @max-sm:w-full"
      >
        <div class="flex items-center gap-2">
          <Select v-model="historyFilter">
            <SelectTrigger
              :aria-label="i18n.t('followBack.title')"
              class="h-auto min-h-9 py-1 text-xs w-full max-w-full [&>span]:whitespace-normal"
              ><SelectValue
                >{{ i18n.t('followBack.title') }} ·
                {{
                  historyFilter === 'all'
                    ? i18n.t('relationships.all')
                    : i18n.t(`followBack.${historyFilter}`)
                }}</SelectValue
              ></SelectTrigger
            >
            <SelectContent
              ><SelectItem
                v-for="key in HISTORY_FILTERS"
                :key
                :value="key"
                >{{
                  key === 'all'
                    ? i18n.t('relationships.all')
                    : i18n.t(`followBack.${key}`)
                }}</SelectItem
              ></SelectContent
            >
          </Select>
          <HintTooltip :text="i18n.t('followBack.hint')"
            ><Button
              :aria-label="i18n.t('followBack.hint')"
              variant="ghost"
              size="icon-xs"
              ><Info /></Button
          ></HintTooltip>
        </div>
      </div>
    </div>
    <p
      v-if="hasExportFailed"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('relationships.exportFailed') }}
    </p>
    <div
      v-if="selected.size"
      class="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2"
    >
      <span role="status">{{
        i18n.t('relationships.selected', [String(selected.size)])
      }}</span>
      <Button
        @click="emit('updateAllowed', addIds, true)"
        v-if="addIds.length"
        :disabled
        size="sm"
        >{{ i18n.t('relationships.add') }} · {{ addIds.length }}</Button
      >
      <Button
        @click="emit('updateAllowed', removeIds, false)"
        v-if="removeIds.length"
        :disabled
        variant="outline"
        size="sm"
        >{{ i18n.t('relationships.remove') }} · {{ removeIds.length }}</Button
      >
      <template v-if="view === RELATIONSHIP_DIRECTIONS.outgoing">
        <Button
          @click="selectBatch"
          v-if="addIds.length > unfollowLimit"
          :disabled
          size="sm"
          variant="outline"
          >{{ i18n.t('unfollow.first', [String(unfollowLimit)]) }}</Button
        >
        <Button
          @click="emit('review', addIds)"
          v-else
          :disabled="disabled || !addIds.length"
          variant="destructive"
          size="sm"
          >{{ i18n.t('unfollow.action') }}</Button
        >
      </template>
      <Button
        @click="selectMatches(false)"
        size="sm"
        variant="ghost"
        >{{ i18n.t('common.cancel') }}</Button
      >
    </div>
    <ScrollArea
      :key="
        [view, query, historyFilter, sort, isReversed, account.at].join(':')
      "
      class="min-w-0 max-h-[clamp(15rem,48dvh,36rem)] rounded-lg border [&_[data-slot=scroll-area-viewport]>div]:block!"
    >
      <Table class="table-fixed">
        <TableHeader class="sticky top-0 z-10 bg-muted text-xs">
          <TableRow>
            <TableHead
              v-if="!isHistoryView"
              class="w-9 pl-3"
            >
              <Label class="flex items-center gap-2 text-xs">
                <Checkbox
                  @update:model-value="selectMatches($event === true)"
                  :disabled="disabled || !matches.length"
                  :model-value="selectionState"
                />
                <span class="sr-only">{{
                  i18n.t('relationships.selectMatches', [
                    String(matches.length),
                  ])
                }}</span>
              </Label>
            </TableHead>
            <TableHead class="whitespace-normal">
              <span v-if="isHistoryView">{{
                i18n.t('relationships.changes')
              }}</span>
              <div
                v-else
                class="flex min-w-0 items-center gap-1 @max-sm:flex-1"
              >
                <Select v-model="sort">
                  <SelectTrigger
                    :aria-label="i18n.t('relationships.sort')"
                    class="w-fit max-w-full h-8 px-1 border-transparent bg-transparent shadow-none text-xs"
                    ><SelectValue>{{
                      i18n.t(`relationships.${sort}`)
                    }}</SelectValue></SelectTrigger
                  >
                  <SelectContent
                    ><SelectItem
                      v-for="key in DIRECTORY_SORTS"
                      :key
                      :value="key"
                      >{{ i18n.t(`relationships.${key}`) }}</SelectItem
                    ></SelectContent
                  >
                </Select>
                <Button
                  @click="isReversed = !isReversed"
                  :aria-label="i18n.t('relationships.reverse')"
                  :title="i18n.t('relationships.reverse')"
                  size="icon-xs"
                  variant="ghost"
                  ><ArrowDown v-if="isDescending" /><ArrowUp v-else
                /></Button>
              </div>
            </TableHead>
            <TableHead
              v-if="!isHistoryView"
              class="w-28 text-right hidden @sm:table-cell"
              >{{ i18n.t('relationships.followers') }}</TableHead
            >
            <TableHead
              :class="{ '@sm:w-48': isHistoryView }"
              class="w-24 pr-4 text-right whitespace-normal"
              >{{
                i18n.t(
                  isHistoryView
                    ? 'relationships.detectedAt'
                    : 'relationships.actions',
                )
              }}</TableHead
            >
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="(item, index) in matches.slice(0, limit)"
            :key="item.event ? `${index}:${item.id}` : item.id"
            :data-state="selected.has(item.id) ? 'selected' : undefined"
          >
            <TableCell
              v-if="!isHistoryView"
              class="pl-3"
              ><Checkbox
                @update:model-value="toggleSelected(item.id)"
                v-if="!isHistoryView"
                :disabled
                :aria-label="item.handle ? `@${item.handle}` : item.id"
                :model-value="selected.has(item.id)" /></TableCell
            ><TableCell class="whitespace-normal"
              ><div class="flex min-w-0 items-center gap-2">
                <span
                  v-if="!isHistoryView"
                  class="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-muted font-semibold text-muted-foreground"
                  aria-hidden="true"
                >
                  {{ item.handle[0]?.toUpperCase() }}
                  <img
                    @error="($event.target as HTMLImageElement).hidden = true"
                    v-if="item.avatar"
                    :key="item.avatar"
                    :src="item.avatar"
                    alt=""
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    class="absolute inset-0 size-full object-cover"
                  />
                </span>
                <div class="min-w-0 flex-1">
                  <a
                    v-if="item.handle"
                    :href="`https://x.com/${item.handle}`"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="flex min-w-0 items-center gap-1 font-medium hover:underline"
                  >
                    <span :class="item.name ? 'truncate' : 'wrap-anywhere'">{{
                      item.name || `@${item.handle}`
                    }}</span>
                    <BadgeCheck
                      v-if="item.verified"
                      :aria-label="i18n.t('relationships.verified')"
                      class="size-4 shrink-0 text-sky-500"
                      role="img"
                    />
                  </a>
                  <span v-else>{{ item.id }}</span>
                  <div
                    class="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
                  >
                    <span
                      v-if="item.name"
                      class="break-all"
                      >@{{ item.handle }}</span
                    >
                    <Badge
                      v-if="item.followBackHistory && historyFilter === 'all'"
                      :variant="
                        item.followBackHistory
                        === FOLLOW_BACK_HISTORY.formerlyMutual
                          ? 'secondary'
                          : 'outline'
                      "
                      class="max-w-full whitespace-normal"
                      >{{
                        i18n.t(`followBack.${item.followBackHistory}`)
                      }}</Badge
                    >
                    <span v-else-if="item.event">{{
                      i18n.t(`relationships.${item.event}`)
                    }}</span>
                    <span v-else-if="item.status && item.status !== view">{{
                      i18n.t(`relationships.${item.status}`)
                    }}</span>
                    <span v-else-if="!item.status">{{
                      i18n.t('relationships.removed')
                    }}</span>
                  </div>
                  <span
                    v-if="item.followers !== undefined"
                    class="block text-xs text-muted-foreground @sm:hidden"
                    >{{
                      i18n.t('relationships.total', [
                        item.followers.toLocaleString(activeLocale),
                      ])
                    }}</span
                  >
                </div>
              </div></TableCell
            >
            <TableCell
              v-if="!isHistoryView"
              class="hidden text-right @sm:table-cell"
              ><span
                v-if="item.followers === undefined"
                class="text-muted-foreground"
                >—</span
              >
              <span
                v-else
                :title="
                  i18n.t('relationships.total', [
                    item.followers.toLocaleString(activeLocale),
                  ])
                "
                class="text-right text-xs tabular-nums text-muted-foreground"
                >{{ item.followers.toLocaleString(activeLocale)
                }}<span class="sr-only">
                  {{ i18n.t('relationships.followers') }}</span
                ></span
              ></TableCell
            >
            <TableCell class="pr-3 whitespace-normal"
              ><div class="flex justify-end items-center gap-1">
                <IconButton
                  @click="
                    noteTarget = {
                      viewerId: account.viewerId,
                      handle: account.handle,
                      userId: item.id,
                      author: item.handle,
                    }
                  "
                  v-if="!isHistoryView && item.handle"
                  :label="i18n.t('notes.open', [item.handle])"
                  icon="note"
                />
                <time
                  v-if="isHistoryView"
                  :datetime="item.date"
                  class="max-sm:basis-full text-xs text-muted-foreground"
                  >{{ new Date(item.date).toLocaleString(activeLocale) }}</time
                >
                <HintTooltip
                  v-else
                  :text="
                    i18n.t(
                      item.allowed
                        ? 'relationships.remove'
                        : 'relationships.add',
                    )
                  "
                >
                  <Button
                    @click="emit('updateAllowed', [item.id], !item.allowed)"
                    :aria-label="
                      i18n.t(
                        item.allowed
                          ? 'relationships.remove'
                          : 'relationships.add',
                      )
                    "
                    :disabled
                    size="icon-sm"
                    variant="ghost"
                    ><ShieldCheck v-if="item.allowed" /><ShieldPlus
                      v-else /></Button
                ></HintTooltip></div></TableCell
          ></TableRow> </TableBody
      ></Table>
      <p
        v-if="!matches.length"
        class="py-5 text-center text-muted-foreground"
      >
        {{
          i18n.t(
            isHistoryView && !query
              ? 'relationships.noChanges'
              : 'relationships.noMatches',
          )
        }}
      </p>
      <Button
        @click="limit += 50"
        v-if="matches.length > limit"
        class="w-full"
        variant="ghost"
        >{{ i18n.t('relationships.more') }}</Button
      >
    </ScrollArea>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="grid text-xs text-muted-foreground">
        <span>{{
          i18n.t('relationships.matchCount', [
            String(Math.min(limit, matches.length)),
            String(matches.length),
          ])
        }}</span>
        <span
          v-if="view === RELATIONSHIP_DIRECTIONS.outgoing"
          :class="
            addIds.length > unfollowLimit
              ? 'text-destructive'
              : 'text-muted-foreground'
          "
          class="text-xs"
          >{{ i18n.t('unfollow.limit', [String(unfollowLimit)]) }}</span
        >
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger as-child
          ><Button
            :disabled="isSaving || !matches.length"
            :aria-label="i18n.t('relationships.export')"
            variant="outline"
            class="@max-sm:size-9 @max-sm:p-0"
            ><Download /><span class="hidden @sm:inline">{{
              i18n.t('relationships.export')
            }}</span><ChevronDown class="hidden @sm:block" /></Button
        ></DropdownMenuTrigger>
        <DropdownMenuContent align="end"
          ><DropdownMenuItem
            @select="exportMatches(format)"
            v-for="format in EXPORT_FORMATS"
            :key="format"
            >{{
              i18n.t('relationships.exportMatches', [format.toUpperCase()])
            }}</DropdownMenuItem
          ></DropdownMenuContent
        >
      </DropdownMenu>
    </div>
    <NoteEditor
      @close="noteTarget = undefined"
      v-if="noteTarget"
      :target="noteTarget"
    />
  </div>
</template>
