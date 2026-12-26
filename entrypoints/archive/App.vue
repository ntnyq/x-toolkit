<script lang="ts" setup>
import {
  ArrowLeft,
  ChevronRight,
  FileJson,
  Info,
  Moon,
  PanelLeft,
  Plus,
  Sun,
} from '@lucide/vue'
import { useMediaQuery, useStorage } from '@vueuse/core'
import { i18n } from '#i18n'
import { Alert } from '~/components/ui/alert'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Input } from '~/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '~/components/ui/sheet'
import { TooltipProvider } from '~/components/ui/tooltip'
import { useTheme } from '~/composables/useTheme'
import {
  ArchiveHistory,
  ArchiveIcon,
  ArchiveMediaList,
  ArchiveProgress,
  ArchiveSettings,
  ArchiveSource,
} from '~/features/archive/components'
import { useArchiveTask } from '~/features/archive/composables'
import type { ArchiveTask } from '~/schemas/archive/model'

const { themeStyle } = useTheme()
const {
  source,
  selectedTask,
  tasks,
  target,
  localArchive,
  importedManifest,
  selectedTaskId,
  budget,
  access,
  error: archiveError,
  isBusy,
  handleArchiveFileChange,
  createArchiveTask,
  performMediaAction,
  setPageMediaSelection,
  focusSourceTab,
  profile,
  performTaskAction,
  revokeArchiveApiAccess,
  exportArchiveFiles,
  exportFailure,
  setArchiveError,
} = useArchiveTask()
const narrow = useMediaQuery('(max-width: 900px)')
const dark = useStorage(
  'archive-dark',
  window.matchMedia('(prefers-color-scheme: dark)').matches,
)

/**
 * File picker shared by the sidebar and compact archive drawer.
 */
const inputRef = useTemplateRef('inputRef')

const listRef = useTemplateRef('listRef')

/**
 * Whether the desktop task sidebar is collapsed.
 */
const isSidebarCollapsed = shallowRef(false)
/**
 * Whether the compact task list is open.
 */
const isDrawerOpen = shallowRef(false)
/**
 * Visibility of the archive instructions.
 */
const isHelpDialogOpen = shallowRef(false)
const account = shallowRef('all')
/**
 * Last viewed task ID, initially empty.
 */
const previousTaskId = shallowRef('')
/**
 * Original task for an incremental archive.
 */
const base = shallowRef<ArchiveTask>()
const revision = shallowRef(0)

const heading = computed(() =>
  importedManifest.value
    ? 'manifest'
    : selectedTask.value
      ? 'details'
      : 'newTask',
)
const historyProps = computed(() => ({
  tasks: tasks.value,
  selected: importedManifest.value ? '' : selectedTaskId.value,
}))
const connected = computed(() =>
  localArchive.value?.fingerprint === selectedTask.value?.checkpoint.fingerprint
    ? localArchive.value
    : undefined,
)

/**
 * Opens a saved task or the JSON manifest picker from either history view.
 */
const historyEvents = {
  choose: selectArchiveTask,
  manifest: () => inputRef.value?.inputElement?.click(),
}

/**
 * Switch to a saved task or reset the creation form.
 * @param id - Task ID, or an empty string for a new task.
 * @param increment - Optional base for an incremental archive.
 */
function selectArchiveTask(id: string, increment?: ArchiveTask) {
  if (isBusy.value) {
    return
  }

  if (selectedTask.value) {
    previousTaskId.value = selectedTask.value.id
  }

  base.value = increment
  selectedTaskId.value = id
  importedManifest.value = undefined
  source.value = increment?.source ?? 'page'
  access.value = ''
  archiveError.value = ''
  isDrawerOpen.value = false
  revision.value++
  window.scrollTo(0, 0)
}

function back() {
  selectArchiveTask(
    tasks.value.find(
      t =>
        t.id
        === (importedManifest.value
          ? selectedTaskId.value
          : previousTaskId.value),
    )?.id
      ?? tasks.value[0]?.id
      ?? '',
  )
}

watch(importedManifest, value => {
  if (value) {
    isDrawerOpen.value = false
    window.scrollTo(0, 0)
  }
})
watch(narrow, () => {
  isDrawerOpen.value = false
})
watch(source, () => {
  access.value = ''
})
watchEffect(() => {
  Object.assign(document.documentElement.dataset, {
    xtkTheme: dark.value ? 'dim' : 'light',
  })
  const style = document.documentElement.style

  for (const name of ['--xtk-theme-accent', '--xtk-theme-on-accent']) {
    style.setProperty(name, themeStyle.value[name] ?? null)
  }
})
</script>

