<script lang="ts" setup>
import { CircleCheck } from '@lucide/vue'
import { onClickOutside, useTimeoutFn } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import IconButton from '~/components/shared/IconButton.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Button } from '~/components/ui/button'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useSurfaceMode } from '~/composables/useSurfaceMode'
import { useTheme } from '~/composables/useTheme'
import { ArchiveButton } from '~/features/archive'
import { BookmarkButton } from '~/features/bookmarks'
import { ClearActivity, KeywordEditor } from '~/features/browsing'
import { BrowsingHistoryButton } from '~/features/browsing-history'
import { useCommandPalette } from '~/features/command-palette'
import { DownloadWorkspace } from '~/features/media-selection'
import { MemeToolbar, PhotoAction } from '~/features/memes'
import { NoteButton } from '~/features/notes'
import { findPlayerActions } from '~/features/player'
import { CardDialog } from '~/features/post-card'
import { ReaderDialog } from '~/features/reader'
import { ShareDialog } from '~/features/sharing'
import { AutomaticCheck, VisibilityButton } from '~/features/visibility'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import FloatingDownloadLauncher from './FloatingDownloadLauncher.vue'
import { usePageTheme } from './usePageTheme'
import type { CommandContext } from '~/features/command-palette'
import type { useCleanupPreferences } from '~/features/preferences'
import type { ShareLinks } from '~/features/sharing'
import type { VisibilitySnapshot } from '~/features/visibility'
import type { PageMediaSnapshot } from '~/types/video'
import type { CardSource } from './postCard'
import type { observeReader } from './reader'
import type { observeReading } from './reading'
import type { observeReplies } from './replies'

/**
 * State supplied by the content script that owns the floating download panel.
 */
interface Props {
  /**
   * Link formats and optional screenshot data from the post menu.
   */
  shareLinks?: ShareLinks & { card?: CardSource }
  /**
   * Active long post or thread in this page.
   */
  reader?: ReturnType<typeof observeReader>
  /**
   * Reply controls on detail pages.
   */
  replies?: ReturnType<typeof observeReplies>
  /**
   * Optional controls for the selected reading surfaces.
   */
  reading?: ReturnType<typeof observeReading>
  /**
   * Current location supplied by WXT navigation events.
   */
  pageUrl: string
  /**
   * Last account confirmed by the shared navigation observer.
   */
  viewerId?: string
  /**
   * Resolve the current signed-in account without accessing visit records.
   */
  getViewerId: () => string | undefined
  /**
   * Viewer with an enabled history preference on this route.
   */
  historyViewerId?: string
  /**
   * Whether the verified account has paused recording.
   */
  historyPaused?: boolean
  /**
   * Resolve the current detail post without retaining DOM nodes across routes.
   */
  getCurrentPost: () => CommandContext['post']
  /**
   * Current public reply composer, when unambiguous.
   */
  getReplyAction: () => CommandContext['reply']
  /**
   * Shared cleanup state and writer from the content script.
   */
  cleanup: ReturnType<typeof useCleanupPreferences>
  /**
   * Public profile handle on supported routes.
   */
  profile?: string
  /**
   * Read the current account only when a check starts.
   */
  getVisibility?: () => VisibilitySnapshot | null
  /**
   * Videos associated with posts on the current page.
   */
  snapshot: PageMediaSnapshot
  /**
   * Whether the floating download panel is visible.
   */
  isOpen: boolean
  /**
   * Post selected by an inline button, when a post filter is active.
   */
  selectedPostId?: string
  /**
   * Completed one-based media positions supplied only for a history handoff.
   */
  completedMedia?: number[]
}

/**
 * Current page snapshot and panel state supplied by the content script.
 */
const props = defineProps<Props>()

/**
 * Panel visibility, selection, and refresh requests sent to the content script.
 */
const emit = defineEmits<{
  /**
   * Clear the menu selection after dismissing either sharing dialog.
   */
  closeShare: []
  /**
   * Suspend reading scans while the modal hides the timeline from assistive technology.
   */
  paletteChange: [open: boolean]
  /**
   * Requests that the floating download panel be opened.
   */
  open: []
  /**
   * Requests that the floating download panel be closed.
   */
  close: []
  /**
   * Requests cached media and a fresh scan of page media.
   */
  refresh: []
  /**
   * Clears the post filter to display all captured page media.
   */
  showAll: []
}>()

/**
 * Color mode observed from the surrounding X page.
 */
const pageTheme = usePageTheme()
/**
 * Accent variables shared by the floating panel and its portalled descendants.
 */
const { themeStyle } = useTheme()
/**
 * Color mode commands share their preference with the rendered surfaces.
 */
const { mode, saveMode } = useSurfaceMode()

/**
 * Allow 2.4 seconds to read each result, restarting on repeated shortcuts.
 */
