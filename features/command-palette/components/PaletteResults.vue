<script lang="ts" setup>
import { ArrowRight, Ellipsis, Info, Keyboard, Pin, SearchX } from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { CommandGroup, CommandItem, CommandList } from '~/components/ui/command'
import { Kbd } from '~/components/ui/kbd'
import { canKeepOpen } from '../utils/commands'
import { getMatchLabel } from '../utils/discovery'
import { getBindingKey } from '../utils/toggles'
import type { PaletteResult } from '../types'

/**
 * Render the same result snapshot used for keyboard navigation.
 */
defineProps<{
  /**
   * ID connected to the palette input.
   */
  listId: string
  /**
   * Matching commands and fallback suggestions.
   */
  palette: PaletteResult
  /**
   * Disabled rows grouped by shared prerequisite.
   */
  unavailableGroups: [string, PaletteResult['unavailable']][]
  /**
   * Current shortcut labels by command key.
   */
  bindings: Record<string, string>
  /**
   * Display the entire catalog after a failed search.
   */
  isBrowsing: boolean
  /**
   * Prevent editing a running command.
   */
  isRunning: boolean
  /**
   * Disable pins while a write is pending.
   */
  isSaving: boolean
  /**
   * Offer a link to hidden commands without exposing their labels.
   */
  hasHiddenCommands: boolean
}>()

/**
 * Forward the original activation event so the owner can validate user gestures.
 */
const emit = defineEmits<{
  changeSearch: [text: string, browse?: boolean]
  openActions: [id: string]
  editShortcut: [id: string]
  pinRow: [id: string]
  execute: [id: string, event: Event]
  manageHidden: []
}>()
</script>

