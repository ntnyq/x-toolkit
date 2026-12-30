<script lang="ts" setup>
import {
  Check,
  CodeXml,
  Copy,
  Link2,
  PanelsTopLeft,
  Video,
  X,
} from '@lucide/vue'
import { useTimeoutFn } from '@vueuse/core'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog'
import { Textarea } from '~/components/ui/textarea'
import type { ShareLinks } from '../types'

/**
 * Formats frozen for the post selected by the user.
 */
const props = defineProps<{
  /**
   * Exact text displayed and written for each format.
   */
  links: ShareLinks
}>()

/**
 * Release the selection on dismissal or successful copy.
 */
const emit = defineEmits<{
  close: []
}>()

/**
 * Leave the success message visible briefly before restoring focus.
 */
const { start: dismiss } = useTimeoutFn(() => emit('close'), 1000, {
  immediate: false,
})

/**
 * Locate the manual copy field and ignore clipboard results after dismissal.
 */
const bodyRef = useTemplateRef('bodyRef')

/**
 * Prevent overlapping clipboard writes while the browser requests access.
 */
const isPending = shallowRef(false)
/**
 * Highlight the copied row until dismissal.
 */
const copied = shallowRef<keyof ShareLinks>()
/**
 * Text retained for manual copy after a rejected write.
 */
const manual = shallowRef('')

/**
 * Labels for the two native formats and the two external preview services.
 */
const labels = computed(() => ({
  clean: i18n.t('sharing.clean'),
  markdown: 'Markdown',
  fx: 'FXTwitter',
  vx: 'VXTwitter',
}))

/**
 * Distinguish plain links, Markdown and the two preview services at a glance.
 */
const FORMAT_ICONS = {
  /**
   * Canonical X permalink.
   */
  clean: Link2,
  /**
   * Markdown link syntax.
   */
  markdown: CodeXml,
  /**
   * FXTwitter embed preview.
   */
  fx: PanelsTopLeft,
  /**
   * VXTwitter video preview.
   */
  vx: Video,
} satisfies Record<keyof ShareLinks, typeof Link2>

/**
 * Write plain text only for a deliberate click or keyboard activation.
 * @param event - Native activation from a format button.
 * @param format - User-selected destination and syntax.
 */
async function handleCopy(event: MouseEvent, format: keyof ShareLinks) {
  if (!event.isTrusted || isPending.value || copied.value) {
    return
  }

  isPending.value = true
  manual.value = ''
  const text = props.links[format]

  try {
    await navigator.clipboard.writeText(text)

    if (bodyRef.value) {
      copied.value = format
      dismiss()
    }
  } catch {
    manual.value = text
    await nextTick()
    const field = bodyRef.value?.querySelector('textarea')

    field?.focus()
    field?.select()
  } finally {
    isPending.value = false
  }
}
</script>

<template>
  <Dialog
    @update:open="!$event && emit('close')"
    open
  >
    <DialogContent
      @keydown.esc.stop.prevent="emit('close')"
      :show-close-button="false"
      :aria-describedby="undefined"
      class="pointer-events-auto max-h-[calc(100dvh-1rem)] w-130 max-w-[calc(100vw-1rem)] overflow-auto overscroll-contain rounded-2xl bg-background p-0 text-foreground shadow-xl sm:max-w-[calc(100vw-1rem)]"
    >
      <div
        ref="bodyRef"
        class="min-w-0 p-2.5"
      >
        <header class="mb-1 flex items-center justify-between gap-2 pl-2">
          <DialogTitle class="text-base font-semibold">{{
            i18n.t('sharing.title')
          }}</DialogTitle>
          <Button
            @click="emit('close')"
            :aria-label="i18n.t('archive.close')"
            size="icon-sm"
            variant="ghost"
            ><X
          /></Button>
        </header>
        <template
          v-for="(text, format) in links"
          :key="format"
        >
          <div
            v-if="format === 'fx'"
            class="mx-2 mt-3 space-y-1.5 border-t pt-4 pb-2"
          >
            <p class="text-sm font-semibold">
              {{ i18n.t('sharing.thirdParty') }}
            </p>
            <p class="text-xs/relaxed text-balance text-muted-foreground">
              {{ i18n.t('sharing.privacy') }}
            </p>
          </div>
          <Button
            @click="handleCopy($event, format)"
            :aria-disabled="isPending || !!copied"
            variant="ghost"
            class="h-auto w-full justify-start gap-3 px-2 py-2.5 text-left whitespace-normal"
          >
            <span
              class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
              aria-hidden="true"
            >
              <component
                :is="FORMAT_ICONS[format]"
                class="size-4"
              />
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2"
                >{{ labels[format] }}
                <span
                  v-if="format === copied"
                  class="text-xs text-primary"
                  >{{ i18n.t('browsingHistory.copied') }}</span
                >
              </span>
              <span
                class="block break-all text-xs font-normal text-muted-foreground"
                >{{ text }}</span
              >
            </span>
            <Check
              v-if="format === copied"
              class="text-primary"
            />
            <Copy
              v-else
              class="text-muted-foreground"
            />
          </Button>
        </template>
        <p
          :class="manual ? 'mx-2 mt-2 text-xs text-destructive' : 'sr-only'"
          role="status"
        >
          <template v-if="manual">{{ i18n.t('sharing.manual') }}</template>
          <template v-else-if="copied">{{
            i18n.t('browsingHistory.copied')
          }}</template>
        </p>
        <Textarea
          v-if="manual"
          :model-value="manual"
          :aria-label="i18n.t('sharing.manual')"
          class="mt-2 w-full rounded-md border p-2 text-xs"
          readonly
        />
      </div>
    </DialogContent>
  </Dialog>
</template>
