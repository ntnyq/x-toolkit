<script lang="ts" setup>
import { Check, Copy, X } from '@lucide/vue'
import { useTimeoutFn } from '@vueuse/core'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Textarea } from '~/components/ui/textarea'
import type { ShareLinks } from './links'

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
 * Native focus containment works in both the popup and the X shadow root.
 */
const dialogRef = useTemplateRef('dialogRef')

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

    if (dialogRef.value?.open) {
      copied.value = format
      dismiss()
    }
  } catch {
    manual.value = text
    await nextTick()
    const field = dialogRef.value?.querySelector('textarea')

    field?.focus()
    field?.select()
  } finally {
    isPending.value = false
  }
}

onMounted(() => {
  dialogRef.value?.showModal()
})
onBeforeUnmount(() => {
  dialogRef.value?.close()
})
</script>

<template>
  <dialog
    @keydown.esc.stop
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
    ref="dialogRef"
    :aria-label="i18n.t('sharing.title')"
    class="pointer-events-auto fixed inset-0 m-auto max-h-[calc(100dvh-1rem)] w-100 max-w-[calc(100vw-1rem)] overflow-auto overscroll-contain rounded-2xl border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40"
  >
    <div class="p-2.5">
      <header class="mb-1 flex items-center justify-between gap-2 pl-2">
        <h2 class="text-base font-semibold">{{ i18n.t('sharing.title') }}</h2>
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
          class="mx-2 mt-1 border-t pt-2 pb-1 text-xs text-muted-foreground"
        >
          <p class="font-medium text-foreground">
            {{ i18n.t('sharing.thirdParty') }}
          </p>
          <p>{{ i18n.t('sharing.privacy') }}</p>
        </div>
        <Button
          @click="handleCopy($event, format)"
          :aria-disabled="isPending || !!copied"
          variant="ghost"
          class="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left whitespace-normal"
        >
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
  </dialog>
</template>
