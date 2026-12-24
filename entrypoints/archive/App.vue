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
import type { Task } from '~/schemas/archive/model'

const { themeStyle } = useTheme()
const {
  source,
  task,
  tasks,
  target,
  local,
  imported,
  selected,
  budget,
  access,
  error: archiveError,
  busy,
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

const collapsed = shallowRef(false)
const drawer = shallowRef(false)
const help = shallowRef(false)
const account = shallowRef('all')
const previous = shallowRef('')
const base = shallowRef<Task>()
const revision = shallowRef(0)

const heading = computed(() =>
  imported.value ? 'manifest' : task.value ? 'details' : 'newTask',
)
const historyProps = computed(() => ({
  tasks: tasks.value,
  selected: imported.value ? '' : selected.value,
}))
const connected = computed(() =>
  local.value?.fingerprint === task.value?.checkpoint.fingerprint
    ? local.value
    : undefined,
)

/**
 * Opens a saved task or the JSON manifest picker from either history view.
 */
const historyEvents = {
  choose,
  manifest: () => inputRef.value?.inputElement?.click(),
}

function choose(id: string, increment?: Task) {
  if (busy.value) {
    return
  }

  if (task.value) {
    previous.value = task.value.id
  }

  base.value = increment
  selected.value = id
  imported.value = undefined
  source.value = increment?.source ?? 'page'
  access.value = ''
  archiveError.value = ''
  drawer.value = false
  revision.value++
  window.scrollTo(0, 0)
}

function back() {
  choose(
    tasks.value.find(
      t => t.id === (imported.value ? selected.value : previous.value),
    )?.id
      ?? tasks.value[0]?.id
      ?? '',
  )
}

watch(imported, value => {
  if (value) {
    drawer.value = false
    window.scrollTo(0, 0)
  }
})
watch(narrow, () => {
  drawer.value = false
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
      :class="{ collapsed }"
      class="shell"
    >
      <aside v-if="!narrow && !collapsed">
        <ArchiveHistory
          v-on="historyEvents"
          v-model:account="account"
          v-bind="historyProps"
        />
      </aside>
      <Sheet v-model:open="drawer"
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
        :disabled="busy"
        type="file"
        accept=".json"
        hidden
      />
      <main>
        <header class="top">
          <ArchiveIcon
            @click="narrow ? (drawer = true) : (collapsed = !collapsed)"
            :label="i18n.t('archive.toggleHistory')"
            :icon="PanelLeft"
          /><i /><b>{{ i18n.t('archive.title') }}</b><ChevronRight /><span>{{
            i18n.t(`archive.${heading}`)
          }}</span>
          <div class="tools">
            <ArchiveIcon
              @click="choose('')"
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
              @click="help = true"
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
          <template v-if="imported">
            <div class="profile">
              <div class="titleline">
                <h1>@{{ imported.task.profile.author }}</h1>
                <Badge class="phase">{{ i18n.t('archive.readOnly') }}</Badge>
              </div>
              <Button
                @click="back"
                variant="outline"
                ><ArrowLeft />{{ i18n.t('archive.back') }}</Button
              >
            </div>
            <div class="meta">
              {{ i18n.t(`archive.${imported.task.source}`) }} ·
              {{ imported.coverage.earliest?.slice(0, 10) }} –
              {{ imported.coverage.latest?.slice(0, 10) }}
            </div>
            <div class="hint">
              <FileJson />{{ i18n.t('archive.manifestHint') }}
            </div>
            <ArchiveMediaList
              :manifest="imported"
              :busy
            />
          </template>
          <template v-else-if="task">
            <ArchiveProgress
              @action="performTaskAction"
              @focus="focusSourceTab"
              @export="exportArchiveFiles"
              @failed="listRef?.showFailed()"
              @increment="choose('', task)"
              :key="task.id"
              :export-failure
              :task
              :tasks
              :busy
              :profile
              :connected="!!connected"
            >
              <ArchiveSource
                @load="handleArchiveFileChange"
                @forget="revokeArchiveApiAccess"
                v-model="source"
                v-model:access="access"
                v-model:budget="budget"
                :local
                :task
                :busy
              />
            </ArchiveProgress>
            <ArchiveMediaList
              @error="setArchiveError"
              @select="performMediaAction"
              @select-page="setPageMediaSelection"
              ref="listRef"
              :key="task.id"
              :task
              :local="connected"
              :busy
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
            :busy
          >
            <ArchiveSource
              @load="handleArchiveFileChange"
              @forget="revokeArchiveApiAccess"
              v-model="source"
              v-model:access="access"
              v-model:budget="budget"
              :local
              :busy
            />
          </ArchiveSettings>
        </article>
      </main>
    </div>
    <Dialog v-model:open="help"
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
