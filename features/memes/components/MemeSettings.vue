<script lang="ts" setup>
import {
  ArrowDown,
  ArrowUp,
  FolderCog,
  Images,
  Pin,
  Plus,
  Search,
  Trash2,
} from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Input } from '~/components/ui/input'
import { formatBytes } from '~/utils/formatBytes'
import {
  MAX_GROUP_NAME_LENGTH,
  MAX_MEME_NAME_LENGTH,
  MAX_TERM_LENGTH,
} from '../constants/limits'
import { importImage } from '../utils/images'
import {
  deleteMeme,
  editGroup,
  readLibrary,
  searchMemes,
  updateMeme,
} from '../utils/library'
import GifBadge from './GifBadge.vue'
import MemeBackup from './MemeBackup.vue'
import MemeImage from './MemeImage.vue'
import MemePack from './MemePack.vue'
import type { Meme } from '../types'

/**
 * Optional entry opened by the post collection shortcut.
 */
const props = defineProps<{
  /**
   * Original digest passed only on initial settings navigation.
   */
  initialHash?: string
}>()

useEventListener(window, 'focus', refresh)
useEventListener(window, 'paste', pasteImages)

/**
 * Native picker reset after every batch so the same file can be selected again.
 */
const pickerRef = useTemplateRef('pickerRef')

/**
 * Metadata only. Image bytes are fetched by individual previews.
 */
const items = shallowRef<Meme[]>([])
/**
 * Ordered directory including empty groups.
 */
const groups = shallowRef<string[]>([])
/**
 * Undefined selects all images. An empty string represents ungrouped items.
 */
const group = shallowRef<string>()
/**
 * Search text for the active group.
 */
const query = shallowRef('')
/**
 * Only mount a page of thumbnails at a time.
 */
const limit = shallowRef(40)
/**
 * Serialize imports and edits, including keyboard and drop events.
 */
const isBusy = shallowRef(false)
/**
 * Last storage or refresh failure.
 */
const libraryError = shallowRef('')
/**
 * Last batch results contain filenames, never image data.
 */
const results = shallowRef<string[]>([])
/**
 * Current position in the sequential import.
 */
const progress = shallowRef('')
/**
 * Directory controls.
 */
const isManaging = shallowRef(false)
/**
 * Uncommitted group name.
 */
const newGroup = shallowRef('')
/**
 * Edit a detached copy so cancelling never mutates the grid.
 */
const draft = shallowRef<Meme>()
/**
 * Editable image title.
 */
const name = shallowRef('')
/**
 * Comma-separated search labels.
 */
const tags = shallowRef('')
/**
 * Alternative names edited separately from category tags.
 */
const aliases = shallowRef('')
/**
 * Selected group names for the draft.
 */
const memberships = shallowRef<string[]>([])
/**
 * Whether deletion requires a second confirmation.
 */
const isRemoving = shallowRef(false)

/**
 * Display the combined size of originals and previews.
 */
const total = computed(() =>
  items.value.reduce((sum, item) => sum + item.bytes, 0),
)
/**
 * Filtering never loads original files.
 */
const matches = computed(() => {
  const selected = group.value

  return searchMemes(
    items.value.filter(
      item =>
        selected === undefined
        || (selected ? item.groups.includes(selected) : !item.groups.length),
    ),
    query.value,
  )
})

/**
 * Include both virtual groups before the editable directory.
 */
const filters = computed(() => [undefined, '', ...groups.value])

/**
 * Localized library controls and file results.
 */
const { t } = i18n
/**
 * Directory operations in display order.
 */
const GROUP_ACTIONS = ['up', 'down', 'remove'] as const
/**
 * Icons keyed by the corresponding edit operation.
 */
const GROUP_ACTION_ICONS = { up: ArrowUp, down: ArrowDown, remove: Trash2 }

/**
 * Keep other settings tabs up to date when they regain focus.
 */
async function refresh() {
  try {
    const data = await readLibrary()

    items.value = data.items
    groups.value = data.groups

    if (group.value && !data.groups.includes(group.value)) {
      group.value = undefined
    }
  } catch {
    libraryError.value = t('memes.failed')
  }
}

/**
 * Convert storage failures into actionable localized feedback.
 * @param cause - Failed canvas or IndexedDB operation.
 */
