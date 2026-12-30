import * as v from 'valibot'
import { browser } from '#imports'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { ReplySchema } from '~/schemas/bookmarks/model'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { PageMediaSnapshotSchema } from '~/schemas/media/snapshot'
import { BOOKMARK_FRAGMENT } from '../constants'
import { createPageTracker } from './capture'
import { scheduleSourceExpiry } from './expiry'
import {
  commit,
  createAccount,
  describeMedia,
  openLibrary,
  savePage,
  withAccountLock,
} from './repository'
import type {
  Account,
  Page,
  Run,
  StoredBookmark,
} from '~/schemas/bookmarks/model'

/**
 * Pause after one minute without new bookmarks on a visible timeline.
 */
const IDLE_TIMEOUT_MS = 60_000

/**
 * All controls belong to the initiating library document.
 */
export function createControls() {
  return {
    paused: false,
    stopped: false,
    waiting: false,
    idle: false,
    tabId: 0,
    runId: '',
  }
}

/**
 * Open a fresh navigation so an already-scrolled list cannot masquerade as the first page.
 * @param path - X route bound to the new document.
 * @param active - Keep single-post refreshes in the background. Scrolling a list requires a visible tab.
 */
async function openSource(path: string, active = true) {
  const run = crypto.randomUUID()
  const url = `https://x.com${path}${BOOKMARK_FRAGMENT}${run}`
  const tab = await browser.tabs.create({ url, active })

  if (tab.id === undefined || tab.incognito) {
    throw new Error('private')
  }

  const id = tab.id
  let documentId: string | undefined

  return {
    id,
    run,
    async read(
      viewerId?: string,
      action: 'read' | 'scroll' | 'verify' = 'read',
    ) {
      const current = await browser.tabs.get(id)

      if (
        current.incognito
        || (current.status === 'complete' && current.url && current.url !== url)
      ) {
        throw new Error('interrupted')
      }

      const result = await browser.tabs
        .sendMessage(
          id,
          {
            type:
              action === 'verify'
                ? BOOKMARK_MESSAGES.verifyBookmarks
                : BOOKMARK_MESSAGES.readBookmarks,
            path,
            run,
            scroll: action === 'scroll',
            viewerId,
          },
          { frameId: 0 },
        )
        .catch(() => undefined)

      if (!result) {
        if (documentId) {
          throw new Error('interrupted')
        }

        return
      }

      const reply = v.parse(ReplySchema, result)

      documentId ??= reply.documentId

      if (documentId !== reply.documentId) {
        throw new Error('interrupted')
      }

      if (viewerId && reply.viewer.viewerId !== viewerId) {
        throw new Error('mismatch')
      }

      if (reply.failed) {
        throw new Error('failed')
      }

      return reply
    },
    async close() {
      // An immediate stop can beat content script registration. Allow up to
      // four more 500 ms polls only before the first document is identified.
      const retries = documentId ? 0 : 4

      for (let attempt = 0; attempt <= retries; attempt++) {
        let current: unknown

        try {
          current = await browser.tabs.sendMessage(
            id,
            {
              type: BOOKMARK_MESSAGES.checkBookmarks,
              path,
              run,
              scroll: false,
            },
            { frameId: 0 },
          )
        } catch {
          if (
            attempt === retries
            || !(await browser.tabs.get(id).catch(() => undefined))
          ) {
            return
          }

          await waitForPage()
          continue
        }

        // The bridge checks the path and random fragment. A replacement
        // document must survive even if it reuses the original URL.
        if (
          v.is(ReplySchema.entries.documentId, current)
          && (!documentId || current === documentId)
        ) {
          await browser.tabs.remove(id).catch(() => undefined)
        }

        return
      }
    },
  }
}

/**
 * Polling stops when the extension page closes.
 */
function waitForPage() {
  return new Promise(resolve => setTimeout(resolve, 500))
}

/**
 * Identify the active account before asking the user to authorize a scan.
 */
export async function identifyViewer() {
  const source = await openSource('/home')

  try {
    const until = Date.now() + 30000

    while (Date.now() < until) {
      await waitForPage()
      const reply = await source.read()

      if (reply?.path) {
        return {
          ...reply.viewer,
          path: reply.path,
        }
      }
    }

    throw new Error('login')
  } finally {
    await source.close()
  }
}

/**
 * Move only after a committed page and retain partial results on interruption.
 * @param sourceAccount - Verified account and bookmark route.
 * @param controls - Mutable controls shared with the active scan.
 * @param progress - Publishes durable account snapshots.
 * @throws A storage error when the final summary cannot fit in the library.
 */
