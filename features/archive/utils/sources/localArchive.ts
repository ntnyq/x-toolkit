import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { ArchiveProfileSchema } from '~/schemas/archive/model'
import { isRecord } from '~/utils/isRecord'
import { sha256Hex } from '~/utils/sha256Hex'
import { readField } from '~/utils/video/entities'
import { parseTweet } from './pageCapture'
import type { ArchivePost } from '~/schemas/archive/model'

/**
 * Supported file in a selected folder or ZIP, with deferred content access.
 */
interface Entry {
  /**
   * Archive key after removal of the optional data directory prefix.
   */
  name: string
  /**
   * Uncompressed file length in bytes.
   */
  size: number
  /**
   * Reads the file on demand and checks ZIP data during extraction.
   */
  read: () => Promise<Blob>
}
/**
 * Bytes in one mebibyte for the import size limits.
 */
const BYTES_PER_MIB = 1024 * 1024
/**
 * Supported account and post metadata names and post-linked media paths.
 */
const allowed =
  /^(?:account|(?:tweets?|note-tweet)(?:-part\d+)?)\.js$|^tweets?_media\/\d{1,25}-[\w-]+\.(?:mp4|gif|jpe?g|png|webp)$/i

/**
 * Validates an archive path and strips an optional enclosing folder and data prefix.
 *
 * @param name - Relative path of an entry in the imported archive.
 * @returns A supported entry key, or undefined for an unrelated file.
 * @throws An invalid error for absolute paths, traversal or unsafe characters.
 */
export function normalizeArchiveEntryPath(name: string) {
  if (/(?:^|\/)\.{1,2}(?:\/|$)|^\/|[\\:\p{Cc}]/u.test(name)) {
    throw new Error('invalid')
  }

  const key = name.replace(/^(?:[^/]+\/)?data\//, '')

  return allowed.test(key) ? key : undefined
}

/**
 * Indexes a single ZIP or a folder selection without loading every attachment.
 *
 * @param files - Files from the local archive picker.
 * @returns Unique supported entries keyed by normalized archive path.
 */
async function entries(files: File[]) {
  const list = new Map<string, Entry>()
  let bytes = 0
  let count = 0

  function add(name: string, size: number, read: Entry['read']) {
    // Count unsupported files too so traversal stops after 150,000 entries.
    if (++count > 150000) {
      throw new Error('limit')
    }

    const key = normalizeArchiveEntryPath(name)

    if (!key) {
      return
    }

    bytes += size

    // Allow 64 MiB per metadata part, 512 MiB per attachment and 32 GiB combined.
    if (
      list.has(key)
      || !Number.isSafeInteger(size)
      || size < 0
      || size > (key.endsWith('.js') ? 64 : 512) * BYTES_PER_MIB
      || bytes > 32 * 1024 * BYTES_PER_MIB
    ) {
      throw new Error('limit')
    }

    list.set(key, { name: key, size, read })
  }

  const file = files[0]

  if (file && files.length === 1 && /\.zip$/i.test(file.name)) {
    // The core entry omits the inline worker and its separate codec loader.
    const { ZipReader, BlobReader } =
      await import('@zip.js/zip.js/lib/zip-core-native.js')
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

/**
 * Parses the JSON array in a recognized archive assignment without executing it.
 *
 * @param raw - Text of one metadata part.
 * @param kind - Expected assignment name, accepting tweet as an alias for tweets.
 * @returns A bounded array of unvalidated records.
 */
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

/**
 * Identify an attachment within the final copy of a post.
 *
 * @param post - ID of the post containing the attachment.
 * @param index - One-based media position in the post.
 * @param format - Requested output format.
 * @param url - MP4 rendition URL when a video has multiple possible files.
 * @returns Lookup key shared by the importer and the local save loop.
 */
export function getAttachmentKey(
  post: string,
  index: number,
  format: string,
  url?: string,
) {
  const key = [post, index, format].join(':')

  return url ? `${key}:${url}` : key
}

/**
 * Reads account metadata, joins long-form notes and indexes linked attachments.
 *
 * @param files - Selected ZIP or files from an extracted archive.
 * @returns The account's posts, lazy attachments and a fingerprint for resuming.
 */
export async function readLocalArchive(files: File[]) {
  const list = await entries(files)
  const account = list.get('account.js')

  // Read at most 1 MiB to establish the archive owner.
  if (!account || account.size > BYTES_PER_MIB) {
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

  // Limit all metadata parts to 256 MiB before parsing posts and notes.
  if (
    metadata.reduce((sum, item) => sum + item.size, 0)
    > 256 * BYTES_PER_MIB
  ) {
    throw new Error('limit')
  }

  const hashes: string[] = []

  for (const entry of metadata) {
    if (entry === account) {
      continue
    }

    const raw = await (await entry.read()).text()

    hashes.push(await sha256Hex(raw))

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
    }
  }

  if (!posts.size) {
    throw new Error('invalid')
  }

  // A later metadata part can replace the same post with different attachments.
  for (const post of posts.values()) {
    for (const [i, media] of post.media.entries()) {
      function linkAttachment(url: string, format: string) {
        const parsed = new URL(url)
        const extension = parsed.searchParams.get('format')
        const name =
          parsed.pathname.split('/').at(-1) + (extension ? `.${extension}` : '')
        const entry =
          list.get(`tweets_media/${post.id}-${name}`)
          ?? list.get(`tweet_media/${post.id}-${name}`)

        if (entry) {
          const rendition =
            format === MEDIA_KINDS.video || format === MEDIA_KINDS.animatedGif
              ? url
              : undefined

          attachments.set(
            getAttachmentKey(post.id, i + 1, format, rendition),
            entry,
          )
        }

        return !!entry
      }

      if (media.imageUrl) {
        linkAttachment(
          media.imageUrl,
          media.kind === MEDIA_KINDS.photo
            ? MEDIA_KINDS.photo
            : MEDIA_KINDS.poster,
        )
      }

      const available = media.variants.filter(({ url }) =>
        linkAttachment(url, media.kind ?? MEDIA_KINDS.video),
      )

      // Preserve metadata for missing attachments so the task can report them.
      if (available.length) {
        media.variants = available
      }
    }
  }

  // Use metadata hashes and the file inventory so resuming does not require reading every attachment.
  const fingerprint = await sha256Hex(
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
