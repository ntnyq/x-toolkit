<script lang="ts" setup>
import {
  Eye,
  EyeOff,
  GripVertical,
  Keyboard,
  Pin,
  RotateCcw,
  Search,
  X,
} from '@lucide/vue'
import { i18n } from '#i18n'
import EmptyState from '~/components/shared/EmptyState.vue'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Input } from '~/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '~/components/ui/input-group'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { PREFERENCE_HASHES } from '~/features/preferences/constants/sections'
import { activeLocale } from '~/utils/language'
import { usePinnedCommands } from '../composables/usePinnedCommands'
import { useShortcutRecorder } from '../composables/useShortcutRecorder'
import { COMMAND_ALIASES, COMMAND_LABELS } from '../constants/catalog'
import { COMMAND_CATEGORIES } from '../constants/categories'
import {
  BINDABLE_COMMANDS,
  COMMON_COMMAND_IDS,
  DEFAULT_SHORTCUT,
  PALETTE_COMMAND_ID,
} from '../constants/shortcuts'
import { getCommandCategory } from '../utils/bindings'
import {
  findCommandMatch,
  getCommandIndex,
  normalizeQuery,
} from '../utils/search'
import { getCommandKey, getPartner, getToggleTitle } from '../utils/toggles'
import CommandBackup from './CommandBackup.vue'
import CommandUsage from './CommandUsage.vue'
import ShortcutInput from './ShortcutInput.vue'

/**
 * Live binding shared with content scripts.
 */
const {
  bindings,
  shortcut,
  isEnabled,
  isReady,
  hasError,
  save,
  owner,
  errorId,
  shortcutError,
  resetError,
  handleRecord,
  assign,
} = useShortcutRecorder()

/**
 * Share the saved order and visibility with content scripts.
 */
const {
  pinnedIds,
  hiddenIds,
  canReset,
  isSaving,
  hasPinError,
  aliases,
  togglePin,
  toggleHidden,
  reorder,
  resetOrder,
} = usePinnedCommands()

/**
 * Category filters never change the saved order in the pinned view.
 */
const category = shallowRef<string>('')

/**
 * Search by translated title, alias, stable ID or existing key combination.
 */
const filter = shallowRef('')
/**
 * Choose a management view independently of the current search.
 */
const view = shallowRef(
  location.hash === PREFERENCE_HASHES.hiddenCommands ? 'hidden' : 'all',
)
/**
 * Only drags started on a local handle can change the order.
 */
const draggedId = shallowRef('')
/**
 * Destination highlighted while the pointer is over a pinned row.
 */
const targetId = shallowRef('')

/**
 * Show the palette binding error separately from individual recorders.
 */
const paletteError = computed(() => !errorId.value && shortcutError.value)

/**
 * Preserve separate recorders only for existing two-key directional assignments.
 */
const catalog = computed(() =>
  BINDABLE_COMMANDS.filter(
    ({ id }) => getCommandKey(id) === id || bindings.value[id],
  ),
)

/**
 * Counts include unavailable actions so they can be managed on any page.
 */
const views = computed(() => [
  {
    id: 'all',
    title: i18n.t('commandPalette.allCommands'),
    count: catalog.value.length,
  },
  {
    id: 'pinned',
    title: i18n.t('commandPalette.pinned'),
    count: pinnedIds.value?.length ?? 0,
  },
  {
    id: 'bound',
    title: i18n.t('commandPalette.onlyBound'),
    count: Object.keys(bindings.value).length,
  },
  {
    id: 'hidden',
    title: i18n.t('commandPalette.hidden'),
    count: hiddenIds.value.length,
  },
])

/**
 * Place common actions first, followed by the remaining localized titles.
 */
