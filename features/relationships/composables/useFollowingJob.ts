import * as v from 'valibot'
import { computed, onUnmounted, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { UNFOLLOW_JOB_KEY } from '../constants/batch'
import { FOLLOWING_JOB_KEY, SYNC_STATES } from '../constants/job'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { UnfollowJobSchema } from '../schemas/batch'
import { FollowingJobSchema } from '../schemas/job'
import type { BATCH_ACTIONS } from '../constants/batch'

/**
 * Subscribe before reading so a late initial read cannot overwrite newer progress.
 * @template T - Validated session data.
 * @param key - Extension session storage key.
 * @param schema - Validator for the worker's progress updates.
 * @returns Reactive state cleared when the key disappears.
 */
function useSessionJob<T>(key: string, schema: v.GenericSchema<unknown, T>) {
  const job = shallowRef<T>()

  if (!browser.extension?.inIncognitoContext) {
    const area = browser.storage.session
    const apply = (value: unknown) => {
      const parsed = v.safeParse(schema, value)

      job.value = parsed.success ? parsed.output : undefined
    }
    let hasSessionChanged = false
    const onChanged: Parameters<
      typeof area.onChanged.addListener
    >[0] = changes => {
      if (key in changes) {
        hasSessionChanged = true
        apply(changes[key]?.newValue)
      }
    }

    area.onChanged.addListener(onChanged)
    onUnmounted(() => {
      return area.onChanged.removeListener(onChanged)
    })
    area.get(key).then(data => {
      if (!hasSessionChanged) {
        apply(data[key])
      }
    })
  }

  return job
}

/**
 * Observe mutually exclusive sync and unfollow tasks from either extension surface.
 * @returns Live jobs, the last report and run-specific controls.
 */
export function useFollowingJob() {
  const job = useSessionJob(FOLLOWING_JOB_KEY, FollowingJobSchema)
  const run = computed(() =>
    job.value?.state === SYNC_STATES.running
    || job.value?.state === SYNC_STATES.paused
      ? job.value
      : undefined,
  )
  const report = useSessionJob(UNFOLLOW_JOB_KEY, UnfollowJobSchema)

  // A popup opened outside X can be the first extension activity after browser startup.
  if (!browser.extension?.inIncognitoContext) {
    browser.runtime
      .sendMessage({ type: RELATIONSHIP_MESSAGES.restoreBatch })
      .catch(() => undefined)
  }

  const batch = computed(() =>
    report.value?.isFinished ? undefined : report.value,
  )
  const batchProgress = computed(() => {
    const current = report.value

    if (!current) {
      return ''
    }

    const counts = {
      success: 0,
      failed: 0,
      skipped: 0,
      unconfirmed: 0,
      limited: 0,
    }

    for (const outcome of current.outcomes) {
      counts[outcome]++
    }

    return i18n.t('unfollow.progress', [
      String(current.outcomes.length - counts.unconfirmed),
      String(current.targets.length),
      String(counts.success),
      String(counts.failed),
      String(counts.skipped),
      String(counts.unconfirmed),
      String(counts.limited),
    ])
  })

  /**
   * Scope the requested action to the currently displayed batch.
   * @param action - Explicit pause, resume or cancellation.
   */
  function controlBatch(
    action: (typeof BATCH_ACTIONS)[keyof typeof BATCH_ACTIONS],
  ) {
    if (batch.value) {
      return browser.runtime.sendMessage({
        type: RELATIONSHIP_MESSAGES.controlBatch,
        id: batch.value.id,
        action,
      })
    }
  }

  /**
   * Pause only the running scan displayed in this view.
   */
  function pauseSync() {
    if (run.value?.state === SYNC_STATES.running) {
      return browser.runtime.sendMessage({
        type: RELATIONSHIP_MESSAGES.pauseSync,
        id: run.value.id,
      })
    }
  }

  /**
   * Resume the saved job only on an explicit action in a trusted view.
   */
  function resumeSync() {
    if (run.value?.state === SYNC_STATES.paused) {
      return browser.runtime.sendMessage({
        type: RELATIONSHIP_MESSAGES.resumeSync,
        id: run.value.id,
      })
    }
  }

  /**
   * Cancel only the run that was visible when the button was pressed.
   */
  function stop() {
    if (run.value) {
      return browser.runtime.sendMessage({
        type: RELATIONSHIP_MESSAGES.stopSync,
        id: run.value.id,
      })
    }
  }

  return {
    report,
    batch,
    batchProgress,
    controlBatch,
    job,
    run,
    pauseSync,
    resumeSync,
    stop,
  }
}
