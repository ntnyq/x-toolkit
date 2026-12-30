<script lang="ts" setup>
import { Sticker, X } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { EDITORS, findToolbar } from '~/utils/ui/composer'
import { MEME_MESSAGES } from '../constants/messages'
import {
  captureFocus,
  findTarget,
  resolveAttachmentTarget,
} from '../utils/attachment'
import { downloadMeme } from '../utils/picker'
import { readShortcut, removeShortcut } from '../utils/shortcut'
import MemePicker from './MemePicker.vue'
import MemeSuggestions from './MemeSuggestions.vue'
import type { Shortcut, Target } from '../types'

useEventListener(window, 'wxt:locationchange', () => {
  cancelPreview()
  close(false)
  schedule()
})
useEventListener(window, 'resize', schedule)
useEventListener(document, 'focusin', schedule)
useEventListener(document, 'pointerdown', onOutside, true)

useEventListener(document, 'input', suggest, true)
useEventListener(document, 'compositionstart', handleComposition, true)
useEventListener(document, 'compositionend', handleComposition, true)

/**
 * Copy the extension's own styles into the isolated composer panel.
 */
const markerRef = useTemplateRef('markerRef')

/**
 * One isolated mount for the current editor, even when a reply overlays Home.
 */
const panel = shallowRef<{
  /**
   * Isolated focus boundary.
   */
  host: HTMLElement
  /**
   * Private teleport destination.
   */
  container: HTMLElement
  /**
   * Original file control and composing row.
   */
  target: Target
  /**
   * Restore the captured caret on dismissal.
   */
  restore: () => void
  /**
   * Present only for inline colon suggestions.
   */
  shortcut?: Shortcut
}>()
/**
 * Each toolbar owns a separate trigger, never a global editor index.
 */
const triggers = shallowRef(new Map<HTMLElement, HTMLElement>())

/**
 * A missing preview offers a manual download without taking keyboard focus.
 */
const unconfirmed = shallowRef<File>()
/**
 * Stop observing an earlier attachment when the user starts a new choice.
 */
const previewController = shallowRef(new AbortController())

/**
 * The X toolbar sits outside the extension stylesheet.
 */
const TRIGGER_STYLE = {
  display: 'grid',
  placeItems: 'center',
  width: '32px',
  height: '34px',
  padding: '0',
  border: '0',
  background: 'transparent',
  color: '#1d9bf0',
  cursor: 'pointer',
}

/**
 * Never consume Enter while the platform is choosing a composition candidate.
 */
let compositionEditor: HTMLElement | undefined
/**
 * Chromium can emit an untrusted compositionend after a trusted IME edit.
 * Require a trusted input from the same editor before using that signal.
 */
let hasCompositionInput = false

/**
 * Release observers when WXT invalidates the content script.
 */
const observer = new MutationObserver(schedule)

/**
 * Coalesce mutations from X's timeline rendering.
 */
let frame = 0

/**
 * Discard stale warnings and observers without altering the native attachment.
 */
function cancelPreview() {
  previewController.value.abort()
  previewController.value = new AbortController()
  unconfirmed.value = undefined
}

/**
 * Return the caret immediately after dispatch. Late preview results must never
 * close a newer picker, steal focus or automatically submit another file.
 * @param hash - Original selected by the user.
 * @param file - Local download fallback for an unconfirmed preview.
 * @param preview - Result of observing only the original composer.
 */
async function handleDispatched(
  hash: string,
  file: File,
  preview: Promise<'confirmed' | 'unknown'>,
) {
  const target = panel.value?.target
  const shortcut = panel.value?.shortcut
  const { signal } = previewController.value

  close(!shortcut)
  const result = await preview

  if (signal.aborted || !target || target.path !== location.href) {
    return
  }

  if (result === 'confirmed') {
    if (
      shortcut
      && !panel.value
      && compositionEditor !== target.editor
      && document.querySelector('[role="dialog"]') === target.dialog
    ) {
      removeShortcut(target.editor, shortcut)
    }

    browser.runtime
      .sendMessage({ type: MEME_MESSAGES.used, hash })
      .catch(() => {})
  } else if (
    target.scope.contains(target.editor)
    && target.editor.isConnected
  ) {
    unconfirmed.value = file
  }
}

/**
 * Keep a synthetic page event from starting a download.
 * @param event - User activation of the non-modal fallback.
 */
