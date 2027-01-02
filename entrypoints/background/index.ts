import { createDeferred, isUndefined } from '@ntnyq/utils'
import { browser, defineBackground } from '#imports'
import { registerAiService } from '~/features/ai/service'
import { createArchiveManager } from '~/features/archive/utils/archiveManager'
import { registerBackupService } from '~/features/backup/background'
import { SOURCE_EXPIRY_ALARM } from '~/features/bookmarks/constants'
import { scheduleSourceExpiry } from '~/features/bookmarks/utils/expiry'
import { saveCompletedLinks } from '~/features/bookmarks/utils/repository'
import {
  expireVisits,
  pruneDownloadLinks,
} from '~/features/browsing-history/utils/repository'
import { expireActivity } from '~/features/browsing/utils/clear'
import { expireDuplicates } from '~/features/browsing/utils/duplicateStore'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { downloadRecords } from '~/features/downloads/utils/downloadRecords'
import {
  concurrencySetting,
  readDownloadPreferences,
} from '~/features/preferences/utils/downloadPreferences'
import { saveRelationships } from '~/features/relationships/services/storage'
import { readVideoTitlePreferences } from '~/features/video-title/utils/preferences'
import { registerVisibilityService } from '~/features/visibility/background'
import { RECOVERY_PREFIX } from '~/features/visibility/constants/report'
import {
  removeRecovery,
  restoreRecoveryAlarms,
} from '~/features/visibility/utils/recoveryStorage'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { logger } from '~/utils/logger'
import { isXUrl } from '~/utils/video/identity'
import { normalizeVideoUrl } from '~/utils/video/variants'
import { createDownloadManager } from './downloadManager'
import { fileTasks } from './fileTasks'
import {
  getReplayQueueUrl,
  readCapturedReplay,
  readCapturedVideo,
} from './handlers/capture'
import { registerMessageRouter } from './router'

/**
 * Logger for extension lifecycle, runtime messages, and background operations.
 */
const log = logger.withTag('background')

/**
 * Registers extension lifecycle handlers and dispatches validated download messages to their task owners.
 */
