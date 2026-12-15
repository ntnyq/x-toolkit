<script lang="ts" setup>
import { filterFalsy, orderBy, unique } from '@ntnyq/utils'
import { i18n } from '#i18n'
import DialogConfirm from '~/components/shared/DialogConfirm.vue'
import EmptyState from '~/components/shared/EmptyState.vue'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import DownloadProgress from './DownloadProgress.vue'
import {
  filterDownloadHistory,
  HISTORY_TYPES,
  isTerminalDownload,
} from './history'
import { useDownloadQueue } from './useDownloadQueue'
import type { HistoryType } from './history'
import type { DownloadAction } from './types'

const {
  downloads,
  isActionPending,
  message,
  requestError,
  progressError,
  performAction,
  clearHistory,
} = useDownloadQueue()

const isClearDialogOpen = shallowRef(false)
const idsToClear = shallowRef<number[]>([])
const includeLegacy = shallowRef(false)
const query = shallowRef('')
const author = shallowRef('')
const mediaType = shallowRef<HistoryType>('all')

const authorFilter = computed({
  get: () => (author.value ? `author:${author.value}` : 'all'),
  set(value: string) {
    author.value = value === 'all' ? '' : value.slice('author:'.length)
  },
})
const authors = computed(() =>
  orderBy(
    unique(filterFalsy(downloads.value.map(item => item.author))),
    author => author,
  ),
)
const filteredDownloads = computed(() =>
  filterDownloadHistory(downloads.value, {
    query: query.value,
    author: author.value,
    type: mediaType.value,
  }),
)
const terminalDownloadIds = computed(() =>
  filteredDownloads.value.filter(isTerminalDownload).map(item => item.id),
)

const searchInputId = useId()
const authorFilterId = useId()

function handleAction(id: number, action: DownloadAction, event: MouseEvent) {
  if (event.isTrusted) {
    performAction(id, action)
  }
}

function handleRemove(id: number, event: MouseEvent) {
  if (event.isTrusted) {
    clearHistory([id])
  }
}

async function handleClear(event: MouseEvent) {
  if (event.isTrusted) {
    await clearHistory(idsToClear.value, includeLegacy.value)

    if (!requestError.value) {
      isClearDialogOpen.value = false
    }
  }
}

watch(
  () => downloads.value.length,
  count => {
    if (!count) {
      query.value = ''
      author.value = ''
      mediaType.value = 'all'
      isClearDialogOpen.value = false
    }
  },
)

watch(isClearDialogOpen, value => {
  if (value) {
    idsToClear.value = [...terminalDownloadIds.value]
    includeLegacy.value =
      mediaType.value === 'all' && !author.value && !query.value.trim()
  }
})
</script>

<template>
  <section class="px-3.5 text-xs wrap-anywhere">
    <template v-if="downloads.length">
      <div class="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2 pt-3">
        <Label
          :for="searchInputId"
          class="sr-only"
        >
          {{ i18n.t('history.search') }}
        </Label>
        <div class="relative">
          <UiIcon
            name="search"
            class="absolute left-2.5 top-2 size-4 text-muted-foreground"
          />
          <Input
            v-model="query"
            :placeholder="i18n.t('history.searchPlaceholder')"
            :id="searchInputId"
            name="download-search"
            autocomplete="off"
            type="search"
            class="h-8 w-full pl-8 text-xs md:text-xs"
          />
        </div>
        <Label
          :for="authorFilterId"
          class="sr-only"
        >
          {{ i18n.t('history.filterAuthor') }}
        </Label>
        <Select v-model="authorFilter">
          <SelectTrigger
            :id="authorFilterId"
            class="h-8 px-2 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{{
              i18n.t('history.allAuthors')
            }}</SelectItem>
            <SelectItem
              v-if="author && !authors.includes(author)"
              :value="`author:${author}`"
            >
              @{{ author }}
            </SelectItem>
            <SelectItem
              v-for="name in authors"
              :key="name"
              :value="`author:${name}`"
            >
              @{{ name }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div
        :aria-label="i18n.t('history.filterType')"
        role="group"
        class="mt-2 grid grid-cols-4 gap-1 rounded-lg bg-muted p-1"
      >
        <button
          @click="mediaType = type"
          v-for="type in HISTORY_TYPES"
          :key="type"
          :aria-pressed="mediaType === type"
          type="button"
          class="min-h-7 rounded-md px-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
        >
          {{ i18n.t(`history.${type}`) }}
        </button>
      </div>
      <div
        class="mt-1 flex flex-wrap items-center justify-between gap-2 border-b border-border"
      >
        <p class="text-xs text-muted-foreground">
          {{ i18n.t('history.count', [filteredDownloads.length]) }}
        </p>
        <DialogConfirm
          @confirm="handleClear"
          v-model:open="isClearDialogOpen"
          :title="i18n.t('history.clearFinished')"
          :description="
            i18n.t(includeLegacy ? 'history.clearAllHelp' : 'history.clearHelp')
          "
          :disabled="isActionPending"
          :error="requestError"
        >
          <template #trigger>
            <Button
              :disabled="isActionPending || !terminalDownloadIds.length"
              variant="ghost"
              size="sm"
              class="text-xs text-muted-foreground"
              ><UiIcon name="trash" />{{
                i18n.t('history.clearFinished')
              }}</Button
            >
          </template>
        </DialogConfirm>
      </div>
    </template>
    <p
      v-if="requestError || progressError"
      role="alert"
      class="py-2 text-xs text-destructive"
    >
      {{ requestError || progressError }}
    </p>
    <p
      v-if="message"
      role="status"
      class="py-2 text-xs text-muted-foreground"
    >
      {{ message }}
    </p>
    <DownloadProgress
      @action="handleAction"
      @remove="handleRemove"
      :downloads="filteredDownloads"
      :disabled="isActionPending"
      show-post
      can-remove
    />
    <EmptyState
      v-if="!filteredDownloads.length && !progressError"
      :description="downloads.length ? undefined : i18n.t('history.emptyHelp')"
      :title="i18n.t(downloads.length ? 'history.noMatches' : 'history.empty')"
      icon="history"
    />
  </section>
</template>