export async function collect(
  sourceAccount: Awaited<ReturnType<typeof identifyViewer>>,
  controls: ReturnType<typeof createControls>,
  progress: (account: Account) => void,
) {
  const { path, ...viewer } = sourceAccount

  return withAccountLock(viewer.viewerId, async () => {
    const db = await openLibrary()
    const account =
      (await db.get('accounts', viewer.viewerId)) ?? createAccount(viewer)
    const source = await openSource(path)

    controls.tabId = source.id
    controls.runId = source.run
    const seen = new Map<string, string>()
    const track = createPageTracker()
    const started = Date.now()
    let run: Run = {
      id: source.run,
      started,
      at: started,
      pages: 0,
      added: 0,
      updated: 0,
      existing: 0,
      skipped: 0,
      status: 'interrupted',
    }
    let current = { ...account, handle: viewer.handle }
    let deadline = started + IDLE_TIMEOUT_MS
    let pending: Page | undefined

    try {
      while (!controls.stopped) {
        await waitForPage()

        if (controls.stopped) {
          break
        }

        const reply = await source.read(
          viewer.viewerId,
          controls.paused || pending ? 'verify' : run.pages ? 'scroll' : 'read',
        )

        if (controls.stopped) {
          break
        }

        // Pause may arrive while the content script is returning a page. Keep
        // that page until the same account and document are verified on resume.
        pending ??= reply?.page
        controls.waiting = !!reply && !reply.visible

        if (controls.paused || controls.waiting) {
          deadline = Date.now() + IDLE_TIMEOUT_MS
          continue
        }

        if (Date.now() > deadline) {
          controls.idle = true
          controls.paused = true
          deadline = Date.now() + IDLE_TIMEOUT_MS
          continue
        }

        if (!pending) {
          continue
        }

        const page = pending

        pending = undefined
        const step = track(page)

        if (step === 'duplicate') {
          continue
        }

        if (step === 'gap') {
          run.status = 'gap'
          break
        }

        const count = seen.size
        const saved = await savePage(current, run, page, seen)

        if (page.posts.some(post => post.media.length)) {
          await scheduleSourceExpiry()
        }

        run = saved.run
        current = saved.account
        progress(current)

        if (seen.size > count) {
          deadline = Date.now() + IDLE_TIMEOUT_MS
        }

        if (step === 'end' || step === 'partial') {
          run = { ...run, status: step === 'end' ? 'end' : 'gap' }
          break
        }
      }

      if (controls.stopped) {
        run = { ...run, status: 'stopped' }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : ''

      run = {
        ...run,
        status:
          reason === 'mismatch' || reason === 'failed'
            ? reason
            : error instanceof DOMException
                && error.name === 'QuotaExceededError'
              ? 'storage'
              : 'interrupted',
      }
    } finally {
      await source.close()
    }

    if (!run.pages && run.status === 'mismatch') {
      throw new Error('mismatch')
    }

    const result = await commit({
      ...current,
      runs: [run, ...current.runs.filter(item => item.id !== run.id)].slice(
        0,
        20,
      ),
    }).catch((error: unknown) => {
      // Already committed pages survive even when the summary cannot be written.
      // The caller reloads the durable account and displays the storage error.
      if (
        run.status === 'storage'
        || (error instanceof DOMException
          && error.name === 'QuotaExceededError')
      ) {
        throw new Error('storage', { cause: error })
      }

      throw error
    })

    progress(result)
  })
}

/**
 * Refresh only known media positions from a newly verified original-post document.
 */
export async function refreshSources(account: Account, row: StoredBookmark) {
  return withAccountLock(account.viewerId, async () => {
    const source = await openSource(`/${row.author}/status/${row.id}`, false)

    try {
      const until = Date.now() + 30000

      while (Date.now() < until) {
        await waitForPage()

        if (!(await source.read(account.viewerId))) {
          continue
        }

        const snapshot = v.safeParse(
          PageMediaSnapshotSchema,
          await browser.tabs.sendMessage(
            source.id,
            { type: CAPTURE_MESSAGES.getPageVideos },
            { frameId: 0 },
          ),
        )
        const post =
          snapshot.success && snapshot.output.posts.find(p => p.id === row.id)

        if (!post || !post.media.length) {
          continue
        }

        const observed = describeMedia({ ...row, media: post.media })

        if (
          observed.length !== row.media.length
          || observed.some(
            (m, i) =>
              m.id !== row.media[i]?.id
              || m.kind !== row.media[i]?.kind
              || m.source !== row.media[i]?.source,
          )
        ) {
          continue
        }

        await source.read(account.viewerId)

        const updated = await commit(
          account,
          [{ ...row, expires: Date.now() + 3600000 }],
          [],
          new Map([[row.id, post.media]]),
        )

        await scheduleSourceExpiry()

        return updated
      }

      throw new Error('failed')
    } finally {
      await source.close()
    }
  })
}
