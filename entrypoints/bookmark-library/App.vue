<script lang="ts" setup>
import { Bookmark, Folder, Plus, Search, SlidersHorizontal } from '@lucide/vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import JsonFilePicker from '~/components/shared/JsonFilePicker.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '~/components/ui/input-group'
import { Label } from '~/components/ui/label'
import {
  Pagination,
  PaginationNext,
  PaginationPrevious,
} from '~/components/ui/pagination'
import { Sheet, SheetContent } from '~/components/ui/sheet'
import { Toaster } from '~/components/ui/sonner'
import { useTheme } from '~/composables/useTheme'
import {
  BookmarkBatchActions,
  BookmarkDetail,
  BookmarkFilters,
  BookmarkGroupDialog,
  BookmarkImportDialog,
  BookmarkList,
  Choice,
  DETAIL_ACTIONS,
  format,
  getPostUrl,
  SavePanel,
  STATES,
  useBookmarkLibrary,
} from '~/features/bookmarks'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'

/**
 * Apply theme tokens to the page and its overlays.
 */
const { themeStyle } = useTheme()

const {
  accounts,
  controls,
  busy,
  trigger,
  mode,
  target,
  preview,
  scope,
  requestError,
  detected,
  last,
  scanLabel,
  isPrivate,
  runLibraryAction,
  load,
  start,
  confirmScan,
  applyLibraryChanges,
  copyPost,
  refreshPost,
  togglePause,
  reload,
  openDetail,
  closeDetail,
  closeDialog,
  openAction,
  openSave,
  handleFile,
  owner,
  filters,
  search,
  ids,
  isQueryReady,
  counts,
  page,
  rows,
  detail,
  links,
  activeLabels,
  filterBy,
  setDateRange,
  reset,
  setState,
  toggleFilter,
  selected,
  pageChecked,
  select,
  selectAll,
  clearSelection,
  groupIds,
  groupName,
  editing,
  changes,
  saveName,
  deleteGroup,
  editGroup,
  toggleGroup,
  backupFileName,
  backup,
  replace,
  restore,
  toggleReplacement,
} = useBookmarkLibrary()
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background font-sans text-sm text-foreground"
  >
    <SurfaceHeader
      :title="i18n.t('extension.name')"
      class="border-b p-4 sm:px-8"
    >
      <Button
        as="a"
        href="/options.html#bookmarks"
        target="_blank"
        rel="noreferrer"
        variant="ghost"
        size="sm"
        ><UiIcon name="settings" />{{ i18n.t('common.settings') }}</Button
      >
    </SurfaceHeader>
    <p
      v-if="isPrivate"
      class="p-8"
    >
      {{ i18n.t('bookmarks.private') }}
    </p>
    <div
      v-else
      class="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:pt-7 sm:pb-10"
    >
      <div class="mb-3 flex flex-wrap items-center gap-3">
        <h2 class="text-2xl font-semibold">{{ i18n.t('bookmarks.title') }}</h2>
        <div
          v-if="owner && !busy"
          class="w-47 max-w-full"
        >
          <Choice
            @update:model-value="load"
            :model-value="owner.viewerId"
            :options="
              Object.fromEntries(
                accounts.map(a => [a.viewerId, `@${a.handle}`]),
              )
            "
            :label="i18n.t('notes.account')"
          />
        </div>
        <div class="flex flex-wrap gap-2 sm:ml-auto">
          <Button
            @click="start"
            :disabled="busy"
            ><UiIcon name="refresh" />{{
              busy && !controls
                ? i18n.t('common.loading')
                : i18n.t('bookmarks.collect')
            }}</Button
          >
          <Button
            @click="mode = 'backup'"
            :disabled="busy"
            variant="outline"
            >{{ i18n.t('bookmarks.backup') }}</Button
          >
        </div>
      </div>
      <div
        class="space-y-2 text-xs text-muted-foreground"
        role="status"
      >
        <p
          v-if="owner"
          class="flex flex-wrap gap-x-6 gap-y-1"
        >
          <span>{{ i18n.t('bookmarks.accountId', [owner.viewerId]) }}</span>
          <span>{{ i18n.t('bookmarks.total', [owner.count]) }}</span>
          <span>{{
            owner.backup
              ? `${i18n.t('bookmarks.lastBackup')} ${format(owner.backup)}`
              : i18n.t('bookmarks.noBackup')
          }}</span>
        </p>
        <p v-if="last">
          {{ format(last.at) }} ·
          <template v-if="!controls"
            >{{ i18n.t(`bookmarks.${last.status}`) }} ·
          </template>
          {{
            i18n.t('bookmarks.stats', [
              last.pages,
              last.added,
              last.updated,
              last.existing,
              last.skipped,
            ])
          }}
        </p>
        <div
          v-if="controls"
          class="flex flex-wrap items-center gap-2"
        >
          {{ scanLabel }}
          <Button
            @click="togglePause"
            size="sm"
            variant="outline"
            >{{
              i18n.t(controls.paused ? 'archive.resume' : 'archive.pause')
            }}</Button
          >
          <Button
            @click="controls.stopped = true"
            size="sm"
            variant="outline"
            >{{ i18n.t('unfollow.stop') }}</Button
          >
          <Button
            @click="browser.tabs.update(controls.tabId, { active: true })"
            :disabled="!controls.tabId"
            size="sm"
            >{{ i18n.t('bookmarks.waiting') }}</Button
          >
        </div>
      </div>
      <p
        v-if="requestError && !mode"
        class="mt-4 text-destructive"
        role="alert"
      >
        {{ requestError }}
        <Button
          @click="reload"
          size="sm"
          variant="outline"
          >{{ i18n.t('common.retry') }}</Button
        >
      </p>
      <div
        v-if="owner"
        class="mt-6 grid min-w-0 gap-6 border-t pt-5 md:grid-cols-[13rem_minmax(0,1fr)]"
      >
        <aside
          class="hidden space-y-1 md:block **:aria-pressed:bg-highlight **:aria-pressed:text-highlight-foreground **:aria-pressed:font-semibold"
        >
          <Button
            @click="filterBy(state === 'all' ? '' : state)"
            v-for="state in STATES.slice(0, 4)"
            :key="state"
            :aria-pressed="
              (filters.state || 'all') === state && !filters.groups.length
            "
            variant="ghost"
            class="w-full justify-start"
            >{{ i18n.t(`bookmarks.${state}`) }}</Button
          >
          <div
            class="mt-4 flex items-center justify-between border-t pt-3 pl-3 font-semibold"
          >
            {{ i18n.t('notes.groups') }}
            <Button
              @click="editGroup()"
              :disabled="busy"
              :aria-label="i18n.t('bookmarks.create')"
              size="icon-sm"
              variant="ghost"
              ><Plus
            /></Button>
          </div>
          <div
            v-for="group in owner.groups"
            :key="group.id"
            class="flex items-center"
          >
            <Button
              @click="filterBy('', group.id)"
              :aria-pressed="filters.groups.includes(group.id)"
              variant="ghost"
              class="min-w-0 flex-1 justify-start"
              ><Folder /><span class="truncate">{{ group.name }}</span
              ><span class="ml-auto text-xs text-muted-foreground">{{
                counts.get(group.id) || 0
              }}</span></Button
            >
            <Button
              @click="editGroup(group)"
              :disabled="busy"
              :aria-label="`${i18n.t('common.more')} ${group.name}`"
              variant="ghost"
              size="icon-sm"
              ><UiIcon name="more"
            /></Button>
          </div>
        </aside>
        <section class="min-w-0">
          <div
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_9rem]"
          >
            <InputGroup class="col-span-2 min-w-0 sm:col-span-1">
              <InputGroupAddon><Search /></InputGroupAddon
              ><InputGroupInput
                v-model="search"
                :placeholder="i18n.t('bookmarks.search')"
                :aria-label="i18n.t('bookmarks.search')"
                type="search"
                class="text-ellipsis"
              />
            </InputGroup>
            <Button
              @click="mode = 'filter'"
              variant="outline"
              ><SlidersHorizontal />{{ i18n.t('bookmarks.filter') }}</Button
            >
            <Choice
              v-model="filters.sort"
              :options="{
                first: i18n.t('bookmarks.first'),
                asc: i18n.t('bookmarks.asc'),
                desc: i18n.t('bookmarks.desc'),
              }"
              :label="i18n.t('bookmarks.first')"
            />
          </div>
          <div
            v-if="activeLabels.length"
            class="mt-3 flex flex-wrap items-center gap-2 text-xs"
          >
            <span
              v-for="label in activeLabels"
              :key="label"
              class="rounded-md bg-secondary px-2 py-1"
              >{{ label }}</span
            >
            <Button
              @click="reset"
              size="sm"
              variant="ghost"
              >{{ i18n.t('archive.clear') }}</Button
            >
          </div>
          <div
            class="mt-4 flex flex-wrap items-center gap-3 border-b py-3 text-muted-foreground"
          >
            <Label class="flex items-center gap-2"
              ><Checkbox
                @update:model-value="select(rows, !!$event)"
                :disabled="!rows.length"
                :model-value="pageChecked"
              />{{ i18n.t('archive.selectPage') }}</Label
            >
            <Button
              @click="selectAll"
              v-if="pageChecked && selected.size < ids.length"
              size="sm"
              variant="link"
              >{{ i18n.t('bookmarks.selectAll', [ids.length]) }}</Button
            >
            <span class="ml-auto tabular-nums">{{
              i18n.t('bookmarks.results', [ids.length])
            }}</span>
          </div>
          <div
            v-if="!rows.length"
            class="space-y-3 py-16 text-center text-muted-foreground"
          >
            <p>
              {{ i18n.t(owner.count ? 'archive.empty' : 'bookmarks.empty') }}
            </p>
            <Button
              @click="reset"
              v-if="owner.count"
              variant="outline"
              >{{ i18n.t('archive.clear') }}</Button
            >
          </div>
          <BookmarkList
            @select="select"
            @open="openDetail"
            :rows
            :groups="owner.groups"
            :selected
          />
          <Pagination
            @update:page="page = $event - 1"
            v-if="ids.length > 50"
            :page="page + 1"
            :items-per-page="50"
            :total="ids.length"
            :aria-label="i18n.t('bookmarks.title')"
            class="items-center gap-3 py-5"
          >
            <PaginationPrevious class="border border-input">{{
              i18n.t('archive.previous')
            }}</PaginationPrevious>
            {{ page + 1 }} / {{ Math.ceil(ids.length / 50) }}
            <PaginationNext class="border border-input">{{
              i18n.t('archive.next')
            }}</PaginationNext>
          </Pagination>
          <BookmarkBatchActions
            @clear="clearSelection"
            @action="openAction"
            v-if="selected.size"
            :count="selected.size"
            :busy
          />
        </section>
      </div>
      <div
        v-else
        class="mx-auto mt-14 max-w-lg flex flex-col items-center gap-4 rounded-2xl border border-dashed p-8 text-center"
      >
        <Bookmark class="size-9 text-muted-foreground" />
        <h3 class="text-lg font-semibold">{{ i18n.t('bookmarks.empty') }}</h3>
        <p class="leading-relaxed text-muted-foreground">
          {{ i18n.t('bookmarks.privacy') }}
        </p>
        <Button
          @click="mode = 'backup'"
          :disabled="busy"
          variant="outline"
          >{{ i18n.t('bookmarks.restore') }}</Button
        >
      </div>
      <Sheet
        @update:open="closeDetail"
        :open="!!detail"
      >
        <SheetContent
          @close-auto-focus.prevent="trigger?.focus()"
          v-if="detail && owner"
          :style="themeStyle"
          class="w-full overflow-y-auto p-6 wrap-anywhere sm:max-w-xl"
        >
          <BookmarkDetail
            :detail
            :groups="owner.groups"
            :links
          />
          <div class="flex flex-wrap gap-2">
            <Button
              :href="getPostUrl(detail)"
              as="a"
              target="_blank"
              rel="noreferrer"
              >{{ i18n.t('archive.openPost') }}</Button
            >
            <Button
              @click="copyPost"
              variant="outline"
              >{{ i18n.t('browsingHistory.copy') }}</Button
            >
            <Button
              @click="runLibraryAction(refreshPost)"
              v-if="detail.media.some(m => !m.manual)"
              :disabled="busy"
              variant="outline"
              >{{ i18n.t('bookmarks.refresh') }}</Button
            >
            <Button
              @click="openAction(action, detail)"
              v-for="action in DETAIL_ACTIONS"
              :key="action"
              :disabled="busy"
              variant="outline"
              >{{ i18n.t(`bookmarks.${action}`) }}</Button
            >
          </div>
          <p
            v-if="requestError"
            role="alert"
          >
            {{ requestError }}
          </p>
        </SheetContent></Sheet
      >
      <Dialog
        @update:open="closeDialog"
        :open="!!mode"
      >
        <DialogContent
          v-if="mode"
          :style="themeStyle"
          class="max-h-[90dvh] overflow-y-auto text-sm"
        >
          <DialogTitle>{{
            mode === 'deleteGroup'
              ? i18n.t('notes.delete')
              : i18n.t(`bookmarks.${mode}`)
          }}</DialogTitle>
          <DialogDescription>{{
            i18n.t('bookmarks.privacy')
          }}</DialogDescription>
          <template v-if="mode === 'collect' && detected">
            <p
              v-if="owner && owner.viewerId !== detected.viewerId"
              role="alert"
            >
              {{ i18n.t('bookmarks.mismatch') }} @{{ owner.handle }} → @{{
                detected.handle
              }}
            </p>
            <p>
              {{ i18n.t('bookmarks.confirm', [detected.handle]) }} ·
              {{ detected.viewerId }}
            </p>
            <Button @click="confirmScan"
              >@{{ detected.handle }} ·
              {{ i18n.t('bookmarks.collect') }}</Button
            ></template
          >
          <template v-else-if="mode === 'deleteGroup' && editing"
            ><p>{{ i18n.t('bookmarks.deleteGroup', [editing.name]) }}</p>
            <Button
              @click="runLibraryAction(deleteGroup)"
              :disabled="busy"
              variant="destructive"
              >{{ i18n.t('notes.delete') }}</Button
            ></template
          >
          <BookmarkFilters
            @toggle="toggleFilter"
            @state="setState"
            @date="filters.date = $event"
            @all="filters.allGroups = $event"
            @edit="editGroup"
            @range="setDateRange"
            @reset="reset"
            @close="mode = undefined"
            v-else-if="mode === 'filter' && owner"
            :filters
            :groups="owner.groups"
            :count="ids.length"
          />
          <template v-else-if="mode === 'backup'">
            <Button
              @click="openSave(BOOKMARK_SCOPES.all)"
              v-if="owner"
              :disabled="busy"
              >{{ i18n.t('bookmarks.all') }} · {{ owner.count }}</Button
            >
            <Button
              @click="openSave(BOOKMARK_SCOPES.filtered)"
              v-if="isQueryReady && filters.query === search && ids.length"
              :disabled="busy"
              variant="outline"
              >{{ i18n.t('bookmarks.filtered') }} · {{ ids.length }}</Button
            >
            <div class="min-w-0 space-y-2">
              <p>{{ i18n.t('bookmarks.restore') }}</p>
              <JsonFilePicker
                @select="handleFile"
                :disabled="busy"
                :file-name="backupFileName"
                :label="i18n.t('bookmarks.restore')"
                multiple
              />
            </div>
          </template>
          <BookmarkImportDialog
            @toggle="toggleReplacement"
            @confirm="runLibraryAction(applyLibraryChanges)"
            v-else-if="restore && backup && preview"
            :restore
            :backup
            :preview
            :owner
            :busy
            :replace
          />
          <SavePanel
            @changed="load()"
            v-else-if="mode === 'save' && preview"
            :rows="target"
            :links
            :scope
            :account="preview"
          />
          <template v-else-if="mode === 'remove' && preview"
            ><p>
              {{
                i18n.t('bookmarks.removeHint', [preview.handle, target.length])
              }}
            </p>
            <Button
              @click="runLibraryAction(applyLibraryChanges)"
              :disabled="busy"
              variant="destructive"
              >{{ i18n.t('bookmarks.remove') }}</Button
            ></template
          >
          <BookmarkGroupDialog
            @save="runLibraryAction(saveName)"
            @remove="mode = 'deleteGroup'"
            @toggle="toggleGroup"
            @confirm="runLibraryAction(applyLibraryChanges)"
            v-model="groupName"
            v-else-if="preview"
            :groups="preview.groups"
            :mode
            :editing
            :changes
            :group-ids
            :busy
          />
          <p
            v-if="requestError"
            role="alert"
            class="text-destructive"
          >
            {{ requestError }}
          </p>
        </DialogContent>
      </Dialog>
    </div>
    <Toaster position="bottom-right" />
  </main>
</template>
