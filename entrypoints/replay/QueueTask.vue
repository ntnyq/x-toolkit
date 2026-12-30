<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import TaskCard from '~/components/shared/TaskCard.vue'
import { Button } from '~/components/ui/button'
import { Progress } from '~/components/ui/progress'
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { REPLAY_MESSAGES } from '~/schemas/replay/messageTypes'
import { HlsJobSchema } from '~/schemas/replay/queue'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import { getProgressPercent } from '~/utils/ui/progress'
import { useReplayDownload } from './useReplayDownload'
import type { TaskUpdate } from '~/schemas/download/task'
import type { HlsJob } from '~/schemas/replay/queue'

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

    if (state?.phase === DOWNLOAD_PHASES.fetching) {
      return i18n.t('replay.fetching', [state.completed, state.total])
    }

    return i18n.t(`replay.${state?.phase ?? DOWNLOAD_PHASES.validating}`)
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
    type: REPLAY_MESSAGES.updateHlsJob,
    update,
  })

  return v.is(AcknowledgementSchema, response)
}

function cancelTask() {
  if (!isRunning.value) {
    return finish({ state: DOWNLOAD_STATES.cancelled })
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
      v.object({
        type: v.literal(DOWNLOAD_MESSAGES.cancelQueueTask),
        id: v.literal(id),
      }),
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
    await finish({ state: DOWNLOAD_STATES.complete, ...saved })
  } else if (progress.value?.phase === DOWNLOAD_STATES.cancelled) {
    await finish({ state: DOWNLOAD_STATES.cancelled })
  } else {
    await finish({
      state: DOWNLOAD_STATES.interrupted,
      error: errorMessage.value || i18n.t('replay.failed'),
    })
  }
}

watch(progress, state => {
  if (
    !state
    || finished
    || state.phase === DOWNLOAD_STATES.complete
    || state.phase === DOWNLOAD_STATES.cancelled
  ) {
    return
  }

  if (
    state.phase === DOWNLOAD_PHASES.fetching
    && state.completed
    && Date.now() - lastReport < 300
  ) {
    return
  }

  lastReport = Date.now()
  // Rendition objects include private child URLs. Only send phase and counts.
  const counts =
    state.phase === DOWNLOAD_PHASES.fetching
      ? { phase: state.phase, completed: state.completed, total: state.total }
      : { phase: state.phase }

  report({ state: DOWNLOAD_STATES.inProgress, progress: counts })
    .then(ok => {
      if (!ok) {
        cancel()
      }
    })
    .catch(cancel)
})

onMounted(async () => {
  browser.runtime.onMessage.addListener(onMessage)

  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: REPLAY_MESSAGES.claimHlsJob,
    })
    const parsed = v.safeParse(
      v.object({ ok: v.literal(true), job: HlsJobSchema }),
      response,
    )

    if (!parsed.success || finished) {
      failure.value = i18n.t('video.sourceUnavailable')
      await finish({
        state: DOWNLOAD_STATES.interrupted,
        error: 'sourceUnavailable',
      })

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
      await report({
        state: DOWNLOAD_STATES.inProgress,
        progress: { phase: DOWNLOAD_PHASES.permission },
      })
    }
  } catch {
    failure.value = i18n.t('replay.failed')
    await finish({
      state: DOWNLOAD_STATES.interrupted,
      error: 'downloadFailed',
    })
  }
})
onScopeDispose(() => browser.runtime.onMessage.removeListener(onMessage))
window.addEventListener(
  'pagehide',
  () => {
    if (!finished && job.value) {
      stop()
      report({
        state: DOWNLOAD_STATES.interrupted,
        error: 'downloadFailed',
      }).catch(stop)
    }
  },
  { once: true },
)
</script>

<template>
  <TaskCard :title="i18n.t('video.downloadHls')">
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
    <Progress
      v-if="progress?.phase === DOWNLOAD_PHASES.fetching"
      :model-value="getProgressPercent(progress.completed, progress.total)"
      :aria-label="label"
    />
    <template
      v-if="job && !failure"
      #actions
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
    </template>
  </TaskCard>
</template>