function handleDownload(event: MouseEvent) {
  if (event.isTrusted && unconfirmed.value) {
    downloadMeme(unconfirmed.value)
  }
}

/**
 * Close on outside interaction without overriding the new focus destination.
 * @param event - Captured pointer event retargeted to the private host.
 */
function onOutside(event: PointerEvent) {
  const current = panel.value

  if (
    current
    && event.target !== current.host
    && !event
      .composedPath()
      .includes(triggers.value.get(current.target.editor) ?? current.host)
  ) {
    close(false)
  }
}

/**
 * Remove stale controls and attach one trigger beside native actions.
 */
function sync() {
  frame = 0
  const next = new Map<HTMLElement, HTMLElement>()

  for (const editor of document.querySelectorAll<HTMLElement>(EDITORS)) {
    const toolbar = findToolbar(editor)

    if (
      !toolbar
      || (!toolbar.matches('[data-testid="toolBar"],[data-testid="toolbar"]')
        && !toolbar.querySelector(
          '[data-truncated-list],[data-testid="tweetButtonInline"],[data-testid="tweetButton"]',
        ))
    ) {
      continue
    }

    if (!findTarget(editor)) {
      continue
    }

    const old = triggers.value.get(editor)

    if (old && old.parentElement === toolbar) {
      next.set(editor, old)
      continue
    }

    const host = document.createElement('x-toolkit-memes')

    host.id = crypto.randomUUID()
    host.style.cssText = 'display:flex;flex:none;align-self:center'
    toolbar.prepend(host)
    next.set(editor, host)
  }

  for (const [editor, host] of triggers.value) {
    if (next.get(editor) !== host) {
      host.remove()
    }
  }

  if (
    next.size !== triggers.value.size
    || [...next].some(([editor, host]) => triggers.value.get(editor) !== host)
  ) {
    triggers.value = next
  }

  const current = panel.value

  if (
    current
    && (!current.host.isConnected
      || current.target.path !== location.href
      || (!current.target.dialog && document.querySelector('[role="dialog"]')))
  ) {
    close(false)
  }
}

/**
 * Schedule a single scan before paint.
 */
function schedule() {
  if (!frame) {
    frame = requestAnimationFrame(sync)
  }
}

/**
 * Disconnect the private panel and restore the original selection when appropriate.
 * @param restore - Avoid claiming focus after navigation or outside clicks.
 */
function close(restore = true) {
  const current = panel.value

  panel.value = undefined
  current?.host.remove()

  if (restore && current?.target.path === location.href) {
    current.restore()
  }
}

/**
 * Keep the search input inside X's dialog focus boundary while isolating library data.
 * @param event - User activation of the toolbar button.
 * @param editor - Bound native composer.
 */
async function open(event: MouseEvent, editor: HTMLElement) {
  if (!event.isTrusted) {
    return
  }

  if (!panel.value?.shortcut && panel.value?.target.editor === editor) {
    close()

    return
  }

  cancelPreview()
  close(false)
  const initial = findTarget(editor)

  if (
    !initial
    || triggers.value.get(editor)?.parentElement !== initial.toolbar
  ) {
    return
  }

  // Focusing a collapsed Home draft can replace its input before the next paint.
  if (document.activeElement !== editor) {
    editor.focus({ preventScroll: true })
    await new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )

    if (document.activeElement !== editor || panel.value) {
      return
    }
  }

  const target = findTarget(editor)

  if (
    !target
    || target.path !== initial.path
    || target.dialog !== initial.dialog
    || target.row !== initial.row
    || target.rowId !== initial.rowId
    || target.scope !== initial.scope
  ) {
    return
  }

  mountPanel(target)
}

/**
 * Share the closed shadow boundary without exposing search results to X.
 * @param target - Validated editor and file input.
 * @param shortcut - Inline search, omitted for the modal picker.
 */
function mountPanel(target: Target, shortcut?: Shortcut) {
  const root = markerRef.value?.getRootNode()

  if (!(root instanceof ShadowRoot)) {
    return
  }

  const { editor } = target
  const host = document.createElement('x-toolkit-picker')
  const shadow = host.attachShadow({ mode: 'closed' })

  for (const style of root.querySelectorAll('style')) {
    shadow.append(style.cloneNode(true))
  }

  shadow.adoptedStyleSheets = root.adoptedStyleSheets
  const container = document.createElement('div')

  shadow.append(container)
  const restore = captureFocus(editor)

  // X confines focus to the composer subtree nested inside the dialog.
  const boundary = target.dialog ? target.scope : document.body

  boundary.append(host)
  panel.value = { host, container, target, restore, shortcut }
}