const { start: scheduleDismissal } = useTimeoutFn(clearCommandFeedback, 2400, {
  immediate: false,
})

/**
 * Panel surface used when moving focus into the open panel.
 */
const surfaceRef = useTemplateRef('surfaceRef')
/**
 * Select the requested tab after mounting or reopening the floating panel.
 */
const workspaceRef = useTemplateRef('workspaceRef')
/**
 * Close action that receives focus when the user opens the panel.
 */
const closeButtonRef = useTemplateRef('closeButtonRef')
/**
 * Fallback launcher action that receives focus after the panel closes.
 */
const toggleButtonRef = useTemplateRef('toggleButtonRef')
/**
 * Portal container inside the content script's shadow root.
 */
const overlayRef = useTemplateRef('overlayRef')

/**
 * Keep the last successful command visible across palette unmounts.
 */
const commandFeedback = shallowRef('')

/**
 * Localized feedback when the extension settings page cannot be opened.
 */
const settingsError = shallowRef('')

/**
 * Retain the task and results across panel toggles until the profile changes.
 */
const backgroundProfile = shallowRef('')
/**
 * Hide the mounted check without closing its connection.
 */
const isCheckOpen = shallowRef(false)

/**
 * Stable ID linking the panel to its controlling button.
 */
const panelId = useId()

provideOverlayTarget(overlayRef)

/**
 * Share keyboard ownership with the reader and active post dialogs.
 */
const { bindings, hasBindings, isPaletteOpen, closePalette, releaseFocus } =
  useCommandPalette({
    getPageUrl: () => props.pageUrl,
    runShortcut,
    isBlocked() {
      return !!(
        props.shareLinks
        || props.reader?.selected.value
        || props.replies?.selection.value
      )
    },
  })

/**
 * Preloaded only when direct shortcuts require synchronous user activation.
 */
const paletteRef = useTemplateRef<{
  execute: (id: string, event: KeyboardEvent) => void
}>('paletteRef')

/**
 * Freeze targets before the dialog moves focus away from the page.
 */
const photoActionRef = useTemplateRef<{
  getPhotoAction: () => CommandContext['collectPhoto']
}>('photoActionRef')

/**
 * Discard previous modal state after closing a palette with active bindings.
 */
const paletteVersion = shallowRef(0)

/**
 * Read the original player's current capabilities until dismissal.
 */
let readPlayer: ReturnType<typeof findPlayerActions>
/**
 * Photo selected by pointer or keyboard when the shortcut was pressed.
 */
let collectPhoto: CommandContext['collectPhoto']
/**
 * Verified reply editor for this invocation.
 */
let reply: CommandContext['reply']

/**
 * Load the palette on demand or when the first command shortcut is enabled.
 */
const CommandPalette = defineAsyncComponent(
  () => import('~/features/command-palette/components/CommandPalette.vue'),
)

/**
 * Remove expired results or results from the previous page.
 */
function clearCommandFeedback() {
  commandFeedback.value = ''
}

/**
 * Announce a result without moving focus back into the extension.
 * @param message - Localized completion message without clipboard contents.
 */
function showCommandFeedback(message: string) {
  commandFeedback.value = message
  scheduleDismissal()
}

/**
 * Leave keyboard input to the download workspace while it is open.
 * @param id - Validated command with a local assignment.
 * @param event - Trusted keydown delivered by the shared listener.
 */
function runShortcut(id: string, event: KeyboardEvent) {
  if (!props.isOpen) {
    paletteRef.value?.execute(id, event)
  }
}

/**
 * Recheck the signed-in identity when selecting an account-specific command.
 * @returns Only actions allowed by the active page and account.
 */
