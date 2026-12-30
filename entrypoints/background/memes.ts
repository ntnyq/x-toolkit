import * as v from 'valibot'
import { browser } from '#imports'
import { IMAGE_PERMISSION } from '~/features/file-jobs/constants'
import { fetchBestAvailableImage } from '~/features/file-jobs/utils/image'
import { PAGE_SIZE } from '~/features/memes/constants/limits'
import { MEME_MESSAGES } from '~/features/memes/constants/messages'
import { PickerRequestSchema } from '~/features/memes/messages'
import { storeImage } from '~/features/memes/utils/images'
import {
  markMemeUsed,
  readImage,
  readLibrary,
  searchMemes,
} from '~/features/memes/utils/library'
import { readPack } from '~/features/memes/utils/pack'
import { MemeKeySchema, PhotoRequestSchema } from '~/features/memes/utils/photo'
import { isXUrl } from '~/utils/video/identity'
import type { PhotoResultSchema } from '~/features/memes/utils/photo'
import type { Sender } from './historyTabs'

/**
 * Validated photo, stored in session storage only while permission is pending.
 */
type Photo = v.InferOutput<typeof PhotoRequestSchema>

/**
 * Keep the permission grant separate from download jobs sharing the same host.
 */
const GrantSchema = v.strictObject({ type: v.literal(MEME_MESSAGES.grant) })
/**
 * Restrict navigation to the extension library.
 */
const EditSchema = v.strictObject({
  type: v.literal(MEME_MESSAGES.edit),
  hash: MemeKeySchema,
})

/**
 * Select the tab-bound pending request without including post data in the URL.
 * @param tabId - Extension permission tab.
 */
export function getMemeKey(tabId: number) {
  return `memePhoto:${tabId}`
}

/**
 * Download and decode in the extension origin. Existing downloads remain independent.
 * @param photo - Verified post and canonical photo URL.
 */
async function savePhoto(
  photo: Photo,
): Promise<v.InferOutput<typeof PhotoResultSchema>> {
  const { file, extension } = await fetchBestAvailableImage(
    photo.url,
    new AbortController().signal,
  )
  const id = new URL(photo.url).pathname.split('/').at(-1)

  return storeImage(
    new File([file], `X-${id}.${extension}`, { type: file.type }),
    photo.postId,
  )
}

/**
 * Verify the exact requesting surface before fetching or navigating.
 * @param message - Untrusted runtime payload.
 * @param sender - Browser-supplied extension and tab identity.
 */
export async function handleMeme(message: unknown, sender: Sender) {
  const id = sender.tab?.id

  if (
    sender.id !== browser.runtime.id
    || sender.frameId !== 0
    || id === undefined
    || sender.tab?.incognito
  ) {
    return
  }

  const access = `${browser.runtime.getURL('/image-access.html')}#memes`

  if (v.is(GrantSchema, message)) {
    if (
      sender.url !== access
      || !(await browser.permissions.contains(IMAGE_PERMISSION))
    ) {
      return
    }

    const key = getMemeKey(id)
    const pending = (await browser.storage.session.get(key))[key]

    if (!v.is(PhotoRequestSchema, pending)) {
      return
    }

    await browser.storage.session.remove(key)

    return savePhoto(pending)
  }

  if (!isXUrl(sender.url)) {
    return
  }

  if (v.is(PickerRequestSchema, message)) {
    return handlePicker(message)
  }

  if (v.is(EditSchema, message)) {
    await browser.tabs.create({
      url: `${browser.runtime.getURL('/options.html')}#memes/${message.hash}`,
    })

    return {
      ok: true,
    }
  }

  if (!v.is(PhotoRequestSchema, message)) {
    return
  }

  if (await browser.permissions.contains(IMAGE_PERMISSION)) {
    return savePhoto(message)
  }

  const tab = await browser.tabs.create({ url: access })

  if (tab.id === undefined) {
    return
  }

  await browser.storage.session.set({ [getMemeKey(tab.id)]: message })

  return {
    status: 'permission',
  }
}

/**
 * Only the selected original crosses the runtime boundary. Base64 works in Chrome's JSON transport.
 * @param request - Validated top-frame picker operation.
 */
async function handlePicker(
  request: v.InferOutput<typeof PickerRequestSchema>,
) {
  switch (request.type) {
    case MEME_MESSAGES.import:
      try {
        const bytes = Uint8Array.from(
          atob(request.data),
          char => char.codePointAt(0) ?? 0,
        )

        // The same signature checks and storage transaction apply to both import surfaces.
        return await storeImage(new File([bytes], request.name))
      } catch (error) {
        return {
          status:
            error instanceof DOMException && error.name === 'QuotaExceededError'
              ? 'quota'
              : 'failed',
        }
      }
    case MEME_MESSAGES.manage:
      await browser.tabs.create({
        url: `${browser.runtime.getURL('/options.html')}#memes`,
      })

      return {
        ok: true,
      }
    case MEME_MESSAGES.used:
      await markMemeUsed(request.hash)

      return {
        ok: true,
      }
    case MEME_MESSAGES.list: {
      const { items, groups } = await readLibrary()
      // Give personal edits precedence when a cached image was saved locally.
      const pack = await readPack()

      for (const { item } of pack?.images ?? []) {
        const existing = items.find(image => image.hash === item.hash)

        if (existing) {
          existing.groups = [...new Set([...existing.groups, ...item.groups])]
        } else {
          items.push(item)
        }

        for (const name of item.groups) {
          if (!groups.includes(name)) {
            groups.push(name)
          }
        }
      }

      const { group, offset, query } = request
      const matches = searchMemes(
        items.filter(
          item =>
            group === null
            || (group ? item.groups.includes(group) : !item.groups.length),
        ),
        query,
      )

      // Put the imported item first even when older pins fill the first page.
      if (request.preferred) {
        const index = matches.findIndex(item => item.hash === request.preferred)

        if (index > 0) {
          matches.unshift(...matches.splice(index, 1))
        }
      }

      return {
        groups,
        items: matches
          .slice(offset, offset + PAGE_SIZE)
          .map(({ hash, name, pinned, gifFrames }) => ({
            gifFrames,
            hash,
            name,
            pinned,
          })),
        more: matches.length > offset + PAGE_SIZE,
      }
    }
    case MEME_MESSAGES.read: {
      let blob = await readImage(
        request.hash,
        request.original ? 'originals' : 'thumbnails',
      )

      if (!blob) {
        const image = (await readPack())?.images.find(
          ({ item }) => item.hash === request.hash,
        )

        blob = request.original ? image?.original : image?.thumbnail
      }

      if (!blob || blob.size > 10 * 1024 * 1024) {
        return
      }

      const bytes = new Uint8Array(await blob.arrayBuffer())
      const chunks: string[] = []

      // Keep each spread below engine argument limits.
      for (let i = 0; i < bytes.length; i += 16384) {
        chunks.push(String.fromCodePoint(...bytes.subarray(i, i + 16384)))
      }

      return {
        mime: blob.type,
        data: btoa(chunks.join('')),
      }
    }
  }
}
