import * as v from 'valibot'
import { ArchiveProfileSchema } from '~/schemas/archive/model'
import { isRecord } from '~/utils/isRecord'
import { readField } from '~/utils/video/entities'
import { digest } from '../archiveFilter'
import { parseTweet } from './pageCapture'
import type { ArchivePost } from '~/schemas/archive/model'

interface Entry {
  name: string
  size: number
  read: () => Promise<Blob>
}
const mb = 1024 * 1024
const allowed =
  /^(?:account|(?:tweets?|note-tweet)(?:-part\d+)?)\.js$|^tweets?_media\/\d{1,25}-[\w-]+\.(?:mp4|gif|jpe?g|png|webp)$/i

export function dataPath(name: string) {
  if (/(?:^|\/)\.{1,2}(?:\/|$)|^\/|[\\:\p{Cc}]/u.test(name)) {
    throw new Error('invalid')
  }

  const key = name.replace(/^(?:[^/]+\/)?data\//, '')

  return allowed.test(key) ? key : undefined
}

async function entries(files: File[]) {
  const list = new Map<string, Entry>()
  let bytes = 0
  let count = 0

  function add(name: string, size: number, read: Entry['read']) {
    if (++count > 150000) {
      throw new Error('limit')
    }

    const key = dataPath(name)

    if (!key) {
      return
    }

    bytes += size

    if (
      list.has(key)
      || !Number.isSafeInteger(size)
      || size < 0
      || size > (key.endsWith('.js') ? 64 : 512) * mb
      || bytes > 32 * 1024 * mb
    ) {
      throw new Error('limit')
    }

    list.set(key, { name: key, size, read })
  }

  const file = files[0]

  if (file && files.length === 1 && /\.zip$/i.test(file.name)) {
    const { ZipReader, BlobReader } =
      await import('@zip.js/zip.js/index-native.js')
    const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false })

    for await (const entry of reader.getEntriesGenerator()) {
      if (entry.directory) {
        continue
      }

      add(entry.filename, entry.uncompressedSize, async () => {
        const chunks: BlobPart[] = []
        let length = 0

        await entry.getData(
          new WritableStream<Uint8Array>({
            write(chunk) {
              length += chunk.byteLength

              if (length > entry.uncompressedSize) {
                throw new Error('limit')
              }

              chunks.push(chunk.slice())
            },
          }),
          { checkSignature: true },
        )

        if (length !== entry.uncompressedSize) {
          throw new Error('invalid')
        }

        return new Blob(chunks)
      })
    }
  } else {
    for (const item of files) {
      add(item.webkitRelativePath || item.name, item.size, async () => item)
    }
  }

  return list
}

export function parseDataFile(
  raw: string,
  kind: 'account' | 'tweets' | 'note_tweet',
) {
  const match =
    /^\s*window\.YTD\.(account|tweets?|note_tweet)\.part\d+\s*=\s*/.exec(raw)

  if (
    !match
    || (match[1] !== kind && (kind !== 'tweets' || match[1] !== 'tweet'))
  ) {
    throw new Error('invalid')
  }

  const json: unknown = JSON.parse(
    raw.slice(match[0].length).trim().replace(/;$/, ''),
  )

  return v.parse(
    v.pipe(v.custom<unknown[]>(Array.isArray), v.maxLength(250000)),
    json,
  )
}

function attachmentKey(post: string, index: number, format: string) {
  return [post, index, format].join(':')
}

export async function readLocal(files: File[]) {
  const list = await entries(files)
  const account = list.get('account.js')

  if (!account || account.size > mb) {
    throw new Error('invalid')
  }

  const owner = readField(
    parseDataFile(await (await account.read()).text(), 'account')[0],
    'account',
  )
  const profile = v.parse(ArchiveProfileSchema, {
    author: readField(owner, 'username'),
    userId: readField(owner, 'accountId'),
  })
  const posts = new Map<string, ArchivePost>()
  const attachments = new Map<string, Entry>()
  const notes = new Map<string, string>()
  const metadata = [...list.values()]
    .filter(item => item.name.endsWith('.js'))
    .sort((a, b) => a.name.localeCompare(b.name))

  if (metadata.reduce((sum, item) => sum + item.size, 0) > 256 * mb) {
    throw new Error('limit')
  }

  const hashes: string[] = []

  for (const entry of metadata) {
    if (entry === account) {
      continue
    }

    const raw = await (await entry.read()).text()

    hashes.push(await digest(raw))

    if (entry.name.startsWith('note-tweet')) {
      for (const row of parseDataFile(raw, 'note_tweet')) {
        const id = readField(row, 'noteTweet', 'noteTweetId')
        const text = readField(row, 'noteTweet', 'core', 'text')

        if (
          typeof id === 'string'
          && typeof text === 'string'
          && text.length <= 100000
        ) {
          notes.set(id, text)
        }
      }

      continue
    }

    for (const value of parseDataFile(raw, 'tweets')) {
      const tweet = readField(value, 'tweet')

      if (!isRecord(tweet)) {
        continue
      }

      const post = parseTweet(tweet, profile)

      if (
        !post
        || post.userId !== profile.userId
        || post.author.toLowerCase() !== profile.author.toLowerCase()
      ) {
        continue
      }

      const note = notes.get(
        String(tweet['note_tweet_id'] ?? tweet['note_tweet_id_str']),
      )

      if (note) {
        post.text = note
        post.completeness = 'full'
      }

      posts.set(post.id, post)

      for (const [i, media] of post.media.entries()) {
        const candidates = [media.imageUrl, ...media.variants.map(x => x.url)]

        for (const url of candidates) {
          if (!url) {
            continue
          }

          const parsed = new URL(url)
          const format = parsed.searchParams.get('format')
          const name =
            parsed.pathname.split('/').at(-1) + (format ? `.${format}` : '')
          const entry =
            list.get(`tweets_media/${post.id}-${name}`)
            ?? list.get(`tweet_media/${post.id}-${name}`)
          const output =
            url === media.imageUrl && media.kind !== 'photo'
              ? 'poster'
              : (media.kind ?? 'video')

          if (entry) {
            attachments.set(attachmentKey(post.id, i + 1, output), entry)
          }
        }
      }
    }
  }

  if (!posts.size) {
    throw new Error('invalid')
  }

  const fingerprint = await digest(
    JSON.stringify([
      profile.userId,
      hashes,
      [...list.values()].map(x => [x.name, x.size]).sort(),
    ]),
  )

  return {
    profile,
    posts: [...posts.values()],
    fingerprint,
    attachments,
  }
}
export type LocalData = Awaited<ReturnType<typeof readLocal>>
