<script lang="ts" setup>
import { LockKeyhole, NotebookPen, Pencil, Search } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { NOTE_MESSAGES } from '../constants'
import { filterNotes, NoteTargetSchema, parseGroups } from '../utils/model'
import { readNotes } from '../utils/storage'
import NoteEditor from './NoteEditor.vue'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { Note, NoteTarget, parseNoteSource } from '../utils/model'

/**
 * Optional shortcut supplied only on initial navigation.
 */
const props = defineProps<{
  /**
   * Opening a profile shortcut also starts an editing session.
   */
  source?: ReturnType<typeof parseNoteSource>
}>()

useEventListener(window, 'focus', onFocus)

/**
 * Latest local snapshot across available viewers.
 */
const notes = shallowRef<Note[]>([])
/**
 * Account selected for browsing and filtering.
 */
const viewerId = shallowRef('')
/**
 * Case-insensitive search across visible private fields.
 */
const query = shallowRef('')
/**
 * Exact group name, empty for all groups.
 */
const group = shallowRef('')
/**
 * Mount long lists in batches of fifty rows.
 */
const limit = shallowRef(50)
/**
 * Public account pair while the editor is open.
 */
const target = shallowRef<NoteTarget>()
/**
 * Keep the confirmed viewer selected even when their directory is empty.
 */
const sourceViewer = shallowRef<Viewer>()
/**
 * Defer the empty state until the first read completes.
 */
const isLoading = shallowRef(true)
/**
 * Expose retry when the local database cannot be read.
 */
const hasReadError = shallowRef(false)
/**
 * Allow another attempt after the source profile finishes loading.
 */
const isUnavailable = shallowRef(false)

/**
 * Choose the latest saved handle for each stable viewer ID.
 */
const accounts = computed(() => {
  const names = new Map<string, string>()

  if (sourceViewer.value) {
    names.set(sourceViewer.value.viewerId, sourceViewer.value.handle)
  }

  for (const note of notes.value) {
    if (!names.has(note.viewerId)) {
      names.set(note.viewerId, note.handle)
    }
  }

  return names
})
/**
 * Current viewer’s notes in reverse update order.
 */
const records = computed(() =>
  notes.value.filter(note => note.viewerId === viewerId.value),
)
/**
 * Group names available in the current account only.
 */
const groups = computed(() =>
  parseGroups(records.value.flatMap(note => note.fields.groups).join(',')).sort(
    (a, b) => a.localeCompare(b),
  ),
)
/**
 * Rows used for both pagination and empty search results.
 */
const matches = computed(() =>
  filterNotes(records.value, query.value, group.value),
)

/**
 * Select values reserve the empty string for clearing the selection.
 * Prefix user-defined names so every group remains selectable.
 */
const groupSelection = computed({
  get: () => (group.value ? `#${group.value}` : 'all'),
  set(value: string) {
    group.value = value === 'all' ? '' : value.slice(1)
  },
})

/**
 * Refresh on returning from another settings tab without changing an open draft.
 */
async function refresh() {
  try {
    notes.value = await readNotes()
    hasReadError.value = false

    if (!accounts.value.has(viewerId.value)) {
      viewerId.value = notes.value[0]?.viewerId ?? ''
    }

    if (!groups.value.includes(group.value)) {
      group.value = ''
    }
  } catch {
    hasReadError.value = true
  } finally {
    isLoading.value = false
  }
}

/**
 * Keep the editor bound to its original revision across focus changes.
 */
function onFocus() {
  if (!target.value && !isLoading.value && !isUnavailable.value) {
    refresh()
  }
}

/**
 * Verify the active profile after the new tab opens. Reject stale route handoffs.
 */
async function openProfile() {
  if (!props.source) {
    return
  }

  isLoading.value = true
  isUnavailable.value = false
  const { tabId, author } = props.source
  const raw: unknown = await browser.tabs
    .sendMessage(tabId, { type: NOTE_MESSAGES.getNoteTarget }, { frameId: 0 })
    .catch(() => null)
  const result = v.safeParse(NoteTargetSchema, raw)

  if (!result.success || result.output.author.toLowerCase() !== author) {
    isUnavailable.value = true
    isLoading.value = false

    return
  }

  const { viewerId: id, handle } = result.output

  sourceViewer.value = { viewerId: id, handle }
  viewerId.value = id
  target.value = result.output
  // The editor reads only this viewer's notes. Load the directory on close.
}

/**
 * @param note - Saved row whose public fields are copied into a fresh editor.
 */
function editNote(note: Note) {
  const { viewerId, handle, userId, author } = note

  target.value = { viewerId, handle, userId, author }
}

/**
 * Refresh even after cancellation to pick up concurrent changes.
 */
function closeEditor() {
  target.value = undefined
  refresh()
}

watch(viewerId, () => {
  group.value = ''
  query.value = ''
})
watch([viewerId, group, query], () => {
  limit.value = 50
})

onMounted(() => {
  return props.source ? openProfile() : refresh()
})
</script>

