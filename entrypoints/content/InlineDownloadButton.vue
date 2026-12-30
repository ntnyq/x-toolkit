<script lang="ts" setup>
import { useResizeObserver, useTimeoutFn } from '@vueuse/core'
import { shallowRef, useTemplateRef } from 'vue'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '~/components/ui/popover'
import { Separator } from '~/components/ui/separator'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import { MEDIA_KINDS } from '~/constants/media'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { DuplicateDownloadNotice } from '~/features/downloads'
import { useQuickDownload } from '~/features/media-selection'
import { QUICK_DOWNLOAD_MODES } from '~/features/media-selection/constants'
import {
  PostBarSettings,
  useDownloadPreferences,
  usePostBarPreferences,
} from '~/features/preferences'
import { resolvePostBarLayout } from './postBarLayout'
import { usePageTheme } from './usePageTheme'
import type { ReadingMode } from '~/features/ai/constants/modes'
import type { ShareLinks } from '~/features/sharing'
import type { IconName } from '~/types/icon'
import type { MediaPost } from '~/types/video'

const props = defineProps<{
  /**
   * Captured post for the inline button, when its media data is available.
   */
  post?: MediaPost
  /**
   * Shared extension portal outside X's individual post stacking contexts.
   */
  postOverlays?: HTMLElement | null
  /**
   * Whether this article owns a media action, including pending captures.
   */
  canDownload: boolean
  /**
   * Show all available actions in one menu for manual or fallback icon placement.
   */
  toolboxOnly?: boolean
  /**
   * Opens an eligible long post or thread.
   */
  read?: (event: MouseEvent) => void
  /**
   * Reserved for a future post screenshot provider.
   */
  screenshot?: (event: MouseEvent) => void
  /**
   * Open the existing card editor for the owning post.
   */
  shareCard?: (event: MouseEvent) => void
  /**
   * Copy the requested format or open the chooser when omitted.
   */
  shareLink?: (event: MouseEvent, format?: keyof ShareLinks) => Promise<boolean>
  /**
   * Open the AI preview without sending a request.
   */
  openAssistant?: (event: MouseEvent, mode: ReadingMode) => void
  /**
   * Undefined until the current account's read record is known.
   */
  isRead?: boolean | undefined
  /**
   * Update the verified row in the shared reading observer.
   */
  toggleRead?: (event: MouseEvent) => void
}>()

const emit = defineEmits<{
  open: []
}>()

const { preferences, isReady, preferenceError } = useDownloadPreferences()
const { postBar } = usePostBarPreferences()
const pageTheme = usePageTheme()
const { themeStyle } = useTheme()
const {
  isPending,
  requestError,
  submitQuickDownload,
  quickRequests,
  duplicateRequests,
  confirmDuplicates,
  dismissDuplicates,
} = useQuickDownload({
  getPost: () => props.post,
  getQuality: () => preferences.value.quality,
})

/**
 * Acknowledge queue acceptance separately from file completion.
 */
const {
  isPending: isQueued,
  start: showQueued,
  stop: hideQueued,
} = useTimeoutFn(() => {}, 1600, { immediate: false })

/**
 * Brief feedback for a successful direct clipboard write.
 */
const { isPending: isCopied, start: showCopied } = useTimeoutFn(
  () => {},
  1600,
  { immediate: false },
)

/**
 * Use a local portal only when the floating surface is unavailable.
 */
const overlayRef = useTemplateRef('overlayRef')

provideOverlayTarget(computed(() => props.postOverlays ?? overlayRef.value))

/**
 * The flexible slot excludes both the logo and the permanent menu button.
 */
const slotRef = useTemplateRef('slotRef')
/**
 * Offscreen labels use the same font and padding as visible controls.
 */
const measureRef = useTemplateRef('measureRef')

useResizeObserver([slotRef, measureRef], measureActions)

/**
 * Measured label widths and the usable action slot, in CSS pixels.
 */
const measurements = shallowRef({
  available: 0,
  labels: new Map<string, number>(),
})
/**
 * Keep the menu open while editing, including after an order change.
 */
const isMenuOpen = shallowRef(false)
/**
 * Replace overflow commands with the editor until dismissal.
 */
const isCustomizing = shallowRef(false)

/**
 * Only render applicable actions in the saved order.
 */
const actions = computed(() => {
  const bar = postBar.value
  const available = {
    download: props.canDownload,
    reader: props.read,
    shareCard: props.shareCard,
    copyLink: props.shareLink,
    [ASSISTANT_MODES.translate]: props.openAssistant,
    [ASSISTANT_MODES.summary]: props.openAssistant,
    readStatus: props.toggleRead && props.isRead !== undefined,
  }

  return bar.order.filter(action => bar[action] && available[action])
})