function getCommandContext(): CommandContext {
  // Track the observed ID even when opening the palette before sign-in.
  const viewerId = props.viewerId
  const hasViewer = !!viewerId && viewerId === props.getViewerId()

  const { cleanup, replies, reading } = props
  const loaded =
    hasViewer && reading?.isActive.value ? reading.getLoadedIds() : []
  const rules = cleanup.preferences.value
  const adsConfigured =
    rules.ads || rules.searchReplyAds || rules.promotedSuggestions
  const reviewing = cleanup.reviewUntil.value > Date.now()
  const hasHistory = hasViewer && viewerId === props.historyViewerId
  const isConfigured = Object.entries(cleanup.preferences.value).some(
    ([key, value]) => key !== 'enabled' && value,
  )

  return {
    post: props.getCurrentPost(),
    player: isPaletteOpen.value ? readPlayer?.() : findPlayerActions()?.(),
    collectPhoto: isPaletteOpen.value
      ? collectPhoto
      : photoActionRef.value?.getPhotoAction(),
    reply: isPaletteOpen.value ? reply : props.getReplyAction(),
    appearance: mode.value ? { mode: mode.value, save: saveMode } : undefined,
    reading:
      reading && loaded.length
        ? {
            count: loaded.length,
            revealed: reading.isRevealed.value,
            toggle: reading.toggle,
            async mark() {
              await reading.mark(loaded)

              if (reading.hasError.value) {
                throw new Error('Could not mark loaded posts')
              }
            },
          }
        : undefined,
    ads:
      adsConfigured || reviewing || cleanup.isObserving.value
        ? {
            reviewing,
            canReview:
              adsConfigured && rules.enabled && !cleanup.isObserving.value,
          }
        : undefined,
    releaseFocus,
    bookmarkViewer: hasViewer ? viewerId : undefined,
    historyViewer: hasHistory ? viewerId : undefined,
    historyPaused: props.historyPaused,
    replies: replies?.count.value
      ? {
          count: replies.count.value,
          revealed: replies.isRevealed.value,
          toggle: replies.toggle,
        }
      : undefined,
    cleanup: isConfigured
      ? {
          enabled: cleanup.preferences.value.enabled,
          async toggle() {
            await cleanup.save(['enabled', !cleanup.preferences.value.enabled])

            if (cleanup.hasError.value) {
              throw new Error('Could not update cleanup')
            }
          },
        }
      : undefined,
    profile: props.profile,
    canEditNote: hasViewer,
    hasHistory,
    count: props.snapshot.posts.reduce(
      (total, post) => total + post.media.length,
      0,
    ),
    /**
     * Apply an optional author filter after the download workspace mounts.
     * @param view - Workspace tab, defaulting to media.
     * @param author - Exact handle for a download history lookup.
     */
    openMedia(view, author) {
      releaseFocus()
      emit('open')
      nextTick(() => workspaceRef.value?.showView(view ?? 'videos', author))
    },
  }
}

/**
 * Reopen the same check after the user collapses the panel.
 */
function openBackgroundCheck() {
  backgroundProfile.value = props.profile ?? ''
  isCheckOpen.value = true
}

watch([() => props.pageUrl, isPaletteOpen], ([url, open], [previous]) => {
  if (open || url !== previous) {
    clearCommandFeedback()
  }
})

watch(isPaletteOpen, open => {
  readPlayer = open ? findPlayerActions() : undefined
  collectPhoto = open ? photoActionRef.value?.getPhotoAction() : undefined
  reply = open ? props.getReplyAction() : undefined

  if (!open) {
    paletteVersion.value++
  }

  emit('paletteChange', open)
})

watch(
  () => props.profile,
  () => {
    backgroundProfile.value = ''
    isCheckOpen.value = false
  },
)

// Include the launcher and portalled menus in the same outside-click boundary.
onClickOutside(surfaceRef, () => {
  if (props.isOpen) {
    emit('close')
  }
})

/**
 * Asks the background to open settings because content scripts lack openOptionsPage.
 */
async function openSettings() {
  settingsError.value = ''

  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: PREFERENCE_MESSAGES.openSettings,
    })

    if (!v.is(AcknowledgementSchema, response)) {
      settingsError.value = i18n.t('errors.actionFailed')
    }
  } catch {
    settingsError.value = i18n.t('errors.actionFailed')
  }
}

watch(
  () => props.isOpen,
  async value => {
    await nextTick()

    if (value) {
      closeButtonRef.value?.focus()
    } else {
      toggleButtonRef.value?.focus()
    }
  },
)
</script>

