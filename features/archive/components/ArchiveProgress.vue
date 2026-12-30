<script lang="ts" setup>
import {
  Archive,
  ArrowUpRight,
  Braces,
  CalendarDays,
  CircleAlert,
  CircleCheck,
  CircleX,
  Download,
  Ellipsis,
  ExternalLink,
  FileArchive,
  FileCheck2,
  FileJson,
  FileOutput,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  History,
  Info,
  PanelsTopLeft,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
} from '@lucide/vue'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Alert } from '~/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '~/components/ui/alert-dialog'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import { Progress } from '~/components/ui/progress'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '~/components/ui/tooltip'
import { ARCHIVE_MEDIA_STATES } from '~/schemas/archive/model'
import { ARCHIVE_TASK_ACTIONS } from '~/schemas/archive/taskActions'
import { formatBytes } from '~/utils/formatBytes'
import { getArchivePhase, getMediaCount } from '../utils/presentation'
import ArchiveIcon from './ArchiveIcon.vue'
import type { VNode } from 'vue'
import type { ArchiveProfile, ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveTaskAction } from '~/schemas/archive/taskActions'
import type { ArchiveExportFailure } from '../types'

/**
 * Task snapshot and source availability for progress and lifecycle controls.
 */
interface Props {
  /**
   * Current archive.
   */
  task: ArchiveTask
  /**
   * Records used to calculate the account deletion scope.
   */
  tasks: ArchiveTask[]
  /**
   * Operation in progress.
   */
  busy: boolean
  /**
   * Last interrupted export for this task revision.
   */
  exportFailure?: ArchiveExportFailure
  /**
   * Profile available for a new incremental task.
   */
  profile?: ArchiveProfile
  /**
   * The original package is available in this tab.
   */
  connected: boolean
}

/**
 * Selected task and account history used by the available actions.
 */
const props = defineProps<Props>()

/**
 * Delegates task updates, navigation and exports to the archive page.
 */
const emit = defineEmits<{
  action: [action: ArchiveTaskAction]
  export: []
  focus: []
  failed: []
  increment: []
}>()

defineSlots<{
  default: () => VNode[]
}>()

/**
 * Currently open settings or export dialog.
 */
const modal = shallowRef<'settings' | 'export'>()
/**
 * Destructive action awaiting confirmation.
 */
const danger = shallowRef<
  | typeof ARCHIVE_TASK_ACTIONS.cancel
  | typeof ARCHIVE_TASK_ACTIONS.delete
  | typeof ARCHIVE_TASK_ACTIONS.deleteAccount
>()

/**
 * Current scan coverage and source-specific continuation state.
 */
const cp = computed(() => props.task.checkpoint)
/**
 * Media totals grouped by their current archive status.
 */
const counts = computed(() => props.task.counts)
/**
 * Single display phase combining collection and transfer progress.
 */
const phase = computed(() => getArchivePhase(props.task))
/**
 * Whether collection is ongoing or paused.
 */
const isCollecting = computed(() =>
  ['scanning', 'paused'].includes(props.task.scan),
)
/**
 * Whether a download run is active or suspended.
 */
const isRunning = computed(() =>
  ['downloading', 'paused'].includes(props.task.download),
)
/**
 * Whether collection, downloads and outstanding queue submissions are idle.
 */
const isInactive = computed(() => idle(props.task))
/**
 * All tasks belonging to the current account, regardless of handle changes.
 */
const accountTasks = computed(() =>
  props.tasks.filter(t => t.profile.userId === props.task.profile.userId),
)
/**
 * Records within the scope of the pending confirmation.
 */
const affected = computed(() =>
  danger.value === ARCHIVE_TASK_ACTIONS.deleteAccount
    ? accountTasks.value
    : [props.task],
)
/**
 * Failed and unavailable items eligible for a bulk retry.
 */
const retryCount = computed(
  () => counts.value.failed + counts.value.unavailable,
)
/**
 * Progress denominator excluding skipped and deselected items.
 */
const total = computed(
  () =>
    getMediaCount(props.task) - counts.value.skipped - counts.value.excluded,
)
/**
 * Rounded percentage of selected outputs saved, zero for an empty selection.
 */