/**
 * Pending requests take precedence over previous queue feedback.
 */
const downloadIcon = computed<IconName>(() =>
  isPending.value ? 'refresh' : isQueued.value ? 'check' : 'download',
)
/**
 * Single photos have no quality choice.
 */
const hasOptions = computed(
  () =>
    quickRequests.value.length !== 1
    || quickRequests.value[0]?.kind !== MEDIA_KINDS.photo,
)
/**
 * Describe the current capture, including the size of a batch.
 */
const quickLabel = computed(() => {
  if (props.post?.broadcastId) {
    return i18n.t('replay.download')
  }

  if (
    quickRequests.value.length === 1
    && quickRequests.value[0]?.kind === MEDIA_KINDS.photo
  ) {
    return i18n.t('image.download')
  }

  if (
    quickRequests.value.length === 1
    && quickRequests.value[0]?.kind === MEDIA_KINDS.animatedGif
  ) {
    return i18n.t(
      preferences.value.gifDownloadFormat === 'gif'
        ? 'gif.downloadGif'
        : 'gif.downloadMp4',
    )
  }

  return quickRequests.value.length === 1
    ? i18n.t('download.video')
    : quickRequests.value.length > 1
      ? `${i18n.t(quickRequests.value.every(request => request.kind === MEDIA_KINDS.photo) ? 'postBar.photos' : 'download.videos')} (${quickRequests.value.length})`
      : i18n.t('page.detect')
})

/**
 * Each split button moves together, including its secondary command.
 */
const groups = computed(() => {
  const commands = {
    download: {
      label: isPending.value ? i18n.t('download.starting') : quickLabel.value,
      icon: downloadIcon.value,
      run: handleQuickDownload,
    },
    reader: { label: i18n.t('reader.title'), icon: 'book', run: props.read },
    shareCard: {
      label: i18n.t('postCard.title'),
      icon: 'card',
      run: props.shareCard,
    },
    copyLink: {
      label: isCopied.value
        ? i18n.t('browsingHistory.copied')
        : i18n.t('postBar.copyLink'),
      icon: isCopied.value ? 'check' : 'link',
      run: handleCopy,
    },
    [ASSISTANT_MODES.translate]: {
      label: i18n.t('postBar.translate'),
      icon: 'languages',
      run(event: MouseEvent) {
        return props.openAssistant?.(event, ASSISTANT_MODES.translate)
      },
    },
    [ASSISTANT_MODES.summary]: {
      label: i18n.t('postBar.summary'),
      icon: 'file',
      run(event: MouseEvent) {
        return props.openAssistant?.(event, ASSISTANT_MODES.summary)
      },
    },
    readStatus: {
      label: i18n.t(props.isRead ? 'reading.unmark' : 'reading.mark'),
      icon: props.isRead ? 'back' : 'check',
      run: props.toggleRead,
    },
  } as const

  return actions.value.map(action => ({
    ...commands[action],
    action,
    disabled: action === 'download' && (!isReady.value || isPending.value),
    options:
      action === 'download' && hasOptions.value
        ? { label: i18n.t('panel.qualityAndProgress'), run: handleOptions }
        : action === 'copyLink'
          ? { label: i18n.t('sharing.title'), run: props.shareLink }
          : undefined,
  }))
})

/**
 * Menu-only commands never consume space in the visible prefix.
 */
const barGroups = computed(() =>
  groups.value.filter(group => postBar.value[group.action] !== 'menu'),
)
/**
 * Compute capacity using the measured label widths and the chosen button size.
 */
const layout = computed(() => {
  const target = postBar.value.compact ? 36 : 44
  const widths = barGroups.value.map(group => {
    const arrow = group.options ? target : 0

    return {
      icons: target + arrow,
      labels:
        Math.max(target, measurements.value.labels.get(group.action) ?? target)
        + arrow,
    }
  })

  return resolvePostBarLayout(
    widths,
    measurements.value.available,
    postBar.value.display,
  )
})
/**
 * Keep only the leading groups that fit the measured slot.
 */
const visibleGroups = computed(() =>
  props.toolboxOnly ? [] : barGroups.value.slice(0, layout.value.visible),
)
/**
 * Preserve the user's ordering across pinned menu items and automatic overflow.
 */
const overflow = computed(() =>
  groups.value.filter(group => !visibleGroups.value.includes(group)),
)
/**
 * Describe the first view presented by the menu.
 */
const moreLabel = computed(() =>
  props.toolboxOnly
    ? i18n.t('postBar.title')
    : i18n.t(overflow.value.length ? 'postBar.more' : 'postBar.customize'),
)

/**
 * Copy from the verified outer post using the current preference.
 * @param event - Native button activation.
 */
async function handleCopy(event: MouseEvent) {
  if (await props.shareLink?.(event, postBar.value.linkFormat)) {
    showCopied()
  }
}

