<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { useTheme } from '~/composables/useTheme'
import { HlsJobSchema } from '~/schemas/replay/queue'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import { useReplayDownload } from './useReplayDownload'
import type { TaskUpdate } from '~/schemas/download/task'
import type { HlsJob } from '~/schemas/replay/queue'

const { themeStyle } = useTheme()

const needsPermission = shallowRef(false)
const failure = shallowRef('')

const {
  job,
  label,
  isRunning,
  progress,
  errorMessage,
  cancel,
  startReplayDownload,
  startAuthorizedDownload,
} = useQueuedHls()
const id = Number(location.hash.slice('#queue/'.length))
let finished = false
let lastReport = 0

function useQueuedHls() {
  const job = shallowRef<HlsJob>()
  const {
    isRunning,
    progress,
    errorMessage,
    cancel,
    startReplayDownload,
    startAuthorizedDownload,
  } = useReplayDownload({
    getSource: () => job.value?.video,
    quality: computed(() => job.value?.quality ?? 'highest'),
    getPreferences: () => job.value,
    getRendition: () => job.value?.rendition,
  })

  const label = computed(() => {
    const state = progress.value

    if (state?.phase === 'fetching') {
      return i18n.t('replay.fetching', [state.completed, state.total])
    }

    return i18n.t(`replay.${state?.phase ?? 'validating'}`)
  })

  return {
    job,
    label,
    isRunning,
    progress,
    errorMessage,
    cancel,
    startReplayDownload,
    startAuthorizedDownload,
  }
}

async function report(update: TaskUpdate) {
  const response: unknown = await browser.runtime.sendMessage({
    type: 'update-hls-job',
    update,
  })

  return v.is(AcknowledgementSchema, response)
}

function cancelTask() {
  if (!isRunning.value) {
    return finish({ state: 'cancelled' })
  }

  cancel()
}

function stop() {
  finished = true
  cancel()
}

function onMessage(
  message: unknown,
  sender: { id?: string; tab?: unknown },
  respond: (response: unknown) => void,
) {
  if (
    sender.id === browser.runtime.id
    && !sender.tab
    && v.is(
      v.object({ type: v.literal('cancel-queue-task'), id: v.literal(id) }),
      message,
    )
  ) {
    respond({ ok: true })

    if (isRunning.value) {
      cancel()
    } else {
      stop()
      window.close()
    }
  }
}

async function finish(update: TaskUpdate) {
  if (finished) {
    return
  }

  stop()

  try {
    await report(update)
  } finally {
    window.close()
  }
}

async function run(event?: MouseEvent) {
  if (finished || (event && !event.isTrusted)) {
    return
  }

  needsPermission.value = false
  const saved = await (event
    ? startReplayDownload(event)
    : startAuthorizedDownload())

  if (saved) {
    await finish({ state: 'complete', ...saved })
  } else if (progress.value?.phase === 'cancelled') {
    await finish({ state: 'cancelled' })
  } else {
    await finish({
      state: 'interrupted',
      error: errorMessage.value || i18n.t('replay.failed'),
    })
  }
}

watch(progress, state => {
  if (
    !state
    || finished
    || state.phase === 'complete'
    || state.phase === 'cancelled'
  ) {
    return
  }

  if (
    state.phase === 'fetching'
    && state.completed
    && Date.now() - lastReport < 300
  ) {
    return
  }

  lastReport = Date.now()
  // Rendition objects include private child URLs. Only send phase and counts.
  const counts =
    state.phase === 'fetching'
      ? { phase: state.phase, completed: state.completed, total: state.total }
      : { phase: state.phase }

  report({ state: 'in_progress', progress: counts })
    .then(ok => {
      if (!ok) {
        cancel()
      }
    })
    .catch(cancel)
})

onMounted(async () => {
  document.title = i18n.t('video.downloadHls')
  browser.runtime.onMessage.addListener(onMessage)

  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: 'claim-hls-job',
    })
    const parsed = v.safeParse(
      v.object({ ok: v.literal(true), job: HlsJobSchema }),
      response,
    )

    if (!parsed.success || finished) {
      failure.value = i18n.t('video.sourceUnavailable')
      await finish({ state: 'interrupted', error: 'sourceUnavailable' })

      return
    }

    job.value = parsed.output.job
    const granted = await browser.permissions.contains({
      origins: [`https://${new URL(job.value.video.playlist).hostname}/*`],
    })

    if (granted) {
      await run()
    } else {
      needsPermission.value = true
      await report({ state: 'in_progress', progress: { phase: 'permission' } })
    }
  } catch {
    failure.value = i18n.t('replay.failed')
    await finish({ state: 'interrupted', error: 'downloadFailed' })
  }
})
onScopeDispose(() => browser.runtime.onMessage.removeListener(onMessage))
window.addEventListener(
  'pagehide',
  () => {
    if (!finished && job.value) {
      stop()
      report({ state: 'interrupted', error: 'downloadFailed' }).catch(stop)
    }
  },
  { once: true },
)
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background px-4 py-8 text-foreground font-sans sm:py-14"
  >
    <section
      class="mx-auto max-w-lg space-y-5 rounded-xl border border-border bg-card p-5 sm:p-7"
    >
      <h1 class="text-xl font-semibold">{{ i18n.t('video.downloadHls') }}</h1>
      <p
        v-if="job"
        class="text-sm"
      >
        <template v-if="'post' in job.video">{{
          job.video.post.broadcastId
        }}</template
        ><template v-else
          >{{ job.video.author || job.video.postId }} ·
          {{ i18n.t('video.number', [job.video.mediaIndex]) }}</template
        >
      </p>
      <p
        v-if="failure"
        role="alert"
      >
        {{ failure }}
      </p>
      <p
        v-else
        role="status"
        class="text-sm text-muted-foreground"
      >
        {{ needsPermission ? i18n.t('replay.permissionDenied') : label }}
      </p>
      <progress
        v-if="progress?.phase === 'fetching'"
        :value="progress.completed"
        :max="progress.total"
        class="h-2 w-full accent-primary"
      />
      <div
        v-if="job && !failure"
        class="flex gap-2"
      >
        <Button
          @click="run"
          v-if="needsPermission"
          >{{ i18n.t('download.video') }}</Button
        >
        <Button
          @click="cancelTask"
          variant="outline"
          >{{ i18n.t('common.cancel') }}</Button
        >
      </div>
    </section>
  </main>
</template>