const percent = computed(() =>
  Math.round((counts.value.saved * 100) / (total.value || 1)),
)
/**
 * Offers follow-up actions after collection and downloads have stopped.
 */
const canCollectMore = computed(
  () =>
    props.task.scan !== 'cancelled' && !isCollecting.value && !isRunning.value,
)
/**
 * Indicates that the matching local package must be selected again.
 */
const needsLocal = computed(
  () => props.task.source === 'local' && !props.connected,
)
/**
 * Shows a compact export action alongside other available task controls.
 */
const shouldShowExportIcon = computed(
  () =>
    isInactive.value
    && (isCollecting.value
      || isRunning.value
      || (canCollectMore.value
        && (counts.value.waiting
          || phase.value === 'ready'
          || retryCount.value))),
)
/**
 * Distinguishes page, local package and API sources in the header.
 */
const sourceIcon = computed(
  () =>
    ({
      page: PanelsTopLeft,
      local: FileArchive,
      timeline: Braces,
      search: Braces,
    })[props.task.source],
)
/**
 * Explains the pause reason or the next step for the active source.
 */
const scanHint = computed(() => {
  const { scan, reason, source } = props.task

  if (scan === 'paused') {
    return i18n.t(`archive.${reason}`)
  }

  return i18n.t(
    source === 'page'
      ? 'archive.scroll'
      : source === 'local'
        ? 'archive.choose'
        : 'archive.scanning',
  )
})

/**
 * Boolean archive options shown in the task settings summary.
 */
const SETTING_KEYS = ['text', 'skip', 'stream'] as const
/**
 * Export filenames paired with their translation keys and icons.
 */
const OUTPUTS = [
  ['archive.json', 'manifest', FileJson],
  ['posts.jsonl', 'posts', FileText],
  ['media.csv', 'media', FileSpreadsheet],
  ['failed.csv', 'attention', CircleAlert],
  ['index.html', 'offline', Globe],
] as const

/**
 * Returns true when no scan, download or queued submission blocks removal.
 *
 * @param t - Archive task being considered for removal.
 */
function idle(t: ArchiveTask) {
  return (
    t.scan !== 'scanning' && t.download !== 'downloading' && !t.counts.queued
  )
}

function getOutputLabel(file: string, label: (typeof OUTPUTS)[number][1]) {
  const failure = props.exportFailure

  if (!failure) {
    return i18n.t(`archive.${label}`)
  }

  if (failure.saved[file]) {
    return i18n.t('archive.saved')
  }

  if (file === failure.failed) {
    return i18n.t(failure.cancelled ? 'archive.cancelled' : 'archive.failed')
  }

  return i18n.t('archive.exportNotStarted')
}

function exportFiles() {
  modal.value = undefined
  emit('export')
}

/**
 * Dispatches the pending destructive action and clears the confirmation.
 */
function confirmAction() {
  if (danger.value) {
    emit('action', danger.value)
  }

  danger.value = undefined
}

/**
 * Reopen the file list after a save fails or is cancelled.
 */
watch(
  () => props.exportFailure,
  failure => {
    if (failure) {
      modal.value = 'export'
    }
  },
)
</script>

