<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { useTheme } from '~/composables/useTheme'
import { useFileJobRunner } from './useFileJobRunner'

const props = defineProps<{
  isImageJob?: boolean
}>()

/**
 * Extension accent variables applied to the task page.
 */
const { themeStyle } = useTheme()

const jobType = props.isImageJob ? 'image' : 'gif'

const {
  items,
  isLoading,
  isPermissionNeeded,
  isRunning,
  canStart,
  pageError,
  start,
  retry,
  cancelJob,
} = useFileJobRunner(jobType)

/**
 * Resolves the localized badge text for a queued, duplicate, or cancelled item.
 *
 * @param status - Row state with a fixed label.
 * @returns The localized badge text.
 */
function getItemStatusLabel(status: 'pending' | 'duplicate' | 'cancelled') {
  /**
   * Translation keys for rows that use a fixed status badge.
   */
  const labels = {
    /**
     * The row is waiting for conversion to start.
     */
    pending: 'download.state.queued',
    /**
     * A saved file already exists and the user can confirm another download.
     */
    duplicate: `${jobType}.duplicate`,
    /**
     * The current attempt was cancelled.
     */
    cancelled: 'download.state.cancelled',
  } as const

  return i18n.t(labels[status])
}
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background px-4 py-8 text-foreground font-sans sm:py-14"
  >
    <section
      class="mx-auto max-w-lg space-y-5 rounded-xl border border-border bg-card p-5 sm:p-7"
    >
      <header class="flex items-center gap-3">
        <span
          class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary"
        >
          <UiIcon
            name="download"
            class="size-5"
          />
        </span>
        <h1 class="text-xl font-semibold">{{ i18n.t(`${jobType}.title`) }}</h1>
      </header>
      <p
        v-if="isLoading"
        role="status"
        class="text-sm text-muted-foreground"
      >
        {{ i18n.t('common.loading') }}
      </p>
      <p
        v-if="isPermissionNeeded"
        class="text-sm text-muted-foreground"
      >
        {{ i18n.t(`${jobType}.permissionHelp`) }}
      </p>
      <p
        v-if="pageError"
        role="alert"
        class="text-sm text-destructive"
      >
        {{ pageError }}
      </p>
      <ul
        v-if="items.length"
        class="divide-y divide-border rounded-lg border border-border"
      >
        <li
          v-for="(item, index) in items"
          :key="`${item.request.postId}/${item.request.mediaIndex}`"
          class="px-4 py-3"
        >
          <div
            class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
          >
            <a
              :href="`https://x.com/i/status/${item.request.postId}`"
              target="_blank"
              rel="noreferrer"
              class="inline-flex items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
            >
              {{ item.request.author ? `@${item.request.author} · ` : ''
              }}{{
                i18n.t(
                  item.request.kind === 'poster'
                    ? 'image.posterNumber'
                    : `${jobType}.number`,
                  [item.request.mediaIndex],
                )
              }}
              <UiIcon
                name="external"
                class="size-3 text-muted-foreground"
              />
            </a>
            <span
              v-if="item.state.status === 'complete'"
              role="status"
              class="inline-flex items-center gap-1.5 text-xs font-medium"
            >
              <UiIcon
                name="check"
                class="size-3.5 text-primary"
              />
              {{ i18n.t('download.state.complete') }}
            </span>
            <Button
              @click="retry(index, $event)"
              v-else-if="
                item.state.status === 'duplicate'
                || item.state.status === 'failed'
                || item.state.status === 'cancelled'
              "
              :disabled="isRunning"
              size="sm"
              variant="outline"
            >
              {{
                i18n.t(
                  item.state.status === 'duplicate'
                    ? 'download.again'
                    : 'common.retry',
                )
              }}
            </Button>
          </div>
          <p
            v-if="item.state.status === 'complete'"
            class="mt-1 break-all text-xs text-muted-foreground"
          >
            {{ item.state.filename }}
            <span v-if="item.state.size && item.state.size !== 'orig'">
              · {{ i18n.t('image.fallback', [item.state.size]) }}</span
            >
          </p>
          <p
            v-else-if="item.state.status === 'failed'"
            role="alert"
            class="mt-1 text-xs text-destructive"
          >
            {{ item.state.message }}
          </p>
          <div
            v-else-if="item.state.status === 'active'"
            class="mt-2 space-y-1"
          >
            <p
              role="status"
              class="text-xs text-muted-foreground"
            >
              {{
                typeof item.state.progress === 'string'
                  ? i18n.t(`${jobType}.${item.state.progress}`)
                  : i18n.t('gif.encoding')
              }}
            </p>
            <progress
              v-if="typeof item.state.progress !== 'string'"
              :value="item.state.progress.completed"
              :max="item.state.progress.total"
              :aria-label="i18n.t('gif.encoding')"
              class="block h-2 w-full accent-primary"
            />
          </div>
          <p
            v-else
            class="mt-1 text-xs text-muted-foreground"
          >
            {{ getItemStatusLabel(item.state.status) }}
          </p>
        </li>
      </ul>
      <Button
        @click="cancelJob"
        v-if="isRunning"
        variant="outline"
      >
        {{ i18n.t('common.cancel') }}
      </Button>
      <Button
        @click="start"
        v-else-if="canStart"
      >
        {{ i18n.t(`${jobType}.start`) }}
      </Button>
    </section>
  </main>
</template>
