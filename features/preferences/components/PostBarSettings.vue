<script lang="ts" setup>
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EllipsisIcon,
  EyeOffIcon,
  PanelBottomIcon,
} from '@lucide/vue'
import { computed, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group'
import { Switch } from '~/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { POST_BAR_DISPLAY_OPTIONS } from '~/constants/display'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { LINK_FORMATS } from '~/schemas/preference/postBar'
import { useDownloadPreferences } from '../composables/useDownloadPreferences'
import { usePostBarPreferences } from '../composables/usePostBarPreferences'
import type { PostBarPreferences } from '../types'

defineProps<{
  /**
   * The options page provides its own section heading.
   * @default false
   */
  standalone?: boolean
}>()

const { postBar, isReady, hasReadError } = usePostBarPreferences()
/**
 * Only the separate download icon affects which actions can be reordered.
 */
const {
  preferences,
  isReady: downloadsReady,
  preferenceError,
} = useDownloadPreferences()

/**
 * Prevent simultaneous writes from the same editor.
 */
const isSaving = shallowRef(false)
/**
 * Report write failures in the current surface.
 */
const hasError = shallowRef(false)

/**
 * The standalone download icon has a fixed position outside the bar.
 */
const orderedActions = computed(() =>
  postBar.value.order.filter(
    action => action !== 'download' || !preferences.value.useNewUi,
  ),
)

/**
 * Keep service names identical to the link dialog.
 */
const formatLabels = computed(() => ({
  clean: i18n.t('sharing.clean'),
  markdown: 'Markdown',
  fx: 'FXTwitter',
  vx: 'VXTwitter',
}))

/**
 * Use string keys for placement buttons while retaining existing stored booleans.
 */
const PLACEMENTS = {
  /**
   * Prefer the bar while space permits.
   */
  bar: { value: true, icon: PanelBottomIcon },
  /**
   * Always show this action inside More.
   */
  menu: { value: 'menu', icon: EllipsisIcon },
  /**
   * Omit from both locations.
   */
  hidden: { value: false, icon: EyeOffIcon },
} as const

/**
 * Persist one change without mutating the shared storage snapshot.
 *
 * @param changes - Fields changed by the current control.
 */
async function save(
  changes:
    | Partial<Omit<PostBarPreferences, 'order'>>
    | { move: PostBarPreferences['order'][number]; offset: 1 | -1 },
) {
  if (!isReady.value || !downloadsReady.value || isSaving.value) {
    return
  }

  isSaving.value = true
  hasError.value = false

  try {
    const edit =
      'move' in changes
        ? { ...changes, standalone: preferences.value.useNewUi }
        : { changes }

    hasError.value =
      (await browser.runtime.sendMessage({
        type: PREFERENCE_MESSAGES.updatePostBar,
        ...edit,
      })) !== true
  } catch {
    hasError.value = true
  } finally {
    isSaving.value = false
  }
}

/**
 * Move an action by one row, including when it is hidden.
 *
 * @param index - Current row in the stored order.
 * @param offset - Direction chosen with the arrow button.
 */
function move(index: number, offset: 1 | -1) {
  const action = orderedActions.value[index]

  if (action && orderedActions.value[index + offset]) {
    return save({ move: action, offset })
  }
}

/**
 * Labels shared by placement controls and keyboard-accessible ordering controls.
 *
 * @param action - Configurable action identifier.
 */
function getLabel(action: PostBarPreferences['order'][number]) {
  const labels = {
    download: i18n.t('download.videos'),
    reader: i18n.t('reader.title'),
    shareCard: i18n.t('postCard.title'),
    copyLink: i18n.t('postBar.copyLink'),
    [ASSISTANT_MODES.translate]: i18n.t('postBar.translate'),
    [ASSISTANT_MODES.summary]: i18n.t('postBar.summary'),
    readStatus: i18n.t('postBar.readStatus'),
  }

  return labels[action]
}

/**
 * Map legacy booleans to the corresponding placement button.
 * @param action - Configurable action.
 * @returns Placement key for the active layout.
 */
function getPlacement(action: PostBarPreferences['order'][number]) {
  const placement = postBar.value[action]

  return placement === 'menu' ? 'menu' : placement ? 'bar' : 'hidden'
}

/**
 * Accept only the placement keys presented in the button group.
 * @param action - Row being edited.
 * @param value - Selected placement.
 */
function setPlacement(
  action: PostBarPreferences['order'][number],
  value: unknown,
) {
  if (typeof value === 'string' && Object.hasOwn(PLACEMENTS, value)) {
    return save({
      [action]: PLACEMENTS[value as keyof typeof PLACEMENTS].value,
    })
  }
}

/**
 * Set the format used by the primary copy button.
 * @param value - Selected clipboard format.
 */
function setLinkFormat(value: unknown) {
  const linkFormat = LINK_FORMATS.find(format => format === value)

  if (linkFormat) {
    return save({ linkFormat })
  }
}

/**
 * Only persist display modes offered by the radio group.
 *
 * @param value - Current selection from the shared radio control.
 */
function handleDisplay(value: unknown) {
  const display = POST_BAR_DISPLAY_OPTIONS.find(mode => mode === value)

  if (display) {
    return save({ display })
  }
}
</script>

<template>
  <fieldset
    :disabled="!isReady || !downloadsReady || isSaving"
    class="min-w-0 space-y-2 text-sm"
  >
    <legend :class="standalone ? 'sr-only' : 'mb-1 font-medium'">
      {{ i18n.t('postBar.title') }}
    </legend>
    <p class="text-xs/relaxed text-muted-foreground">
      {{ i18n.t('postBar.help') }}
    </p>
    <div class="flex items-center justify-between gap-2">
      <div>
        {{ i18n.t('postBar.toolboxOnly') }}
        <p class="text-xs/relaxed text-muted-foreground">
          {{ i18n.t('postBar.toolboxHelp') }}
        </p>
      </div>
      <Switch
        @update:model-value="save({ toolboxOnly: $event })"
        :aria-label="i18n.t('postBar.toolboxOnly')"
        :model-value="postBar.toolboxOnly"
      />
    </div>
    <RadioGroup
      @update:model-value="handleDisplay"
      :model-value="postBar.display"
      :aria-label="i18n.t('postBar.display')"
      class="flex flex-wrap gap-x-4 gap-y-2 py-1"
    >
      <label
        v-for="mode in POST_BAR_DISPLAY_OPTIONS"
        :key="mode"
        class="inline-flex items-center gap-1.5 cursor-pointer"
      >
        <RadioGroupItem
          :value="mode"
          :aria-label="i18n.t(`postBar.${mode}`)"
        />
        {{ i18n.t(`postBar.${mode}`) }}
      </label>
    </RadioGroup>
    <div class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span
        v-for="(placement, key) in PLACEMENTS"
        :key
        class="inline-flex items-center gap-1"
        ><component
          :is="placement.icon"
          class="size-3.5"
        />{{ i18n.t(`postBar.${key}`) }}</span
      >
    </div>
    <div
      v-for="action in postBar.order"
      :key="action"
      class="flex flex-wrap items-center gap-1"
    >
      <span class="min-w-20 flex-1 wrap-anywhere">{{ getLabel(action) }}</span>
      <template v-if="orderedActions.includes(action)">
        <Button
          @click.stop="move(orderedActions.indexOf(action), -1)"
          :disabled="orderedActions[0] === action"
          :aria-label="i18n.t('postBar.up', [getLabel(action)])"
          variant="ghost"
          size="icon-sm"
          ><ArrowUpIcon
        /></Button>
        <Button
          @click.stop="move(orderedActions.indexOf(action), 1)"
          :disabled="orderedActions.at(-1) === action"
          :aria-label="i18n.t('postBar.down', [getLabel(action)])"
          variant="ghost"
          size="icon-sm"
          ><ArrowDownIcon
        /></Button>
      </template>
      <ToggleGroup
        @update:model-value="setPlacement(action, $event)"
        v-if="orderedActions.includes(action)"
        :model-value="getPlacement(action)"
        :aria-label="getLabel(action)"
        class="gap-0.5 p-0.5"
      >
        <HintTooltip
          v-for="(placement, key) in PLACEMENTS"
          :key
          :text="i18n.t(`postBar.${key}`)"
        >
          <ToggleGroupItem
            :value="key"
            :aria-label="i18n.t(`postBar.${key}`)"
            class="size-8"
            ><component :is="placement.icon"
          /></ToggleGroupItem>
        </HintTooltip>
      </ToggleGroup>
      <Switch
        @update:model-value="save({ download: $event })"
        v-else
        :aria-label="getLabel(action)"
        :model-value="!!postBar.download"
        class="ms-2"
      />
      <div
        v-if="action === 'copyLink' && postBar.copyLink"
        class="flex w-full flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground"
      >
        {{ i18n.t('postBar.linkFormat') }}
        <RadioGroup
          @update:model-value="setLinkFormat"
          :model-value="postBar.linkFormat"
          :aria-label="i18n.t('postBar.linkFormat')"
          class="flex flex-wrap gap-x-3 gap-y-2 py-1 text-foreground"
        >
          <label
            v-for="format in LINK_FORMATS"
            :key="format"
            class="inline-flex items-center gap-1 cursor-pointer"
          >
            <RadioGroupItem
              :value="format"
              :aria-label="formatLabels[format]"
            />{{ formatLabels[format] }}
          </label>
        </RadioGroup>
      </div>
    </div>
    <div class="flex items-center justify-between gap-2">
      {{ i18n.t('postBar.compact') }}
      <Switch
        @update:model-value="save({ compact: $event })"
        :aria-label="i18n.t('postBar.compact')"
        :model-value="postBar.compact"
      />
    </div>
    <div class="flex items-center justify-between gap-2">
      {{ i18n.t('postBar.separator') }}
      <Switch
        @update:model-value="save({ separator: $event })"
        :aria-label="i18n.t('postBar.separator')"
        :model-value="postBar.separator"
      />
    </div>
    <p
      v-if="hasError || hasReadError || preferenceError"
      role="alert"
      class="text-xs text-destructive"
    >
      {{
        hasReadError
          ? i18n.t('postBar.readFailed')
          : preferenceError || i18n.t('settings.saveFailed')
      }}
    </p>
  </fieldset>
</template>