<template>
  <div class="profile">
    <div class="summary">
      <div class="titleline">
        <h1>@{{ task.profile.author }}</h1>
        <ArchiveIcon
          @click="emit('focus')"
          v-if="task.source === 'page'"
          :icon="ArrowUpRight"
          :label="i18n.t('archive.focus')"
          :disabled="busy"
          size="icon-sm"
        />
        <ArchiveIcon
          v-else
          :icon="ArrowUpRight"
          :href="`https://x.com/${task.profile.author}`"
          :label="i18n.t('common.openX')"
          as="a"
          target="_blank"
          rel="noopener noreferrer"
          size="icon-sm"
        />
        <Badge
          :class="[phase]"
          class="phase"
          ><i
            :class="[phase]"
            class="dot"
          />{{ i18n.t(`archive.${phase}`) }}</Badge
        >
      </div>
      <div class="meta">
        <span
          ><component :is="sourceIcon" />{{
            i18n.t(`archive.${task.source}`)
          }}</span
        >
        <template v-if="cp.earliest"
          ><i /><span
            ><CalendarDays />{{ cp.earliest.slice(0, 10) }} –
            {{ cp.latest?.slice(0, 10) }}</span
          ></template
        >
      </div>
    </div>
    <div class="actions">
      <ArchiveIcon
        @click="emit('action', ARCHIVE_TASK_ACTIONS.pause)"
        v-if="task.scan === 'scanning'"
        :disabled="busy"
        :icon="Pause"
        :label="i18n.t('archive.pause')"
      />
      <ArchiveIcon
        @click="emit('action', ARCHIVE_TASK_ACTIONS.resume)"
        v-if="task.scan === 'paused'"
        :disabled="busy || needsLocal"
        :icon="Play"
        :label="i18n.t('archive.resume')"
      />
      <ArchiveIcon
        @click="emit('action', ARCHIVE_TASK_ACTIONS.refill)"
        v-if="canCollectMore && task.source !== 'local'"
        :disabled="busy"
        :icon="RefreshCw"
        :label="i18n.t('archive.refill')"
      />
      <ArchiveIcon
        @click="emit('action', ARCHIVE_TASK_ACTIONS.check)"
        v-if="canCollectMore && (counts.saved || counts.skipped)"
        :disabled="busy"
        :icon="FileCheck2"
        :label="i18n.t('archive.check')"
      />
      <ArchiveIcon
        @click="modal = 'export'"
        v-if="shouldShowExportIcon"
        :disabled="busy"
        :icon="FileOutput"
        :label="i18n.t('archive.export')"
      />
      <DropdownMenu
        ><Tooltip
          ><TooltipTrigger as-child
            ><DropdownMenuTrigger as-child
              ><Button
                :disabled="busy"
                :aria-label="i18n.t('common.more')"
                size="icon"
                variant="ghost"
                ><Ellipsis /></Button></DropdownMenuTrigger></TooltipTrigger
          ><TooltipContent>{{ i18n.t('common.more') }}</TooltipContent></Tooltip
        >
        <DropdownMenuContent
          align="end"
          class="min-w-52"
        >
          <DropdownMenuItem @select="modal = 'settings'"
            ><SlidersHorizontal />{{
              i18n.t('archive.settings')
            }}</DropdownMenuItem
          >
          <DropdownMenuItem
            @select="emit('increment')"
            v-if="
              canCollectMore
              && profile?.userId === task.profile.userId
              && task.source !== 'local'
            "
            ><History />{{ i18n.t('archive.increment') }}</DropdownMenuItem
          >
          <DropdownMenuItem
            @select="emit('action', ARCHIVE_TASK_ACTIONS.retry)"
            v-if="canCollectMore && retryCount && counts.waiting"
            :disabled="needsLocal"
            ><RotateCcw />{{ i18n.t('archive.retry') }} ({{
              retryCount
            }})</DropdownMenuItem
          >
          <DropdownMenuSeparator />
          <DropdownMenuItem
            @select="danger = ARCHIVE_TASK_ACTIONS.cancel"
            v-if="isCollecting || isRunning || phase === 'ready'"
            ><CircleX />{{ i18n.t('archive.cancel') }}</DropdownMenuItem
          >
          <template v-if="isInactive"
            ><DropdownMenuItem
              @select="danger = ARCHIVE_TASK_ACTIONS.delete"
              variant="destructive"
              ><Trash2 />{{ i18n.t('archive.delete') }}</DropdownMenuItem
            ><DropdownMenuItem
              @select="danger = ARCHIVE_TASK_ACTIONS.deleteAccount"
              :disabled="!accountTasks.every(idle)"
              variant="destructive"
              ><Archive />{{
                i18n.t('archive.deleteAccount')
              }}</DropdownMenuItem
            ></template
          >
        </DropdownMenuContent></DropdownMenu
      >
      <ArchiveIcon
        @click="
          emit(
            'action',
            task.download === 'paused'
              ? ARCHIVE_TASK_ACTIONS.start
              : ARCHIVE_TASK_ACTIONS.suspend,
          )
        "
        v-if="isRunning"
        :disabled="busy || (task.download === 'paused' && needsLocal)"
        :class="{ primary: !isCollecting }"
        :variant="isCollecting ? 'outline' : 'default'"
        :icon="task.download === 'paused' ? Play : Pause"
        :label="
          i18n.t(
            task.download === 'paused'
              ? 'archive.resumeDownload'
              : 'archive.suspend',
          )
        "
      />
      <ArchiveIcon
        @click="emit('action', ARCHIVE_TASK_ACTIONS.finish)"
        v-if="isCollecting"
        :disabled="busy"
        :icon="Square"
        :label="i18n.t('archive.finish')"
        variant="default"
        class="primary"
      />
      <ArchiveIcon
        @click="emit('action', ARCHIVE_TASK_ACTIONS.start)"
        v-else-if="canCollectMore && (counts.waiting || phase === 'ready')"
        :disabled="busy || needsLocal || !counts.waiting"
        :icon="Download"
        :label="i18n.t('download.selected', [counts.waiting])"
        :caption="counts.waiting"
        variant="default"
        class="primary"
      />
      <ArchiveIcon
        @click="emit('action', ARCHIVE_TASK_ACTIONS.retry)"
        v-else-if="canCollectMore && retryCount"
        :disabled="busy || needsLocal"
        :icon="RotateCcw"
        :label="`${i18n.t('archive.retry')} (${retryCount})`"
        :caption="retryCount"
        variant="default"
        class="primary"
      />
      <ArchiveIcon
        @click="modal = 'export'"
        v-else-if="isInactive && !isRunning"
        :disabled="busy"
        :icon="FileOutput"
        :label="i18n.t('archive.export')"
        variant="default"
        class="primary"
      />
    </div>
  </div>
  <div
    v-if="isCollecting"
    class="hint"
    role="status"
  >
    <Info /><span
      >{{ scanHint }}
      {{ cp.retryAt ? new Date(cp.retryAt).toLocaleString() : '' }}
      {{ i18n.t('archive.posts') }} {{ cp.position }}</span
    >
    <ArchiveIcon
      @click="emit('focus')"
      v-if="task.source === 'page'"
      :icon="ExternalLink"
      :label="i18n.t('archive.focus')"
      :disabled="busy"
      variant="outline"
    />
  </div>
  <template v-if="task.source === 'timeline' || task.source === 'search'">
    <p class="muted mt-4">
      {{ i18n.t('archive.requests') }} {{ cp.used }} / {{ cp.budget }} ·
      {{ i18n.t('archive.windows') }} {{ cp.windows }}
    </p>
    <slot v-if="task.scan === 'paused' || canCollectMore" />
  </template>
  <slot v-if="needsLocal && isInactive && phase !== 'cancelled'" />
  <div
    v-if="isRunning"
    class="meter"
  >
    <div>
      <b>{{ i18n.t('archive.saved') }} {{ counts.saved }} / {{ total }}</b
      ><span>{{ formatBytes(task.bytes) }}</span><strong>{{ percent }}%</strong>
    </div>
    <Progress
      :model-value="percent"
      :aria-label="i18n.t('download.progress')"
    />
  </div>
  <div
    v-if="phase === 'done' || phase === 'attention'"
    :class="[phase === 'done' ? 'success' : 'warn']"
    class="hint"
    role="status"
  >
    <component :is="phase === 'done' ? CircleCheck : CircleAlert" />
    <span
      >{{
        ARCHIVE_MEDIA_STATES.filter(s => s === 'saved' || counts[s])
          .map(s => `${i18n.t(`archive.${s}`)} ${counts[s]}`)
          .join(' · ')
      }}
      · {{ formatBytes(task.bytes) }}</span
    >
    <Button
      @click="emit('failed')"
      v-if="counts.failed"
      size="sm"
      variant="outline"
      >{{ i18n.t('archive.onlyFailed') }}</Button
    >
    <span
      v-else
      class="folder"
      ><FolderOpen />X-Toolkit/{{ task.profile.author }}/</span
    >
  </div>
  <Dialog
    @update:open="modal = undefined"
    :open="!!modal"
    ><DialogContent>
      <DialogTitle>{{
        i18n.t(modal === 'export' ? 'archive.export' : 'archive.settings')
      }}</DialogTitle>
      <DialogDescription
        >@{{ task.profile.author }} · {{ i18n.t(`archive.${task.source}`) }} ·
        {{ i18n.t('archive.posts') }} {{ cp.selected }} ·
        {{ i18n.t('archive.media') }}
        {{ getMediaCount(task) }}</DialogDescription
      >
      <template v-if="modal === 'export'">
        <div
          v-for="[file, key, icon] in OUTPUTS"
          :key="file"
          class="output"
        >
          <CircleCheck v-if="exportFailure?.saved[file]" />
          <CircleAlert v-else-if="file === exportFailure?.failed" />
          <component
            v-else
            :is="icon"
          />
          <b>{{ exportFailure?.saved[file] ?? file }}</b>
          <span>{{ getOutputLabel(file, key) }}</span>
        </div>
        <Alert
          v-if="exportFailure"
          class="flex hint warn"
          role="alert"
        >
          <CircleAlert /><span>{{ i18n.t('archive.exportInterrupted') }}</span>
        </Alert>
        <div
          v-else
          class="hint"
        >
          <Info />{{ i18n.t('archive.offlineHint') }}
        </div>
        <div class="buttons">
          <Button
            @click="modal = undefined"
            variant="outline"
            >{{
              i18n.t(exportFailure ? 'archive.close' : 'common.cancel')
            }}</Button
          ><HintTooltip
            :text="
              i18n.t(
                exportFailure
                  ? 'archive.retryExportHint'
                  : 'archive.exportFilesHint',
              )
            "
            ><Button
              @click="exportFiles"
              :disabled="busy || !isInactive"
              ><RotateCcw v-if="exportFailure" /><Download v-else />
              {{
                exportFailure
                  ? i18n.t('archive.retryExport', [exportFailure.remaining])
                  : i18n.t('archive.exportFiles', [OUTPUTS.length])
              }}</Button
            ></HintTooltip
          >
        </div>
      </template>
      <template v-else>
        <p>
          {{ i18n.t('archive.matched', [cp.selected, cp.position]) }} ·
          {{ i18n.t('archive.undated') }} {{ cp.undated }}
        </p>
        <p>
          {{ i18n.t(`archive.${task.scan}`) }} /
          {{ i18n.t(`archive.${task.download}`) }} ·
          {{ i18n.t(`archive.${task.reason}`) }}
        </p>
        <p>
          {{ i18n.t(`archive.${task.options.scope.mode}`) }}
          <template v-if="task.options.scope.mode === 'latest'">{{
            task.options.scope.limit
          }}</template
          ><template v-if="task.options.scope.mode === 'dateRange'"
            >{{ task.options.scope.start }} – {{ task.options.scope.end }} ·
            {{ task.options.scope.zone }}</template
          >
        </p>
        <p>
          {{
            [...task.options.kinds, ...task.options.formats]
              .map(key => i18n.t(`archive.${key}`))
              .join(' · ')
          }}
        </p>
        <p>{{ i18n.t(`archive.${task.options.layout}`) }}</p>
        <p
          v-for="key in SETTING_KEYS"
          :key
        >
          {{ task.options[key] ? '✓' : '–' }} {{ i18n.t(`archive.${key}`) }}
        </p>
      </template>
    </DialogContent></Dialog
  >
  <AlertDialog
    @update:open="danger = undefined"
    :open="!!danger"
    ><AlertDialogContent>
      <AlertDialogTitle
        >{{ danger && i18n.t(`archive.${danger}`) }} · @{{
          task.profile.author
        }}</AlertDialogTitle
      >
      <AlertDialogDescription>{{
        danger === ARCHIVE_TASK_ACTIONS.cancel
          ? i18n.t('archive.cancelHint')
          : i18n.t('archive.remove', [
              affected.length,
              affected.reduce((sum, t) => sum + t.checkpoint.position, 0),
            ])
      }}</AlertDialogDescription>
      <AlertDialogFooter
        ><AlertDialogCancel>{{ i18n.t('common.cancel') }}</AlertDialogCancel
        ><AlertDialogAction
          @click="confirmAction"
          class="bg-destructive text-white hover:bg-destructive/90"
          >{{ danger && i18n.t(`archive.${danger}`) }}</AlertDialogAction
        ></AlertDialogFooter
      >
    </AlertDialogContent></AlertDialog
  >
</template>