<template>
  <TooltipProvider :delay-duration="230">
    <div
      :class="{ collapsed: isSidebarCollapsed }"
      class="shell"
    >
      <aside v-if="!narrow && !isSidebarCollapsed">
        <ArchiveHistory
          v-on="historyEvents"
          v-model:account="account"
          v-bind="historyProps"
        />
      </aside>
      <Sheet v-model:open="isDrawerOpen"
        ><SheetContent
          side="left"
          class="max-w-72 p-0"
          ><SheetTitle class="sr-only">{{
            i18n.t('archive.history')
          }}</SheetTitle
          ><SheetDescription class="sr-only">{{
            i18n.t('archive.title')
          }}</SheetDescription
          ><ArchiveHistory
            v-on="historyEvents"
            v-model:account="account"
            v-bind="historyProps" /></SheetContent
      ></Sheet>
      <Input
        @change="handleArchiveFileChange($event, true)"
        ref="inputRef"
        :disabled="isBusy"
        type="file"
        accept=".json"
        hidden
      />
      <main>
        <header class="top">
          <ArchiveIcon
            @click="
              narrow
                ? (isDrawerOpen = true)
                : (isSidebarCollapsed = !isSidebarCollapsed)
            "
            :label="i18n.t('archive.toggleHistory')"
            :icon="PanelLeft"
          /><i /><b>{{ i18n.t('archive.title') }}</b><ChevronRight /><span>{{
            i18n.t(`archive.${heading}`)
          }}</span>
          <div class="tools">
            <ArchiveIcon
              @click="selectArchiveTask('')"
              :icon="Plus"
              :label="i18n.t('archive.newTask')"
              class="mobile"
            />
            <ArchiveIcon
              @click="dark = !dark"
              :icon="dark ? Sun : Moon"
              :label="i18n.t(dark ? 'archive.light' : 'archive.dark')"
            />
            <ArchiveIcon
              @click="isHelpDialogOpen = true"
              :icon="Info"
              :label="i18n.t('archive.help')"
            />
          </div>
        </header>
        <article>
          <Alert
            v-if="archiveError"
            variant="destructive"
            role="alert"
            class="flex hint warn mb-4"
          >
            {{ archiveError }}
          </Alert>
          <template v-if="importedManifest">
            <div class="profile">
              <div class="titleline">
                <h1>@{{ importedManifest.task.profile.author }}</h1>
                <Badge class="phase">{{ i18n.t('archive.readOnly') }}</Badge>
              </div>
              <Button
                @click="back"
                variant="outline"
                ><ArrowLeft />{{ i18n.t('archive.back') }}</Button
              >
            </div>
            <div class="meta">
              {{ i18n.t(`archive.${importedManifest.task.source}`) }} ·
              {{ importedManifest.coverage.earliest?.slice(0, 10) }} –
              {{ importedManifest.coverage.latest?.slice(0, 10) }}
            </div>
            <div class="hint">
              <FileJson />{{ i18n.t('archive.manifestHint') }}
            </div>
            <ArchiveMediaList
              :manifest="importedManifest"
              :busy="isBusy"
            />
          </template>
          <template v-else-if="selectedTask">
            <ArchiveProgress
              @action="performTaskAction"
              @focus="focusSourceTab"
              @export="exportArchiveFiles"
              @failed="listRef?.showFailed()"
              @increment="selectArchiveTask('', selectedTask)"
              :key="selectedTask.id"
              :export-failure
              :task="selectedTask"
              :tasks
              :busy="isBusy"
              :profile
              :connected="!!connected"
            >
              <ArchiveSource
                @load="handleArchiveFileChange"
                @forget="revokeArchiveApiAccess"
                v-model="source"
                v-model:access="access"
                v-model:budget="budget"
                :local="localArchive"
                :task="selectedTask"
                :busy="isBusy"
              />
            </ArchiveProgress>
            <ArchiveMediaList
              @error="setArchiveError"
              @select="performMediaAction"
              @select-page="setPageMediaSelection"
              ref="listRef"
              :key="selectedTask.id"
              :task="selectedTask"
              :local="connected"
              :busy="isBusy"
            />
          </template>
          <ArchiveSettings
            @cancel="back"
            @create="createArchiveTask"
            v-model="source"
            v-else
            :key="revision"
            :profile="target"
            :base
            :tasks
            :busy="isBusy"
          >
            <ArchiveSource
              @load="handleArchiveFileChange"
              @forget="revokeArchiveApiAccess"
              v-model="source"
              v-model:access="access"
              v-model:budget="budget"
              :local="localArchive"
              :busy="isBusy"
            />
          </ArchiveSettings>
        </article>
      </main>
    </div>
    <Dialog v-model:open="isHelpDialogOpen"
      ><DialogContent
        ><DialogTitle>{{ i18n.t('archive.help') }}</DialogTitle
        ><DialogDescription>{{ i18n.t('archive.guide') }}</DialogDescription>
        <p>{{ i18n.t('archive.manual') }}</p>
        <p>{{ i18n.t('archive.paid') }}</p>
        <p>{{ i18n.t('archive.choose') }}</p>
      </DialogContent></Dialog
    >
  </TooltipProvider>
</template>