export default defineBackground(() => {
  registerAiService()
  registerVisibilityService()
  const expiryAlarm = 'expire-browsing-history'

  function expireHistory() {
    return Promise.all([
      expireVisits(),
      scheduleSourceExpiry(),
      expireActivity(),
      expireDuplicates(),
      saveRelationships(),
    ]).catch(error => log.warn('Could not expire visits', error))
  }

  async function scheduleExpiry() {
    // Recompute local midnight each day so daylight-saving shifts do not accumulate.
    const midnight = new Date()

    midnight.setHours(24, 0, 0, 0)
    await browser.alarms.create(expiryAlarm, { when: midnight.getTime() })
  }

  browser.runtime.onStartup?.addListener(expireHistory)
  browser.runtime.onStartup?.addListener(() =>
    restoreRecoveryAlarms().catch(() => undefined),
  )
  browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name.startsWith(RECOVERY_PREFIX)) {
      restoreRecoveryAlarms(alarm.name).catch(() => undefined)
    }

    if (alarm.name === SOURCE_EXPIRY_ALARM) {
      scheduleSourceExpiry()
    }

    if (alarm.name === expiryAlarm) {
      expireHistory()
      scheduleExpiry().catch(error =>
        log.warn('Could not schedule history expiry', error),
      )
    }
  })
  // A browser restart may discard the alarm. Leave an existing deadline intact.
  browser.alarms
    .get(expiryAlarm)
    .then(alarm => {
      if (!alarm) {
        return scheduleExpiry()
      }
    })
    .catch(error => log.warn('Could not restore history expiry', error))

  registerBackupService()
  // Compare stable queue identities so byte progress never triggers an IndexedDB sweep.
  let retainedTasks: Map<number, number> | undefined
  // Persist final receipts only once per completion, including after a worker restart.
  let completedTasks = new Set<string>()

  async function resumeDownload(id: number) {
    const started = createDeferred<void>()
    const onChanged: Parameters<
      typeof browser.downloads.onChanged.addListener
    >[0] = delta => {
      if (
        delta.id === id
        && delta.state?.current === DOWNLOAD_STATES.inProgress
      ) {
        started.resolve()
      }
    }

    browser.downloads.onChanged.addListener(onChanged)

    try {
      // Firefox may keep the resume promise pending until the transfer finishes.
      await Promise.race([started.promise, browser.downloads.resume(id)])
    } finally {
      browser.downloads.onChanged.removeListener(onChanged)
    }
  }

  let scheduleArchiveUpdate: (() => void) | undefined
  const manager = createDownloadManager({
    files: fileTasks,
    async openHls(request, { id, sourceTabId, broadcastId }) {
      const source = await (
        broadcastId
          ? readCapturedReplay(sourceTabId, broadcastId)
          : readCapturedVideo(sourceTabId, request)
      ).catch(() => undefined)

      if (!source) {
        throw new Error('sourceUnavailable')
      }

      const granted = await browser.permissions.contains({
        origins: [`https://${new URL(source.playlist).hostname}/*`],
      })
      const tab = await browser.tabs.create({
        url: getReplayQueueUrl(id),
        active: !granted,
      })

      if (isUndefined(tab.id)) {
        throw new Error('actionFailed')
      }

      return tab.id
    },
    async ownsHlsTab({ id, tabId }) {
      return (
        (await browser.tabs.get(tabId).catch(() => undefined))?.url
        === getReplayQueueUrl(id)
      )
    },
    async cancelHls(id) {
      await browser.runtime
        .sendMessage({ type: DOWNLOAD_MESSAGES.cancelQueueTask, id })
        .catch(() => undefined)
    },
    /**
     * Reads the stored download records through the extension storage adapter.
     *
     * @returns A promise resolving to the persisted records.
     * @throws When reading extension storage fails.
     */
    readRecords: () => downloadRecords.getValue(),
    /**
     * Persists the manager's latest owned-download snapshot.
     *
     * @param records - Complete set of owned records to store.
     * @returns A promise resolving after the storage write.
     * @throws When writing extension storage fails.
     */
    async writeRecords(records) {
      await downloadRecords.setValue(records)
      scheduleArchiveUpdate?.()
      const completed = new Set<string>()
      const changes = records.filter(record => {
        if (record.state !== DOWNLOAD_STATES.complete) {
          return false
        }

        const key = `${String(record.queueId ?? record.id)}/${String(record.startedAt)}`

        completed.add(key)

        return !completedTasks.has(key)
      })

      try {
        await saveCompletedLinks(changes)
        completedTasks = completed
      } catch {
        log.warn('Could not update bookmark download receipts')
      }

      const current = new Map<number, number>()

      for (const record of records) {
        if (record.queueId && record.startedAt) {
          current.set(record.queueId, record.startedAt)
        }
      }

      if (
        !retainedTasks
        || [...retainedTasks].some(([id, time]) => current.get(id) !== time)
      ) {
        try {
          await pruneDownloadLinks(current)
        } catch (error) {
          retainedTasks = undefined
          log.warn('Could not remove obsolete history links', error)

          return
        }
      }

      retainedTasks = current
    },
    readPreferences: readDownloadPreferences,
    readVideoTitlePreferences,
    /**
     * Forwards validated save options to the native downloads API.
     *
     * @param options - Media URL and filename settings selected by the manager.
     * @returns The browser identifier of the new download.
     * @throws When the native API rejects the request.
     */
    download: options => browser.downloads.download(options),
    /**
     * Looks up a native download for the manager's ownership checks.
     *
     * @param id - Browser download identifier to query.
     * @param url - Original URL of the extension-owned transfer.
     * @returns Matching native download records when ownership still matches.
     * @throws When the native search fails.
     */
    async search(id, url) {
      return (await browser.downloads.search({ id })).filter(
        item =>
          item.byExtensionId === browser.runtime.id
          && normalizeVideoUrl(item.url) === url,
      )
    },
    /**
     * Forwards cancellation of an owned download to the browser.
     *
     * @param id - Browser download identifier already checked by the manager.
     * @returns A promise resolving after cancellation is accepted.
     * @throws When the native cancellation fails.
     */
    cancel: id => browser.downloads.cancel(id),
    pause: id => browser.downloads.pause(id),
    resume: resumeDownload,
  })

  /**
   * Advances persisted tasks even when every extension UI is closed.
   *
   * @param id - Optional changed native ID; omitted for startup or preference changes.
   */
  function refreshQueue(id?: number) {
    manager
      .refresh(id)
      .catch(error => log.warn('Could not refresh download queue', error))
  }

  const archive = createArchiveManager(manager, error =>
    log.warn('Archive operation failed', error),
  )

  scheduleArchiveUpdate = archive.scheduleArchiveUpdate
  archive.pauseDisconnectedTasks()
  // Resume pending archive work even when the download queue needs no storage write.
  archive.scheduleArchiveUpdate()
  browser.tabs.onUpdated?.addListener((id, change) => {
    if (change.status === 'complete' || change.url) {
      manager
        .releaseTab(id, true)
        .catch(error =>
          log.warn('Could not check download tab navigation', error),
        )
    }

    if (change.status === 'loading' || change.url) {
      archive.pauseDisconnectedTasks(
        id,
        change.status === 'loading' ? undefined : change.url,
      )
    }
  })
  browser.downloads.onChanged.addListener(delta => refreshQueue(delta.id))
  browser.downloads.onErased.addListener(id => refreshQueue(id))
  concurrencySetting.watch(() => refreshQueue())
  refreshQueue()

  const circle = registerMessageRouter(manager, archive)

  browser.tabs.onRemoved.addListener(tabId => {
    circle.releaseTab(tabId)
    removeRecovery(RECOVERY_PREFIX + tabId).catch(() => undefined)
    archive.pauseDisconnectedTasks(tabId)
    browser.storage.session
      .remove(`archivePage:${tabId}`)
      .catch(() => undefined)
    manager
      .releaseTab(tabId)
      .catch(error => log.warn('Could not release tab tasks', error))
    browser.storage.session.remove(`gifJob:${tabId}`).catch(error => {
      log.warn('Could not remove media task', error)
    })
  })

  browser.commands.onCommand.addListener(async command => {
    if (command !== 'toggleExtension') {
      return
    }

    const [tab] = await browser.tabs.query({
      active: true,
      currentWindow: true,
    })

    if (isUndefined(tab?.id) || !isXUrl(tab.url)) {
      return
    }

    try {
      await browser.tabs.sendMessage(tab.id, {
        type: CAPTURE_MESSAGES.togglePanel,
      })
    } catch {
      // An already-open tab needs a refresh after installation.
    }
  })

  browser.runtime.onInstalled.addListener(
    async ({ reason, previousVersion }) => {
      try {
        if (reason === 'update') {
          await scheduleSourceExpiry()
          await restoreRecoveryAlarms().catch(() => undefined)
        }

        if (reason === 'install') {
          await browser.tabs.create({
            url: browser.runtime.getURL('/welcome.html'),
          })

          return
        }

        if (
          reason !== 'update'
          || import.meta.env.DEV
          || previousVersion === browser.runtime.getManifest().version
        ) {
          return
        }

        await browser.tabs.create({
          url: browser.runtime.getURL('/changelog.html'),
        })
      } catch (error) {
        log.warn('Could not open the extension introduction page', error)
      }
    },
  )
})