function failure(cause: unknown) {
  return t(
    cause instanceof DOMException && cause.name === 'QuotaExceededError'
      ? 'memes.quota'
      : 'memes.failed',
  )
}

/**
 * Apply a change and reload only after the transaction completes.
 * @param operation - One edit or import batch.
 */
async function commit(operation: () => Promise<void>) {
  if (isBusy.value) {
    return
  }

  isBusy.value = true
  libraryError.value = ''

  try {
    await operation()
    await refresh()
  } catch (error_) {
    libraryError.value = failure(error_)
  } finally {
    isBusy.value = false
  }
}

/**
 * Copy the browser file list synchronously before the originating event expires.
 * @param files - Picker, clipboard or drop selection.
 */
async function importFiles(files?: FileList | null) {
  if (!files?.length || isBusy.value || draft.value) {
    return
  }

  const batch = Array.from(files)

  if (pickerRef.value) {
    pickerRef.value.value = ''
  }

  await commit(async () => {
    const report: string[] = []

    for (const file of batch) {
      progress.value = `${report.length + 1} / ${batch.length}`

      try {
        const result = await importImage(file)

        report.push(`${file.name} · ${t(`memes.${result}`)}`)
      } catch (error_) {
        report.push(`${file.name} · ${failure(error_)}`)
      }
    }

    progress.value = ''
    results.value = report
    group.value = undefined
    query.value = ''
  })
}

/**
 * Create a unique group without affecting existing memberships.
 */
function createGroup() {
  const value = newGroup.value.trim()

  if (!value || groups.value.includes(value)) {
    return
  }

  return commit(async () => {
    await editGroup(value, 'add')
    newGroup.value = ''
  })
}

/**
 * Open the original and prepare editable metadata.
 * @param item - Current grid entry.
 */
function edit(item: Meme) {
  name.value = item.name
  aliases.value = item.aliases?.join(', ') ?? ''
  tags.value = item.tags.join(', ')
  memberships.value = item.groups.slice()
  isRemoving.value = false
  draft.value = item
}

/**
 * Toggle membership without writing until Save.
 * @param value - Existing group name.
 */
function toggleGroup(value: string) {
  const current = memberships.value

  memberships.value = current.includes(value)
    ? current.filter(entry => entry !== value)
    : [...current, value]
}

/**
 * Save the edited title, normalized tags and group memberships.
 */
function save() {
  const item = draft.value

  if (!item || !name.value.trim()) {
    return
  }

  return commit(async () => {
    await updateMeme(item.hash, {
      name: name.value.trim(),
      aliases: [
        ...new Set(
          aliases.value
            .split(/[,，、]/)
            .map(value => value.trim())
            .filter(Boolean),
        ),
      ],
      tags: [
        ...new Set(
          tags.value
            .split(/[,，、]/)
            .map(tag => tag.trim())
            .filter(Boolean),
        ),
      ],
      groups: memberships.value,
    })
    draft.value = undefined
  })
}

/**
 * Delete only the currently displayed original and its preview.
 */
function remove() {
  const item = draft.value

  if (!item) {
    return
  }

  return commit(async () => {
    await deleteMeme(item.hash)
    draft.value = undefined
  })
}

/**
 * Disable reordering beyond either end of the directory.
 * @param action - Directory operation.
 * @param index - Current position.
 */
function isUnavailable(action: string, index: number) {
  return (
    isBusy.value
    || (action === 'up' && !index)
    || (action === 'down' && index === groups.value.length - 1)
  )
}

/**
 * Apply one operation to the selected directory entry.
 * @param entry - Exact group name.
 * @param action - Requested edit.
 */
function changeGroup(entry: string, action: (typeof GROUP_ACTIONS)[number]) {
  return commit(() => editGroup(entry, action))
}

/**
 * Toggle the pin without changing editable metadata.
 * @param item - Target card.
 */
function togglePin(item: Meme) {
  return commit(() => updateMeme(item.hash, { pinned: !item.pinned }))
}

/**
 * Import files only while the library is visible and no editor is open.
 * @param event - Browser clipboard event.
 */
function pasteImages(event: ClipboardEvent) {
  const files = event.clipboardData?.files

  if (!files?.length || draft.value || isBusy.value) {
    return
  }

  event.preventDefault()

  return importFiles(files)
}

watch([group, query], () => {
  limit.value = 40
})