<template>
  <aside
    @keydown.esc.stop="emit('close')"
    ref="surfaceRef"
    :style="themeStyle"
    :data-xtk-theme="pageTheme"
    :aria-label="i18n.t('extension.name')"
    class="pointer-events-none fixed inset-0 z-2147483647 text-foreground font-sans"
  >
    <PhotoAction
      v-if="!isOpen && !browser.extension?.inIncognitoContext"
      ref="photoActionRef"
    />
    <MemeToolbar v-if="!isOpen && !browser.extension?.inIncognitoContext" />
    <div
      role="status"
      aria-live="polite"
      class="pointer-events-none absolute inset-x-4 bottom-8 flex justify-center"
    >
      <div
        v-if="commandFeedback"
        class="flex items-center gap-2 rounded-lg border bg-popover px-4 py-2.5 text-sm font-medium text-popover-foreground shadow-lg"
      >
        <CircleCheck
          class="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
        />
        {{ commandFeedback }}
      </div>
    </div>
    <CommandPalette
      @feedback="showCommandFeedback"
      @close="closePalette"
      @attention="isPaletteOpen = true"
      v-if="isPaletteOpen || hasBindings"
      ref="paletteRef"
      :key="`${pageUrl}:${paletteVersion}`"
      :open="isPaletteOpen"
      :bindings
      :get-context="getCommandContext"
    />
    <CardDialog
      @close="emit('closeShare')"
      v-if="shareLinks?.card"
      :source="shareLinks.card"
    />
    <ShareDialog
      @close="emit('closeShare')"
      v-else-if="shareLinks"
      :links="shareLinks"
    />
    <ReaderDialog
      v-if="reader?.selected.value"
      :reader
      :page-theme
    />
    <div
      @keydown.esc.stop="replies.dismiss"
      v-if="replies?.selection.value"
      class="pointer-events-auto absolute bottom-4 left-1/2 max-h-[90vh] w-96 max-w-[95vw] -translate-x-1/2 overflow-auto rounded-xl border bg-background p-4 text-sm shadow-lg"
    >
      <p class="mb-2 font-medium">{{ i18n.t('keywords.title') }}</p>
      <KeywordEditor
        @done="replies.dismiss"
        :key="replies.selection.value"
        :settings="replies.settings"
        :initial="replies.selection.value"
      />
    </div>
    <FloatingDownloadLauncher
      @toggle="isOpen ? emit('close') : emit('open')"
      ref="toggleButtonRef"
      :is-open
      :panel-id
    >
      <section
        v-if="isOpen"
        :aria-label="i18n.t('panel.options')"
        :id="panelId"
        class="animate-in fade-in zoom-in-95 duration-150 motion-reduce:animate-none xtk-panel-shadow max-h-[inherit] w-full flex flex-col overflow-hidden overscroll-contain border border-border rounded-2xl bg-background"
      >
        <SurfaceHeader :title="i18n.t('extension.name')">
          <NoteButton
            v-if="profile"
            :profile
          />
          <VisibilityButton v-if="profile" />
          <BookmarkButton />
          <BrowsingHistoryButton />
          <ArchiveButton
            v-if="profile"
            :profile
          />
          <IconButton
            @click="openSettings"
            :label="i18n.t('common.settings')"
            icon="settings"
          />
          <IconButton
            @click="emit('close')"
            ref="closeButtonRef"
            :label="i18n.t('panel.close')"
            icon="close"
          />
        </SurfaceHeader>
        <Button
          @click="openBackgroundCheck"
          v-if="profile && getVisibility"
          variant="outline"
          class="mx-4 my-2 shrink-0"
          >{{ i18n.t('automatic.background') }}</Button
        >
        <p
          v-if="settingsError"
          role="alert"
          class="px-5 pt-3 text-xs text-destructive"
        >
          {{ settingsError }}
        </p>
        <div
          v-if="replies?.count.value"
          class="px-4 py-2"
        >
          <Button
            @click="replies.toggle"
            variant="outline"
            size="sm"
            >{{
              i18n.t(
                replies.isRevealed.value ? 'keywords.restore' : 'keywords.show',
                [String(replies.count.value)],
              )
            }}</Button
          >
        </div>
        <div
          v-if="reading?.isActive.value"
          class="flex flex-wrap gap-1 px-4 py-2"
        >
          <Button
            @click="reading.mark()"
            size="sm"
            variant="outline"
            >{{ i18n.t('reading.all') }}</Button
          >
          <Button
            @click="reading.toggle"
            :aria-pressed="reading.isRevealed.value"
            size="sm"
            variant="outline"
            >{{ i18n.t('reading.reveal') }}</Button
          >
          <ClearActivity
            @confirm="reading.clear"
            :label="i18n.t('reading.clearRead')"
          />
          <span
            v-if="reading.hasError.value"
            role="alert"
            >{{ i18n.t('settings.saveFailed') }}</span
          >
        </div>
        <DownloadWorkspace
          @refresh="emit('refresh')"
          @show-all="emit('showAll')"
          ref="workspaceRef"
          :key="
            completedMedia
              ? `${selectedPostId}:${completedMedia.join(',')}`
              : 'normal'
          "
          :snapshot
          :completed-media
          :selected-post-id
        />
      </section>
    </FloatingDownloadLauncher>
    <section
      v-if="profile && backgroundProfile === profile && getVisibility"
      v-show="isOpen && isCheckOpen"
      :key="profile"
      class="pointer-events-auto fixed top-1/2 left-1/2 z-50 max-h-[85vh] w-[94vw] max-w-2xl -translate-1/2 overflow-y-auto overscroll-contain rounded-xl border bg-background p-4 text-sm shadow-lg"
    >
      <header class="mb-3 flex items-center justify-between gap-2">
        <strong>{{ i18n.t('automatic.background') }} · @{{ profile }}</strong>
        <IconButton
          @click="isCheckOpen = false"
          :label="i18n.t('panel.close')"
          icon="close"
        />
      </header>
      <AutomaticCheck :get-snapshot="getVisibility" />
    </section>
    <div
      ref="overlayRef"
      data-post-overlays
    />
  </aside>
</template>
