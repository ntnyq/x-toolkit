import * as v from 'valibot'
import { buildFilename } from '~/features/preferences/filename'
import { saveBlob } from '~/utils/download/saveBlob'
import { send } from './client'
import type { Task } from '~/schemas/archive/model'
import type { LocalData } from './sources/localArchive'

export async function runLocal(
  task: Task,
  data: LocalData,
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

      await send({
        type: 'archive-local',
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
    const { items } = await send({
      type: 'archive-claim',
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
    const entry = data.attachments.get([postId, index, format].join(':'))
    let result

    if (entry) {
      try {
        const extension = entry.name.split('.').at(-1)?.toLowerCase()
        const file = await entry.read()
        const post = posts.get(postId)

        if (!post || !extension || !file.size) {
          throw new Error('invalid')
        }

        const filename = buildFilename(
          {
            postId,
            mediaIndex: index,
            createdAt: post.createdAt,
            author: post.author,
          },
          task.settings.filenameTemplate,
          {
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

        result = { nativeId: saved.id, bytes: file.size, path }
      } catch {
        // A single damaged attachment must not prevent saving the rest of the package.
      }
    }

    await send({
      type: 'archive-saved',
      id,
      run,
      submission,
      result,
      missing: !entry,
    })
  }
}