/**
 * Wait for the committed IME text before searching.
 * @param event - Platform composition transition.
 */
function handleComposition(event: CompositionEvent) {
  const editor = event.target

  if (!(editor instanceof HTMLElement) || !editor.matches(EDITORS)) {
    return
  }

  if (event.type === 'compositionstart' && event.isTrusted) {
    compositionEditor = editor
    hasCompositionInput = false

    if (panel.value?.shortcut) {
      close(false)
    }
  } else if (event.type === 'compositionend' && editor === compositionEditor) {
    const isCommitted = hasCompositionInput || event.isTrusted

    compositionEditor = undefined
    hasCompositionInput = false

    if (isCommitted) {
      showSuggestions(editor)
    }
  }
}

/**
 * Invalidate previous results on every edit, including undo and paste.
 * @param event - Native input in the currently focused X composer.
 */
function suggest(event: Event) {
  const editor = event.target

  if (
    !event.isTrusted
    || !(editor instanceof HTMLElement)
    || !editor.matches(EDITORS)
    || !(event instanceof InputEvent)
  ) {
    return
  }

  if (panel.value?.shortcut) {
    close(false)
  }

  if (compositionEditor === editor) {
    hasCompositionInput = true

    return
  }

  if (
    !event.isComposing
    && [
      'insertText',
      'insertCompositionText',
      'insertFromComposition',
      'deleteContentBackward',
    ].includes(event.inputType)
  ) {
    showSuggestions(editor)
  }
}

/**
 * Resolve a single attachment slot before searching the local library.
 * @param editor - Editor receiving a committed keyword.
 */
function showSuggestions(editor: HTMLElement) {
  if (panel.value) {
    return
  }

  const shortcut = readShortcut(editor)

  if (!shortcut) {
    return
  }

  const target = findTarget(editor)

  if (target && resolveAttachmentTarget(target)) {
    cancelPreview()
    mountPanel(target, shortcut)
  }
}

onMounted(() => {
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'disabled',
      'accept',
      'data-compose-post-id',
      'contenteditable',
    ],
  })
  schedule()
})
onUnmounted(() => {
  cancelPreview()
  observer.disconnect()
  cancelAnimationFrame(frame)
  close(false)

  for (const host of triggers.value.values()) {
    host.remove()
  }
})
</script>

<template>
  <span
    ref="markerRef"
    hidden
  />
  <Teleport
    v-for="[editor, host] in triggers"
    :key="host.id"
    :to="host"
  >
    <button
      @mousedown.prevent
      @click.stop.prevent="open($event, editor)"
      :aria-label="i18n.t('memes.insert')"
      :title="i18n.t('memes.insert')"
      :aria-expanded="panel?.target.editor === editor"
      :style="TRIGGER_STYLE"
      type="button"
      aria-haspopup="dialog"
    >
      <Sticker
        :size="20"
        aria-hidden="true"
      />
    </button>
  </Teleport>
  <Teleport
    v-if="panel"
    :to="panel.container"
  >
    <MemeSuggestions
      @close="close(false)"
      @dispatched="handleDispatched"
      v-if="panel.shortcut"
      :key="panel.host.id"
      :target="panel.target"
      :shortcut="panel.shortcut"
      :preview-signal="previewController.signal"
    />
    <MemePicker
      @close="close()"
      @dispatched="handleDispatched"
      v-else
      :preview-signal="previewController.signal"
      :target="panel.target"
    />
  </Teleport>
  <div
    v-if="unconfirmed"
    role="status"
    class="pointer-events-auto fixed bottom-6 left-1/2 flex max-w-[94vw] -translate-x-1/2 items-center gap-2 rounded-xl border bg-background p-3 text-sm text-foreground shadow-lg"
  >
    {{ i18n.t('memes.unknown') }}
    <Button
      @click="handleDownload"
      size="sm"
      >{{ i18n.t('memes.manual') }}</Button
    >
    <Button
      @click="unconfirmed = undefined"
      :aria-label="i18n.t('common.dismiss')"
      size="icon-sm"
      variant="ghost"
      ><X
    /></Button>
  </div>
</template>
