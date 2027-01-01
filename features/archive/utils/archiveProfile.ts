import * as v from 'valibot'
import { browser } from '#imports'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { ArchiveProfileSchema } from '~/schemas/archive/model'
import { extractProfileHandleFromUrl } from './sources/pageCapture'
import type { ArchiveTask } from '~/schemas/archive/model'

/**
 * Reads the top frame's profile and checks it against the tab URL when available.
 *
 * @param tabId - Browser tab expected to display the profile.
 * @returns The validated profile, or undefined for an unavailable or mismatched tab.
 */
export async function readTabProfile(tabId?: number) {
  if (tabId === undefined) {
    return
  }

  const tab = await browser.tabs.get(tabId).catch(() => undefined)
  const route = extractProfileHandleFromUrl(tab?.url)

  if (!tab || (tab.url && !route)) {
    return
  }

  const raw: unknown = await browser.tabs
    .sendMessage(tabId, { type: ARCHIVE_MESSAGES.getProfile }, { frameId: 0 })
    .catch(() => undefined)
  const parsed = v.safeParse(ArchiveProfileSchema, raw)

  if (
    parsed.success
    && (!route || parsed.output.author.toLowerCase() === route)
  ) {
    return parsed.output
  }
}

/**
 * Binds the current scan run to a profile tab after verifying its account.
 *
 * @param task - Archive task whose account must match the displayed profile.
 * @param tabId - Profile tab to associate with the scan.
 * @throws A closed error if the profile is missing, mismatched or declines the binding.
 */
export async function bindArchiveProfile(task: ArchiveTask, tabId?: number) {
  const profile = await readTabProfile(tabId)

  if (
    tabId === undefined
    || !profile
    || task.profile.userId !== profile.userId
  ) {
    throw new Error('closed')
  }

  task.profile = profile
  task.tabId = tabId
  const bound: unknown = await browser.tabs.sendMessage(
    tabId,
    {
      type: ARCHIVE_MESSAGES.bindProfile,
      profile,
      id: task.id,
      run: task.run,
      text: task.options.text,
    },
    { frameId: 0 },
  )

  if (bound !== true) {
    throw new Error('closed')
  }
}