onMounted(async () => {
  await refresh()

  if (props.initialHash) {
    const item = items.value.find(entry => entry.hash === props.initialHash)

    if (item) {
      edit(item)
    } else {
      libraryError.value = t('memes.failed')
    }
  }
})
</script>

<template>
  <section
    @dragover.prevent
    @drop.prevent="importFiles($event.dataTransfer?.files)"
    class="grid min-w-0 gap-4 text-sm"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-xl font-semibold">{{ t('memes.title') }}</h2>
      <span class="text-muted-foreground tabular-nums"
        >{{ t('memes.count', [String(items.length)]) }} ·
        {{ formatBytes(total) }}</span
      >
    </div>
    <div
      class="flex flex-wrap items-center gap-3 rounded-xl border border-dashed bg-muted/30 p-4"
    >
      <Images class="size-6 text-muted-foreground" />
      <div class="min-w-40 flex-1">
        <p class="font-medium">{{ t('memes.drop') }}</p>
        <p class="text-xs text-muted-foreground">{{ t('memes.hint') }}</p>
      </div>
      <input
        @change="importFiles(pickerRef?.files)"
        ref="pickerRef"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        multiple
      />
      <Button
        @click="pickerRef?.click()"
        :disabled="isBusy"
        ><Plus />{{ progress || t('memes.importImage') }}</Button
      >
    </div>
    <MemePack @saved="refresh" />
    <MemeBackup
      @restored="refresh"
      :busy="isBusy"
      :group
    />
    <details
      v-if="results.length"
      class="rounded-lg border px-3 py-2"
    >
      <summary class="cursor-pointer">
        {{ t('memes.report') }} · {{ results.length }}
      </summary>
      <ul class="mt-2 max-h-40 overflow-auto text-xs/6 wrap-anywhere">
        <li
          v-for="(result, index) in results"
          :key="index"
        >
          {{ result }}
        </li>
      </ul>
    </details>
    <p
      v-if="libraryError && !draft"
      role="alert"
      class="text-destructive"
    >
      {{ libraryError }}
    </p>
    <div class="flex flex-wrap gap-2">
      <div class="relative min-w-36 flex-1">
        <Search
          class="absolute left-3 top-2.5 size-4 text-muted-foreground"
        /><Input
          v-model="query"
          :placeholder="t('memes.search')"
          :aria-label="t('memes.search')"
          type="search"
          class="pl-9"
        />
      </div>
      <Button
        @click="isManaging = !isManaging"
        :aria-expanded="isManaging"
        variant="outline"
        ><FolderCog />{{ t('memes.groups') }}</Button
      >
    </div>
    <div
      v-if="isManaging"
      class="grid min-w-0 gap-2 rounded-xl border p-3"
    >
      <form
        @submit.prevent="createGroup"
        class="flex gap-2"
      >
        <Input
          v-model="newGroup"
          :aria-label="t('memes.newGroup')"
          :placeholder="t('memes.newGroup')"
          :maxlength="MAX_GROUP_NAME_LENGTH"
        /><Button
          :disabled="
            isBusy || !newGroup.trim() || groups.includes(newGroup.trim())
          "
          type="submit"
          >{{ t('memes.create') }}</Button
        >
      </form>
      <p class="text-xs text-muted-foreground">{{ t('memes.keep') }}</p>
      <div
        v-for="(entry, index) in groups"
        :key="entry"
        class="flex items-center gap-1"
      >
        <span class="flex-1 truncate">{{ entry }}</span>
        <Button
          @click="changeGroup(entry, action)"
          v-for="action in GROUP_ACTIONS"
          :key="action"
          :aria-label="`${t(`memes.${action}`)} ${entry}`"
          :disabled="isUnavailable(action, index)"
          variant="ghost"
          size="icon-sm"
          ><component :is="GROUP_ACTION_ICONS[action]"
        /></Button>
      </div>
    </div>
    <div class="flex flex-wrap gap-1">
      <Button
        @click="group = entry"
        v-for="entry in filters"
        :key="entry"
        :variant="group === entry ? 'secondary' : 'ghost'"
        :aria-pressed="group === entry"
        size="sm"
        class="max-w-full"
        ><span class="truncate">{{
          entry === undefined ? t('memes.all') : entry || t('memes.ungrouped')
        }}</span></Button
      >
    </div>
    <div
      v-if="matches.length"
      class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
    >
      <div
        v-for="item in matches.slice(0, limit)"
        :key="item.hash"
        class="relative min-w-0 overflow-hidden rounded-xl border hover:border-primary"
      >
        <button
          @click="edit(item)"
          :disabled="isBusy"
          type="button"
          class="grid w-full gap-2 p-2 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
        >
          <span
            class="relative grid aspect-square w-full grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-lg bg-muted/40"
            ><MemeImage
              :hash="item.hash"
              :name="item.name" /><GifBadge v-if="item.gifFrames"
          /></span>
          <span class="truncate font-medium">{{ item.name }}</span>
        </button>
        <Button
          @click="togglePin(item)"
          :variant="item.pinned ? 'default' : 'outline'"
          :aria-pressed="item.pinned"
          :aria-label="`${t('memes.pin')} ${item.name}`"
          :disabled="isBusy"
          size="icon-sm"
          class="absolute top-3 right-3 shadow-sm"
          ><Pin
        /></Button>
      </div>
    </div>
    <p
      v-else
      class="py-10 text-center text-muted-foreground"
    >
      {{ items.length ? t('memes.noMatch') : t('memes.empty') }}
    </p>
    <Button
      @click="limit += 40"
      v-if="matches.length > limit"
      variant="outline"
      >{{ t('memes.more') }}</Button
    >
    <p class="text-xs/5 text-muted-foreground">
      {{ t('memes.local') }}
    </p>
    <Dialog
      @update:open="!$event && !isBusy && (draft = undefined)"
      :open="!!draft"
    >
      <DialogContent
        v-if="draft"
        class="max-h-[90dvh] overflow-y-auto"
      >
        <DialogTitle>{{ t('memes.edit') }}</DialogTitle>
        <DialogDescription
          >{{ draft.width }} × {{ draft.height }} ·
          {{ formatBytes(draft.bytes) }}</DialogDescription
        >
        <a
          v-if="draft.postId"
          :href="`https://x.com/i/status/${draft.postId}`"
          target="_blank"
          rel="noopener noreferrer"
          class="text-sm text-primary underline"
          >{{ t('memes.source') }}</a
        >
        <div
          class="grid h-44 grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-lg bg-muted/40"
        >
          <MemeImage
            :key="draft.hash"
            :hash="draft.hash"
            :name="draft.name"
            :gif-frames="draft.gifFrames"
            full
          />
        </div>
        <form
          @submit.prevent="save"
          class="grid min-w-0 gap-4 text-sm"
        >
          <label class="grid gap-1.5"
            >{{ t('memes.name')
            }}<Input
              v-model="name"
              :maxlength="MAX_MEME_NAME_LENGTH"
              required
          /></label>
          <label class="grid gap-1.5"
            >{{ t('memes.tags')
            }}<Input
              v-model="tags"
              :maxlength="MAX_TERM_LENGTH"
          /></label>
          <label class="grid gap-1.5"
            >{{ t('memes.aliases')
            }}<Input
              v-model="aliases"
              :maxlength="MAX_TERM_LENGTH"
          /></label>
          <div
            v-if="groups.length"
            class="flex flex-wrap gap-2"
          >
            <Button
              @click="toggleGroup(entry)"
              v-for="entry in groups"
              :key="entry"
              :variant="memberships.includes(entry) ? 'default' : 'outline'"
              :aria-pressed="memberships.includes(entry)"
              type="button"
              size="sm"
              class="max-w-full"
              ><span class="truncate">{{ entry }}</span></Button
            >
          </div>
          <p
            v-if="libraryError"
            role="alert"
            class="text-destructive"
          >
            {{ libraryError }}
          </p>
          <div class="flex flex-wrap justify-between gap-2">
            <Button
              @click="remove"
              v-if="isRemoving"
              :disabled="isBusy"
              type="button"
              variant="destructive"
              >{{ t('memes.confirm') }}</Button
            >
            <Button
              @click="isRemoving = true"
              v-else
              type="button"
              variant="ghost"
              class="text-destructive"
              ><Trash2 />{{ t('memes.remove') }}</Button
            >
            <Button
              :disabled="isBusy || !name.trim()"
              type="submit"
              >{{ t('memes.save') }}</Button
            >
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