/**
 * Measure independent content so changing the visible prefix cannot resize the probes.
 */
function measureActions() {
  if (!slotRef.value || !measureRef.value) {
    return
  }

  measurements.value = {
    available: slotRef.value.getBoundingClientRect().width,
    labels: new Map(
      Array.from(
        measureRef.value.querySelectorAll<HTMLElement>('[data-action]'),
        node => {
          const { action } = node.dataset

          return [action!, node.getBoundingClientRect().width]
        },
      ),
    ),
  }
}

/**
 * Reset the settings subview when closing the menu.
 *
 * @param open - New popover visibility.
 */
function handleMenuChange(open: boolean) {
  isMenuOpen.value = open

  if (!open) {
    isCustomizing.value = false
  }
}

/**
 * Dismiss the overflow menu before opening a dialog or starting a transfer.
 *
 * @param run - Original action handler with its trusted activation check.
 * @param event - Click on the corresponding menu entry.
 */
function handleOverflow(run: typeof props.read, event: MouseEvent) {
  handleMenuChange(false)
  run?.(event)
}

/**
 * Open the current post's media selector from the bar or overflow menu.
 *
 * @param event - Trusted activation of the quality control.
 */
function handleOptions(event: MouseEvent) {
  if (event.isTrusted) {
    handleMenuChange(false)
    emit('open')
  }
}

/**
 * Queue the current selection or open detection before capture completes.
 *
 * @param event - Trusted activation of the primary download button.
 */
async function handleQuickDownload(event: MouseEvent) {
  if (
    !event.isTrusted
    || isPending.value
    || !isReady.value
    || event.detail > 1
  ) {
    return
  }

  if (!quickRequests.value.length) {
    emit('open')

    return
  }

  hideQueued()

  if (
    await submitQuickDownload(
      quickRequests.value.length === 1
        ? QUICK_DOWNLOAD_MODES.single
        : QUICK_DOWNLOAD_MODES.batch,
    )
  ) {
    showQueued()
  }
}

/**
 * Confirm only from an explicit interaction with the duplicate notice.
 *
 * @param event - Native confirmation click.
 */
async function confirmDuplicate(event: MouseEvent) {
  if (event.isTrusted && (await confirmDuplicates())) {
    showQueued()
  }
}
</script>

<template>
  <div
    ref="overlayRef"
    :style="themeStyle"
    :data-xtk-theme="pageTheme"
    :class="{
      compact: postBar.compact,
      divided: !toolboxOnly && postBar.separator,
    }"
    class="post-bar font-sans text-foreground"
  >
    <div
      v-if="actions.length"
      :aria-label="i18n.t('postBar.title')"
      role="group"
      class="actions"
    >
      <HintTooltip
        v-if="!toolboxOnly"
        :text="i18n.t('extension.name')"
        :delay-duration="300"
      >
        <span
          :aria-label="i18n.t('extension.name')"
          class="brand"
          role="img"
          ><AppIcon class="size-4.5"
        /></span>
      </HintTooltip>
      <div
        v-if="!toolboxOnly"
        ref="slotRef"
        class="action-slot"
      >
        <div
          ref="measureRef"
          aria-hidden="true"
          class="measure"
        >
          <span
            v-for="group in barGroups"
            :key="group.action"
            :data-action="group.action"
            >{{ group.label }}</span
          >
        </div>
        <div
          v-for="(group, index) in visibleGroups"
          :key="group.action"
          class="action"
        >
          <HintTooltip
            :text="group.label"
            :delay-duration="300"
          >
            <Button
              @click.stop.prevent="group.run?.($event)"
              :disabled="group.disabled"
              :aria-busy="group.action === 'download' && isPending"
              :aria-label="
                group.action === 'download' && isQueued
                  ? i18n.t('download.queued')
                  : group.label
              "
              :class="{ icon: index >= layout.labelled }"
              variant="ghost"
              class="control"
            >
              <UiIcon
                :name="group.icon"
                :class="{
                  'motion-safe:animate-spin': group.icon === 'refresh',
                  'text-emerald-500':
                    group.icon === 'check' && group.action !== 'readStatus',
                }"
              />
              <span v-if="index < layout.labelled">{{ group.label }}</span>
            </Button>
          </HintTooltip>
          <HintTooltip
            v-if="group.options"
            :text="group.options.label"
            :delay-duration="300"
          >
            <Button
              @click.stop.prevent="handleOverflow(group.options.run, $event)"
              :aria-label="group.options.label"
              variant="ghost"
              class="control icon arrow"
              ><UiIcon name="chevronDown"
            /></Button>
          </HintTooltip>
        </div>
      </div>
      <Popover
        @update:open="handleMenuChange"
        :open="isMenuOpen"
      >
        <HintTooltip
          :text="isMenuOpen ? undefined : moreLabel"
          :delay-duration="300"
        >
          <PopoverTrigger as-child>
            <Button
              :aria-label="moreLabel"
              variant="ghost"
              class="control icon"
              ><AppIcon
                v-if="toolboxOnly && !isCopied"
                class="size-5 rounded-sm" />
              <UiIcon
                v-else
                :name="
                  isCopied
                  && overflow.some(group => group.action === 'copyLink')
                    ? 'check'
                    : 'more'
                "
            /></Button>
          </PopoverTrigger>
        </HintTooltip>
        <PopoverContent
          @click.stop
          :aria-label="moreLabel"
          :class="overflow.length && !isCustomizing ? 'p-1' : 'w-96'"
          align="end"
          class="max-h-(--reka-popover-content-available-height) overflow-y-auto"
        >
          <PostBarSettings v-if="isCustomizing || !overflow.length" />
          <template v-else>
            <template
              v-for="group in overflow"
              :key="group.action"
            >
              <Button
                @click.stop.prevent="handleOverflow(group.run, $event)"
                :disabled="group.disabled"
                variant="ghost"
                class="w-full justify-start"
                ><UiIcon :name="group.icon" />{{ group.label }}</Button
              >
              <Button
                @click.stop.prevent="handleOverflow(group.options.run, $event)"
                v-if="group.options"
                variant="ghost"
                class="w-full justify-start"
                ><UiIcon name="chevronDown" />{{ group.options.label }}</Button
              >
            </template>
            <Separator class="my-1" />
            <Button
              @click.stop="isCustomizing = true"
              variant="ghost"
              class="w-full justify-start"
              ><UiIcon name="settings" />{{
                i18n.t('postBar.customize')
              }}</Button
            >
          </template>
        </PopoverContent>
      </Popover>
    </div>
    <span
      role="status"
      class="sr-only"
      >{{ isCopied ? i18n.t('browsingHistory.copied') : '' }}</span
    >
    <DuplicateDownloadNotice
      @confirm="confirmDuplicate"
      @dismiss="dismissDuplicates"
      :count="duplicateRequests.length"
      :disabled="isPending"
    />
    <p
      v-if="requestError || preferenceError"
      role="status"
      class="mt-2 text-xs text-destructive"
    >
      {{ preferenceError || requestError }}
    </p>
  </div>
