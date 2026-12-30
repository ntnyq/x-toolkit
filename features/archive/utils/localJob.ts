import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { buildFilename } from '~/features/preferences/utils/filename'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { saveBlob } from '~/utils/download/saveBlob'
import { selectPreferredVariant } from '~/utils/video/variants'
import { sendArchiveRequest } from './client'
import { getAttachmentKey } from './sources/localArchive'
import type { ArchiveTask } from '~/schemas/archive/model'
import type { LocalArchiveData } from '../types'

/**
 * Resumes a matching local import and saves claimed attachments one at a time.
 *
 * @param task - Scan position and download settings for the current run.
 * @param data - Selected archive whose fingerprint must match the checkpoint.
 * @param signal - Stops further claims and cancels an active save.
 */
export async function runLocalArchiveTask(
  task: ArchiveTask,
  data: LocalArchiveData,
  signal: AbortSignal,
) {
  const { id, run } = task

  if (task.checkpoint.fingerprint !== data.fingerprint) {
    throw new Error('invalid')
  }

  if (task.scan === 'scanning') {
    for (
      let position = task.checkpoint.position;
      position < data.posts.length;
      position += 50
    ) {
      signal.throwIfAborted()
      const posts = data.posts.slice(position, position + 50)

      await sendArchiveRequest({
        type: ARCHIVE_MESSAGES.local,
        id,
        run,
        position,
        posts,
        end: position + posts.length === data.posts.length,
      })
    }
  }

  if (task.download !== 'downloading') {
    return
  }

  const posts = new Map(data.posts.map(post => [post.id, post]))

  while (!signal.aborted) {
    const { items } = await sendArchiveRequest({
      type: ARCHIVE_MESSAGES.claim,
      id,
      run,
      fingerprint: data.fingerprint,
    })
    const item = items?.[0]

    if (item?.status === 'skipped') {
      continue
    }

    if (!item?.submission) {
      return
    }

    const { submission, index, format, postId } = item
    const post = posts.get(postId)
    const media = post?.media[index - 1]
    const isImage =
      format === MEDIA_KINDS.photo || format === MEDIA_KINDS.poster
    const variant =
      !isImage && media
        ? selectPreferredVariant(media.variants, task.settings.quality)
        : undefined
    const entry = data.attachments.get(
      getAttachmentKey(postId, index, format, variant?.url),
    )
    let result

    if (entry) {
      try {
        const extension = entry.name.split('.').at(-1)?.toLowerCase()
        const file = await entry.read()

        if (!post || !extension || !file.size) {
          throw new Error('invalid')
        }

        const filename = buildFilename(
          {
            type: isImage
              ? DOWNLOAD_MESSAGES.downloadImage
              : DOWNLOAD_MESSAGES.downloadVideo,
            postId,
            mediaIndex: index,
            createdAt: post.createdAt,
            author: post.author,
            sourceAuthor: media?.sourceAuthor ?? post.originalAuthor,
            sourcePostId: media?.sourcePostId ?? post.originalId,
          },
          task.settings.filenameTemplate,
          {
            dimensions: variant,
            extension: v.is(
              v.picklist(['gif', 'webp', 'png', 'mp4']),
              extension,
            )
              ? extension
              : 'jpg',
          },
        )
        const path = item.directory + filename
        const saved = await saveBlob(file, {
          filename: path,
          saveAs: task.settings.saveAs,
          signal,
        })

        result = { nativeId: saved.id, bytes: file.size, path: saved.savedPath }
      } catch {
        // A single damaged attachment must not prevent saving the rest of the package.
      }
    }

    await sendArchiveRequest({
      type: ARCHIVE_MESSAGES.saved,
      id,
      run,
      submission,
      result,
      missing: !entry,
    })
  }
}