const commands = computed(() => {
  const query = view.value === 'pinned' ? '' : normalizeQuery(filter.value)
  const tokens = filter.value.trim().split(/\s+/).map(normalizeQuery)
  const syllables = getCommandIndex(activeLocale.value)

  return catalog.value
    .map(({ id, label, isSettings }) => {
      const partner = getPartner(id)
      const dual = partner && bindings.value[partner] && bindings.value[id]
      const title = dual ? i18n.t(label) : (getToggleTitle(id) ?? i18n.t(label))
      const terms = [
        id,
        bindings.value[id] ?? '',
        ...(aliases.value[getCommandKey(id)] ?? []),
        ...(COMMAND_ALIASES[id] ?? []),
        ...(partner && !dual
          ? [
              partner,
              i18n.t(label),
              i18n.t(COMMAND_LABELS[partner]),
              ...(COMMAND_ALIASES[partner] ?? []),
            ]
          : []),
      ]
      const index = COMMON_COMMAND_IDS.indexOf(id)

      return {
        id,
        title,
        category: getCommandCategory(id),
        isSettings,
        pinIndex: pinnedIds.value?.indexOf(id) ?? -1,
        isHidden: hiddenIds.value.includes(id),
        match: findCommandMatch(
          title,
          query,
          tokens,
          terms,
          syllables,
          isSettings ? i18n.t('common.settings') : '',
        ),
        order: index === -1 ? COMMON_COMMAND_IDS.length : index,
      }
    })
    .filter(item => {
      if (view.value === 'pinned') {
        return item.pinIndex >= 0
      }

      return (
        item.match
        && (!category.value || item.category === category.value)
        && (view.value !== 'bound' || bindings.value[item.id])
        && (view.value !== 'hidden' || item.isHidden)
      )
    })
    .sort((a, b) =>
      view.value === 'pinned'
        ? a.pinIndex - b.pinIndex
        : (a.match?.rank ?? 0) - (b.match?.rank ?? 0)
          || a.order - b.order
          || a.title.localeCompare(b.title),
    )
})

/**
 * Offer a path back to all commands only when the hidden list itself is empty.
 */
const isHiddenListEmpty = computed(
  () =>
    view.value === 'hidden'
    && !hiddenIds.value.length
    && !filter.value
    && !category.value,
)

/**
 * Distinguish empty pin and hidden lists from an unsuccessful search.
 */
const emptyMessage = computed(() => {
  if (view.value === 'pinned') {
    return i18n.t('commandPalette.noPins')
  }

  return isHiddenListEmpty.value
    ? i18n.t('commandPalette.noHidden')
    : i18n.t('commandPalette.empty')
})

/**
 * Existing sections that manage their own keyboard actions.
 */
const RELATED_SECTIONS = ['player', 'ai'] as const

/**
 * Select a management tab and clear the previous view's search.
 * @param id - Identifier of the selected view.
 */
function selectView(id: string) {
  resetError()
  category.value = ''
  view.value = id
  filter.value = ''
}

/**
 * Allow a drop only for a drag started by this list.
 * @param event - Native drag over a command row.
 * @param id - Command under the pointer.
 */
function handleDragOver(event: DragEvent, id: string) {
  if (draggedId.value) {
    event.preventDefault()
    targetId.value = id
  }
}

/**
 * Start a native drag using the whole command row as the preview.
 * @param event - Drag initiated on the grip.
 * @param id - Source command identifier.
 */
function handleDragStart(event: DragEvent, id: string) {
  if (!event.dataTransfer || isSaving.value) {
    event.preventDefault()

    return
  }

  draggedId.value = id
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', id)
  const row = (event.currentTarget as HTMLElement).closest('[data-command-row]')

  if (row) {
    event.dataTransfer.setDragImage(row, 20, 20)
  }
}

/**
 * Discard drag state on both cancellation and successful drops.
 */
function resetDrag() {
  draggedId.value = ''
  targetId.value = ''
}

/**
 * Accept only an internal drag over a different pinned command.
 * @param target - Destination command identifier.
 */
function dropPin(target: string) {
  if (
    view.value === 'pinned'
    && draggedId.value
    && draggedId.value !== target
  ) {
    reorder(draggedId.value, target)
  }

  resetDrag()
}

/**
 * Keep focus on the moved handle so consecutive arrow presses work.
 * @param event - Vertical arrow on a pin handle.
 * @param index - Current position in the displayed pin list.
 */
async function handleReorderKeydown(event: KeyboardEvent, index: number) {
  const handle = event.currentTarget as HTMLElement
  const id = commands.value[index]?.id
  const target = commands.value[index + (event.key === 'ArrowUp' ? -1 : 1)]?.id

  if (id && target && !isSaving.value) {
    await reorder(id, target)
    await nextTick()
    handle.focus()
  }
}

/**
 * Reveal the owning input even when the current filters exclude it.
 */
async function locateOwner() {
  const id = owner.value

  if (!id) {
    return
  }

  selectView('all')
  await nextTick()

  const input = document.querySelector<HTMLInputElement>(
    id === PALETTE_COMMAND_ID ? '#command-shortcut' : `#binding-${id}`,
  )

  input?.scrollIntoView({ block: 'center' })
  input?.focus({ preventScroll: true })
}
</script>