</template>

<style scoped>
.post-bar {
  --divider: #eff3f4;
  --target: var(--xtk-header-target, 44px);
  --muted-action: #666;
}
.compact {
  --target: var(--xtk-header-target, 36px);
}
[data-xtk-theme='dim'] {
  --muted-action: #a1b3c3;
  --divider: #38444d;
}
[data-xtk-theme='dark'] {
  --muted-action: #999;
  --divider: #2f3336;
}
.divided {
  padding-top: 4px;
}
.divided .actions {
  border-top: 1px solid var(--divider);
  padding-top: 4px;
}
.post-bar:has(> .actions)::after {
  content: '';
  display: var(--xtk-reply-sort-spacer-display, none);
  height: 12px;
}
.divided::after {
  margin-top: 4px;
  border-top: 1px solid var(--divider);
}
.actions,
.action,
.action-slot,
.brand {
  display: flex;
  align-items: center;
}
.actions {
  color: var(--muted-action);
}
.brand {
  flex: none;
  margin-inline-end: 6px;
}
.brand img {
  width: 18px;
  height: 18px;
  border-radius: 5px;
  box-shadow: 0 0 0 1px var(--divider);
}
.action-slot {
  flex: 1;
  min-width: 0;
  position: relative;
  overflow: clip;
  padding-block: 3px;
  margin-block: -3px;
}
.measure {
  position: absolute;
  visibility: hidden;
  white-space: nowrap;
  display: flex;
  width: max-content;
  font-size: 14px;
  font-weight: 500;
  pointer-events: none;
}
/* Reserve the 20px icon, 7px gap and both 12px insets. */
.measure span {
  padding-inline: 39px 12px;
}
.actions .control {
  min-width: var(--target);
  height: var(--target);
  padding: 0 12px;
  gap: 7px;
  border-radius: 999px;
  font-size: 14px;
  transition-duration: 140ms;
}
.control :deep(svg) {
  width: 20px;
  height: 20px;
}
.action .arrow :deep(svg) {
  width: 18px;
  height: 18px;
}
.control span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.actions .icon {
  width: var(--target);
  padding: 0;
}
.actions .control:hover,
.actions .control:focus-visible {
  color: #1d9bf0;
  background: rgb(29 155 240 / 10%);
}
.actions .control:active {
  background: rgb(29 155 240 / 20%);
}
</style>
