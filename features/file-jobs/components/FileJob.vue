<script lang="ts" setup>
import { isString } from '@ntnyq/utils'
import { i18n } from '#i18n'
import TaskCard from '~/components/shared/TaskCard.vue'
import { Button } from '~/components/ui/button'
import { Progress } from '~/components/ui/progress'
import { getProgressPercent } from '~/utils/ui/progress'
import { useFileJobRunner } from '../composables/useFileJobRunner'

/**
 * Per-item progress and user actions for this tab's conversion job.
 */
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
  collectGif,
} = useFileJobRunner()
</script>

<template>
  <TaskCard :title="i18n.t('gif.title')">
    <template #icon>
      <span
        class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary"
      >
        <UiIcon
          name="download"
          class="size-5"
        />
      </span>
    </template>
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
      {{ i18n.t('gif.permissionHelp') }}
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
            }}{{ i18n.t('gif.number', [item.request.mediaIndex]) }}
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
              item.state.status === 'failed'
              || item.state.status === 'cancelled'
            "
            :disabled="isRunning"
            size="sm"
            variant="outline"
          >
            {{ i18n.t('common.retry') }}
          </Button>
        </div>
        <p
          v-if="item.state.status === 'complete'"
          class="mt-1 break-all text-xs text-muted-foreground"
        >
          {{ item.state.filename }}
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
              isString(item.state.progress)
                ? i18n.t(`gif.${item.state.progress}`)
                : i18n.t('gif.encoding')
            }}
          </p>
          <Progress
            v-if="!isString(item.state.progress)"
            :model-value="
              getProgressPercent(
                item.state.progress.completed,
                item.state.progress.total,
              )
            "
            :aria-label="i18n.t('gif.encoding')"
          />
        </div>
        <p
          v-else
          class="mt-1 text-xs text-muted-foreground"
        >
          {{
            i18n.t(
              item.state.status === 'pending'
                ? 'download.state.queued'
                : 'download.state.cancelled',
            )
          }}
        </p>
        <div
          v-if="
            item.state.status === 'complete'
            && (item.state.gif || item.state.collection)
          "
          class="mt-2 flex flex-wrap items-center gap-2"
        >
          <Button
            @click="collectGif(index, $event)"
            v-if="item.state.gif"
            :disabled="item.state.collection === 'busy'"
            size="sm"
            variant="outline"
            >{{ i18n.t('memes.collect') }}</Button
          >
          <span
            v-if="item.state.collection"
            role="status"
            class="text-xs text-muted-foreground"
            >{{
              item.state.collection === 'busy'
                ? i18n.t('common.loading')
                : i18n.t(`memes.${item.state.collection}`)
            }}</span
          >
        </div>
      </li>
    </ul>
    <template
      v-if="isRunning || canStart"
      #actions
      ><Button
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
        {{ i18n.t('gif.start') }}
      </Button>
    </template>
  </TaskCard>
</template>