<template>
  <section class="space-y-4">
    <h2 class="text-xl font-semibold">
      {{ i18n.t('commandPalette.shortcuts') }}
    </h2>
    <Card class="gap-4 p-5">
      <Label class="flex items-center justify-between gap-4"
        >{{ i18n.t('commandPalette.enabled')
        }}<Switch
          @update:model-value="save"
          :model-value="isEnabled"
          :disabled="!isReady"
      /></Label>
      <ShortcutInput
        @record="handleRecord"
        @reset="assign(DEFAULT_SHORTCUT)"
        :shortcut="shortcut ?? ''"
        :is-ready
        :is-enabled="!!isEnabled"
      />
      <p class="text-sm text-muted-foreground">
        {{ i18n.t('commandPalette.hint') }}
      </p>
      <p
        v-if="paletteError || hasError"
        role="alert"
        class="text-sm text-destructive"
      >
        {{ paletteError || i18n.t('settings.saveFailed') }}
        <Button
          @click="locateOwner"
          v-if="paletteError && owner"
          size="sm"
          variant="link"
          >{{ i18n.t('commandPalette.locate') }}</Button
        >
      </p>
    </Card>
    <CommandBackup />
    <CommandUsage />
    <Card class="gap-4 p-5">
      <div class="space-y-1.5">
        <h3 class="flex items-center gap-2 font-semibold">
          <Keyboard class="size-4" />
          {{ i18n.t('commandPalette.bindings') }}
        </h3>
        <p class="text-sm text-muted-foreground">
          {{ i18n.t('commandPalette.bindingsHint') }}
        </p>
      </div>
      <ToggleGroup
        @update:model-value="selectView"
        :model-value="view"
        :aria-label="i18n.t('commandPalette.bindings')"
        class="grid grid-cols-2 sm:grid-cols-4"
        ><ToggleGroupItem
          v-for="tab in views"
          :key="tab.id"
          :value="tab.id"
          :data-view="tab.id"
          class="min-h-8 h-auto gap-1.5 px-1 whitespace-normal"
        >
          {{ tab.title
          }}<span class="text-xs tabular-nums text-muted-foreground">{{
            tab.count
          }}</span>
        </ToggleGroupItem>
      </ToggleGroup>
      <div
        v-if="view === 'pinned'"
        class="flex flex-wrap items-center gap-2"
      >
        <p class="min-w-40 flex-1 text-sm text-muted-foreground">
          {{ i18n.t('commandPalette.orderHint') }}
        </p>
        <Button
          @click="resetOrder"
          :disabled="!canReset || isSaving"
          variant="outline"
          size="sm"
          ><RotateCcw />{{ i18n.t('theme.resetOrder') }}</Button
        >
      </div>
      <div
        v-else
        class="space-y-2"
      >
        <p class="text-sm text-muted-foreground">
          {{ i18n.t('commandPalette.hiddenHint') }}
        </p>
        <ToggleGroup
          v-model="category"
          :aria-label="i18n.t('commandPalette.categoryAll')"
          class="bg-transparent p-0"
          wrap
          ><ToggleGroupItem
            value=""
            class="h-7 px-2 text-xs text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
            >{{ i18n.t('commandPalette.categoryAll') }}</ToggleGroupItem
          >
          <ToggleGroupItem
            v-for="key in COMMAND_CATEGORIES"
            :key
            :value="key"
            :data-category="key"
            class="h-7 px-2 text-xs text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
            >{{ i18n.t(key) }}</ToggleGroupItem
          >
        </ToggleGroup>
        <InputGroup class="min-w-0 flex-1">
          <InputGroupAddon><Search /></InputGroupAddon
          ><InputGroupInput
            v-model="filter"
            :aria-label="i18n.t('commandPalette.search')"
            :placeholder="i18n.t('commandPalette.search')"
            type="search"
          />
        </InputGroup>
      </div>
      <p
        v-if="hasPinError"
        role="alert"
        class="text-sm text-destructive"
      >
        {{ i18n.t('settings.saveFailed') }}
      </p>
      <div
        class="max-h-75 divide-y overflow-y-auto overscroll-contain rounded-lg border"
      >
        <EmptyState
          v-if="isHiddenListEmpty"
          :title="emptyMessage"
          :description="i18n.t('commandPalette.restoreHint')"
          icon="keyboard"
          ><Button
            @click="selectView('all')"
            variant="outline"
            >{{ i18n.t('commandPalette.viewAll') }}</Button
          ></EmptyState
        >
        <p
          v-else-if="!commands.length"
          class="p-4 text-center text-sm text-muted-foreground"
        >
          {{ emptyMessage }}
        </p>
        <div
          @dragover="handleDragOver($event, item.id)"
          @drop.prevent="dropPin(item.id)"
          v-for="(item, index) in commands"
          :key="item.id"
          :data-command-row="item.id"
          :class="{
            'bg-accent': targetId === item.id && draggedId !== item.id,
            'opacity-50': draggedId === item.id,
          }"
          class="p-2 sm:px-3"
        >
          <div
            class="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-1 sm:flex sm:gap-2"
          >
            <Button
              @dragstart="handleDragStart($event, item.id)"
              @dragend="resetDrag"
              @keydown.up.down.prevent="handleReorderKeydown($event, index)"
              v-if="view === 'pinned'"
              :draggable="!isSaving"
              :aria-label="
                i18n.t('theme.moveSection', [
                  item.title,
                  index + 1,
                  commands.length,
                ])
              "
              variant="ghost"
              size="icon-sm"
              class="row-span-2 cursor-grab text-muted-foreground active:cursor-grabbing"
              ><GripVertical
            /></Button>
            <Label
              :for="`binding-${item.id}`"
              :class="{ 'text-muted-foreground': item.isHidden }"
              class="col-start-2 min-w-0 flex-1 flex-wrap gap-1 leading-5 wrap-anywhere"
            >
              {{ item.title }}
              <span
                v-if="item.isSettings"
                class="text-xs font-normal text-muted-foreground"
                >{{ i18n.t('common.settings') }}</span
              >
            </Label>
            <div
              class="relative col-start-2 row-start-2 w-full max-w-32 shrink-0 sm:w-32"
            >
              <Input
                @keydown="handleRecord($event, item.id)"
                :model-value="bindings[item.id] ?? ''"
                :disabled="!isReady || !isEnabled"
                :aria-invalid="!!shortcutError && errorId === item.id"
                :placeholder="i18n.t('commandPalette.assign')"
                :class="{ 'pr-6': bindings[item.id] }"
                :id="`binding-${item.id}`"
                class="h-8 w-full cursor-pointer px-1 text-center text-xs font-medium md:text-xs"
                readonly
              />
              <Button
                @click="assign('', item.id)"
                v-if="bindings[item.id]"
                :aria-label="`${i18n.t('commandPalette.clearBinding')} · ${item.title}`"
                :title="i18n.t('commandPalette.clearBinding')"
                :disabled="!isReady || !bindings[item.id]"
                class="absolute top-1/2 right-0.5 -translate-y-1/2"
                size="icon-xs"
                variant="ghost"
                ><X
              /></Button>
            </div>
            <Button
              @click="togglePin(item.id)"
              v-if="getCommandKey(item.id) === item.id"
              :aria-label="`${i18n.t(
                item.pinIndex >= 0
                  ? 'commandPalette.unpin'
                  : 'commandPalette.pin',
              )} · ${item.title}`"
              :title="
                i18n.t(
                  item.pinIndex >= 0
                    ? 'commandPalette.unpin'
                    : 'commandPalette.pin',
                )
              "
              :aria-pressed="item.pinIndex >= 0"
              :disabled="!pinnedIds || isSaving"
              size="icon-sm"
              variant="ghost"
              class="col-start-3 row-span-2 row-start-1 text-muted-foreground aria-pressed:text-primary"
              ><Pin :class="{ 'fill-current': item.pinIndex >= 0 }"
            /></Button>
            <Button
              @click="toggleHidden(item.id)"
              v-if="getCommandKey(item.id) === item.id"
              :aria-label="`${i18n.t(
                item.isHidden
                  ? 'commandPalette.showCommand'
                  : 'commandPalette.hideCommand',
              )} · ${item.title}`"
              :title="
                i18n.t(
                  item.isHidden
                    ? 'commandPalette.showCommand'
                    : 'commandPalette.hideCommand',
                )
              "
              :disabled="!pinnedIds || isSaving"
              size="icon-sm"
              variant="ghost"
              class="col-start-4 row-span-2 row-start-1 text-muted-foreground"
              ><EyeOff v-if="item.isHidden" /><Eye v-else
            /></Button>
          </div>
          <p
            v-if="errorId === item.id && shortcutError"
            role="alert"
            class="mt-1 text-right text-xs text-destructive"
          >
            {{ shortcutError }}
            <Button
              @click="locateOwner"
              v-if="owner"
              size="sm"
              variant="link"
              class="h-auto px-1 py-0 text-xs"
              >{{ i18n.t('commandPalette.locate') }}</Button
            >
          </p>
        </div>
      </div>
    </Card>
    <div class="flex flex-wrap gap-2">
      <Button
        v-for="section in RELATED_SECTIONS"
        :key="section"
        variant="outline"
        as-child
        ><a :href="`#${section}`"
          >{{ i18n.t(section === 'ai' ? 'ai.title' : 'player.title') }} →</a
        ></Button
      >
    </div>
  </section>
</template>