<template>
  <section class="grid min-w-0 gap-4 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="sr-only sm:not-sr-only sm:text-2xl sm:font-semibold">
        {{ i18n.t('notes.title') }}
      </h2>
      <Select
        v-model="viewerId"
        v-if="accounts.size"
      >
        <SelectTrigger
          :aria-label="i18n.t('notes.account')"
          class="w-full max-w-full sm:w-52"
          ><SelectValue
        /></SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="[id, handle] in accounts"
            :key="id"
            :value="id"
            >@{{ handle }}{{ accounts.size > 1 ? ` · ${id}` : '' }}</SelectItem
          >
        </SelectContent>
      </Select>
    </div>
    <p class="flex gap-2 items-start text-muted-foreground">
      <LockKeyhole class="mt-0.5 size-4 shrink-0" />{{
        i18n.t('notes.privacy')
      }}
    </p>
    <p
      v-if="isUnavailable"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('notes.unavailable') }}
      <Button
        @click="openProfile"
        variant="outline"
        size="sm"
        >{{ i18n.t('common.retry') }}</Button
      >
    </p>
    <p
      v-else-if="hasReadError"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('notes.readError') }}
      <Button
        @click="refresh"
        variant="outline"
        size="sm"
        >{{ i18n.t('common.retry') }}</Button
      >
    </p>
    <p v-else-if="isLoading">{{ i18n.t('common.loading') }}</p>
    <template v-else-if="records.length">
      <div class="flex flex-wrap gap-2">
        <div class="relative min-w-0 flex-1 basis-60">
          <Search
            class="absolute top-2.5 left-3 size-4 text-muted-foreground"
          />
          <Input
            v-model="query"
            :placeholder="i18n.t('notes.search')"
            :aria-label="i18n.t('notes.search')"
            type="search"
            class="ps-9"
          />
        </div>
        <Select
          v-model="groupSelection"
          v-if="groups.length"
        >
          <SelectTrigger
            :aria-label="i18n.t('notes.groups')"
            class="sm:w-44"
            ><SelectValue
          /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{{ i18n.t('notes.all') }}</SelectItem>
            <SelectItem
              v-for="name in groups"
              :key="name"
              :value="`#${name}`"
              >{{ name }}</SelectItem
            >
          </SelectContent>
        </Select>
      </div>
      <ul
        v-if="matches.length"
        class="divide-y border-y min-w-0"
      >
        <li
          v-for="note in matches.slice(0, limit)"
          :key="note.userId"
          class="flex gap-3 items-start py-4"
        >
          <div class="grid gap-1.5 flex-1 min-w-0 wrap-anywhere">
            <div class="flex gap-x-2 flex-wrap items-baseline">
              <strong
                v-if="note.fields.identity"
                class="text-base font-semibold"
                >{{ note.fields.identity }}</strong
              >
              <a
                :href="`https://x.com/i/user/${note.userId}`"
                class="text-muted-foreground hover:underline"
                target="_blank"
                rel="noopener noreferrer"
                >@{{ note.author }}</a
              >
            </div>
            <p
              v-if="note.fields.reason"
              class="line-clamp-3 whitespace-pre-wrap leading-relaxed"
            >
              {{ note.fields.reason }}
            </p>
            <div
              v-if="note.fields.groups.length"
              class="flex flex-wrap gap-1.5"
            >
              <Badge
                v-for="name in note.fields.groups"
                :key="name"
                variant="secondary"
                class="whitespace-normal max-w-full"
                >{{ name }}</Badge
              >
            </div>
          </div>
          <Button
            @click="editNote(note)"
            :title="i18n.t('notes.open', [note.author])"
            :aria-label="i18n.t('notes.open', [note.author])"
            variant="ghost"
            size="icon-sm"
            ><Pencil
          /></Button>
        </li>
      </ul>
      <p
        v-else
        class="py-6 text-center text-muted-foreground"
      >
        {{ i18n.t('relationships.noMatches') }}
      </p>
      <Button
        @click="limit += 50"
        v-if="matches.length > limit"
        variant="outline"
        >{{ i18n.t('relationships.more') }}</Button
      >
    </template>
    <div
      v-else
      class="rounded-xl border p-4 sm:px-7.5 sm:py-7"
    >
      <h3 class="text-lg/6.5 font-semibold">
        {{ i18n.t('notes.empty') }}
      </h3>
      <p class="mt-2.5 text-muted-foreground">{{ i18n.t('notes.start') }}</p>
      <div
        class="mt-5.5 flex flex-wrap items-center gap-3 rounded-xl bg-[light-dark(#f5f8fa,#16181c)] p-4 sm:px-6 sm:py-6.25"
      >
        <span
          aria-hidden="true"
          class="grid size-10.5 place-items-center rounded-full bg-[#cde6f8] text-[17px] text-[#164f76]"
          >林</span
        >
        <strong>林川</strong
        ><span class="text-muted-foreground">@haru_film</span>
        <span
          class="flex items-center gap-3 font-medium text-highlight-foreground"
        >
          <span
            class="grid size-8.5 place-items-center rounded-full bg-highlight"
            ><NotebookPen class="size-4.5"
          /></span>
          <span class="h-px w-11 bg-[#4489bf]" />{{ i18n.t('notes.entry') }}
        </span>
        <span class="ml-auto text-xs text-muted-foreground">{{
          i18n.t('notes.example')
        }}</span>
      </div>
      <div class="mt-6.5 flex flex-wrap items-center justify-between gap-3">
        <span>{{ i18n.t('notes.fromFollowing') }}</span>
        <Button
          variant="outline"
          size="sm"
          as-child
          ><a href="#relationships">{{
            i18n.t('notes.openRelationships')
          }}</a></Button
        >
      </div>
    </div>
    <NoteEditor
      @close="closeEditor"
      v-if="target"
      :target
    />
  </section>
</template>