<template>
  <CommandList
    :aria-label="i18n.t('commandPalette.title')"
    :aria-busy="isRunning"
    :id="listId"
    class="max-h-[min(56dvh,560px)] overscroll-contain"
  >
    <div
      v-if="isBrowsing"
      class="flex items-center justify-between border-b px-4 py-2 text-xs text-muted-foreground"
    >
      {{ i18n.t('commandPalette.allCommands') }}
      <Button
        @click="emit('changeSearch', '')"
        variant="ghost"
        size="sm"
        >{{ i18n.t('common.cancel') }}</Button
      >
    </div>
    <div
      v-if="!palette.groups.length && !palette.unavailable.length"
      class="flex flex-col items-center gap-2 px-4 py-5 text-center"
    >
      <SearchX class="size-6 text-muted-foreground" />
      <p class="text-sm font-medium">
        {{ i18n.t('commandPalette.empty') }}
      </p>
      <p class="text-xs text-muted-foreground">
        {{ i18n.t('commandPalette.noMatchHint') }}
      </p>
      <div
        v-if="palette.suggestions.length"
        :aria-label="i18n.t('commandPalette.suggestions')"
        class="mt-1 flex flex-wrap justify-center gap-2"
      >
        <Button
          @mousedown.prevent
          @click="
            emit(
              'changeSearch',
              palette.token ? `${palette.token} ${label}` : label,
            )
          "
          v-for="label in palette.suggestions"
          :key="label"
          variant="outline"
          size="sm"
          class="h-auto max-w-full whitespace-normal text-xs"
          >{{ label }}</Button
        >
      </div>
    </div>
    <CommandGroup
      v-for="group in palette.groups"
      :key="group.heading"
      :heading="group.heading"
      class="border-b p-1.5 last:border-0"
    >
      <div
        @contextmenu.prevent.stop="emit('openActions', item.id)"
        v-for="item in group.items"
        :key="item.id"
        class="group/row relative"
      >
        <CommandItem
          @select="emit('execute', item.id, $event.detail.originalEvent)"
          :value="item.id"
          :data-command-id="item.id"
          :aria-keyshortcuts="
            canKeepOpen(item.id)
              ? 'Shift+Enter F2 Shift+F10 Control+Enter Meta+Enter'
              : 'Shift+Enter F2 Shift+F10'
          "
          class="cursor-pointer gap-3 py-2 pr-27 pl-3 outline-none forced-colors:data-highlighted:outline-solid forced-colors:data-highlighted:outline-2 forced-colors:data-highlighted:-outline-offset-2 forced-colors:data-highlighted:outline-[Highlight] contrast-more:data-highlighted:ring-2 contrast-more:data-highlighted:ring-inset"
        >
          <component :is="item.icon" />
          <span
            v-if="item.isPinned"
            class="sr-only"
            >{{ i18n.t('commandPalette.pinned') }}</span
          >
          <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
            <span
              >{{ item.label.slice(0, item.start)
              }}<strong class="text-primary">{{
                item.label.slice(item.start, item.end)
              }}</strong>{{ item.label.slice(item.end) }}</span
            >
            <span
              v-if="item.hint"
              class="break-all text-xs text-muted-foreground"
              >{{ getMatchLabel(item.rank) }} · {{ item.hint }}</span
            >
            <span
              v-if="item.status"
              class="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
              >{{ item.status }}</span
            >
            <span
              v-if="item.target"
              class="break-all text-xs text-muted-foreground sm:ml-auto"
              >{{ item.target }}</span
            >
          </span>
          <span
            v-if="item.count"
            class="ml-auto rounded-md bg-muted px-2 text-xs tabular-nums"
            >{{ item.count }}</span
          >
          <span
            v-if="item.id.startsWith('settings-') && item.isSettings"
            class="ml-auto text-xs text-muted-foreground"
            >{{ i18n.t('common.settings') }}</span
          >
          <Kbd
            v-if="bindings[getBindingKey(item.id, bindings)]"
            :class="{ 'ml-auto': !item.count && !item.isSettings }"
            class="shrink-0"
            >{{ bindings[getBindingKey(item.id, bindings)] }}</Kbd
          >
        </CommandItem>
        <Button
          @mousedown.prevent
          @click.stop="$event.isTrusted && emit('editShortcut', item.id)"
          :aria-label="`${i18n.t('commandPalette.editBinding')} · ${item.label}`"
          :title="`${i18n.t('commandPalette.editBinding')} (F2)`"
          :disabled="isRunning"
          :data-edit-id="item.id"
          tabindex="-1"
          variant="ghost"
          size="icon-sm"
          class="absolute top-1/2 right-17 -translate-y-1/2 cursor-pointer text-muted-foreground opacity-0 group-hover/row:opacity-100 group-has-data-highlighted/row:opacity-100 hover:text-foreground pointer-coarse:opacity-100"
          ><Keyboard class="size-4"
        /></Button>
        <Button
          @mousedown.prevent
          @click.stop="emit('openActions', item.id)"
          :aria-label="`${i18n.t('common.more')} · ${item.label}`"
          :title="`${i18n.t('common.more')} (Shift + F10)`"
          :disabled="isRunning"
          :data-actions-id="item.id"
          tabindex="-1"
          variant="ghost"
          size="icon-sm"
          class="absolute top-1/2 right-9 -translate-y-1/2 cursor-pointer text-muted-foreground opacity-0 group-hover/row:opacity-100 group-has-data-highlighted/row:opacity-100 hover:text-foreground pointer-coarse:opacity-100"
          ><Ellipsis
        /></Button>
        <Button
          @mousedown.prevent
          @click.stop="$event.isTrusted && emit('pinRow', item.id)"
          :aria-label="`${i18n.t(
            item.isPinned ? 'commandPalette.unpin' : 'commandPalette.pin',
          )} · ${item.label}`"
          :title="`${i18n.t(
            item.isPinned ? 'commandPalette.unpin' : 'commandPalette.pin',
          )} (Shift + Enter)`"
          :aria-pressed="item.isPinned"
          :disabled="isSaving || isRunning"
          :data-pin-id="item.id"
          :class="{
            'opacity-0 group-hover/row:opacity-100 group-has-data-highlighted/row:opacity-100 pointer-coarse:opacity-100':
              !item.isPinned,
          }"
          tabindex="-1"
          variant="ghost"
          size="icon-sm"
          class="absolute top-1/2 right-1 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground aria-pressed:text-primary"
        >
          <Pin
            :class="{ 'fill-current': item.isPinned }"
            class="size-3.5"
          />
        </Button>
      </div>
    </CommandGroup>
    <div
      v-if="palette.unavailable.length"
      class="space-y-2 border-t px-4 py-3 text-sm first:border-0"
    >
      <p
        class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
      >
        <Info class="size-3.5" />{{ i18n.t('commandPalette.unavailable') }}
      </p>
      <div
        v-for="[reason, items] in unavailableGroups"
        :key="reason"
        aria-disabled="true"
        class="space-y-1 py-1"
      >
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="item in items"
            :key="item.key"
            :data-unavailable-id="item.key"
            class="rounded-sm bg-muted px-1.5 py-0.5 text-xs"
            >{{ item.title
            }}<span
              v-if="item.hint"
              class="ml-1 text-muted-foreground"
              >{{ getMatchLabel(item.rank) }} · {{ item.hint }}</span
            ></span
          >
        </div>
        <p class="text-xs text-muted-foreground">{{ reason }}</p>
      </div>
    </div>
    <div
      v-if="!palette.groups.length"
      class="flex flex-wrap justify-center gap-2 border-t p-2"
    >
      <Button
        @mousedown.prevent
        @click="emit('changeSearch', '', true)"
        v-if="!isBrowsing && palette.total"
        variant="ghost"
        size="sm"
        >{{ i18n.t('commandPalette.browse') }}<ArrowRight
      /></Button>
      <Button
        @click="emit('manageHidden')"
        v-if="hasHiddenCommands"
        variant="ghost"
        size="sm"
        >{{ i18n.t('commandPalette.manageHidden') }}</Button
      >
    </div>
  </CommandList>
</template>
