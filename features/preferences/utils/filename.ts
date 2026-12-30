import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { normalizeVariants } from '~/utils/video/variants'
import {
  DEFAULT_FILENAME_TEMPLATE,
  FILENAME_TOKENS,
  MAX_FILENAME_STEM_BYTES,
  MAX_FILENAME_TEMPLATE_LENGTH,
} from '../constants/filename'
import type { DownloadRequest } from '~/features/downloads'
import type { VideoVariant } from '~/types/video'

/**
 * Checks filename length, path safety, and supported replacement tokens.
 *
 * @param value - User-entered filename template.
 * @param tokens - Placeholders supported by the selected template.
 * @returns An empty string when valid, or the translation key for the first error.
 */
export function validateFilenameTemplate(
  value: string,
  tokens = FILENAME_TOKENS,
):
  | ''
  | 'filename.empty'
  | 'filename.tooLong'
  | 'filename.unsafe'
  | 'filename.tokens' {
  if (!value.trim()) {
    return 'filename.empty'
  }

  if (value.length > MAX_FILENAME_TEMPLATE_LENGTH) {
    return 'filename.tooLong'
  }

  if (/[\\/<>:"|?*\p{Cc}]/u.test(value) || value.includes('..')) {
    return 'filename.unsafe'
  }

  const remainder = value.replace(/\{(\w+)\}/g, (_, token: string) =>
    tokens.has(token) ? '' : '{}',
  )

  if (/[{}]/.test(remainder)) {
    return 'filename.tokens'
  }

  return ''
}

/**
 * Expands a filename template and produces a safe, bounded media basename.
 * Invalid templates and missing metadata use defaults; the stem is capped at 200 UTF-8 bytes.
 *
 * @param request - Validated download request with optional post metadata.
 * @param template - Filename pattern containing supported replacement tokens.
 * @param options - Overrides for the selected media output.
 * @param options.dimensions - Selected rendition dimensions used in place of dimensions inferred from the media URL.
 * @param options.extension - Output file extension, defaulting to MP4.
 * @param options.imageSize - Image rendition actually saved, including any fallback size.
 * @param options.appendIndex - Reserve space for the media index on multi-video posts.
 * @param options.titleTokens - Additional values for an accepted drama title.
 * @returns A sanitized filename with no directory segments.
 */
export function buildFilename(
  request: Omit<DownloadRequest, 'type' | 'url'> & {
    type?: DownloadRequest['type']
    url?: string
  },
  template: string,
  {
    appendIndex,
    titleTokens,
    dimensions,
    extension = 'mp4',
    imageSize,
  }: {
    appendIndex?: boolean
    titleTokens?: Record<string, string>
    dimensions?: Pick<VideoVariant, 'width' | 'height'>
    extension?: 'gif' | 'mp4' | 'jpg' | 'png' | 'webp'
    imageSize?: string
  } = {},
): string {
  const variant = dimensions ?? normalizeVariants([{ url: request.url }])[0]
  const tokenValues: Record<string, string> = {
    ...titleTokens,
    author: request.author || 'unknown',
    date: request.createdAt?.slice(0, 10) || 'undated',
    postId: request.postId,
    sourceAuthor: request.sourceAuthor || request.author || 'unknown',
    sourcePostId: request.sourcePostId || request.postId,
    index: String(request.mediaIndex),
    quality:
      imageSize
      ?? (variant?.width && variant.height
        ? `${variant.width}x${variant.height}`
        : 'original'),
  }
  const resolvedTemplate = validateFilenameTemplate(
    template,
    titleTokens
      ? new Set([...FILENAME_TOKENS, ...Object.keys(titleTokens)])
      : FILENAME_TOKENS,
  )
    ? DEFAULT_FILENAME_TEMPLATE
    : template
  const stemTemplate = resolvedTemplate.replace(
    request.type === DOWNLOAD_MESSAGES.downloadImage
      ? /\.(?:jpe?g|png|webp|gif|mp4)$/i
      : extension === 'gif'
        ? /\.(?:gif|mp4)$/i
        : /\.mp4$/i,
    '',
  )
  const expand = (pattern: string) =>
    sanitizeFilenameStem(
      pattern.replace(
        /\{(\w+)\}/g,
        (_, token: string) => tokenValues[token] ?? '',
      ),
    )

  const stem =
    expand(stemTemplate) || `X-${request.postId}-${request.mediaIndex}`
  // Count the Windows device-name prefix against the same UTF-8 byte limit.
  const prefix = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)
    ? '_'
    : ''
  const budget = MAX_FILENAME_STEM_BYTES - prefix.length
  const encoder = new TextEncoder()
  // Keep the first explicit index in place unless truncation would cut it off.
  // Reserve an adjacent post ID with it so shortening a title preserves both identifiers.
  const indexGroup = /[_-]?(?:\{(?:postId|sourcePostId)\}[_-]?)?\{index\}/.exec(
    stemTemplate,
  )

  let suffix = appendIndex && !indexGroup ? `_${request.mediaIndex}` : ''

  if (indexGroup && encoder.encode(stem).length > budget) {
    const throughIndex = expand(
      stemTemplate.slice(0, indexGroup.index + indexGroup[0].length),
    )

    if (encoder.encode(throughIndex).length > budget) {
      suffix = expand(indexGroup[0])
    }
  }

  const limit = budget - suffix.length
  let safeStem = prefix
  let bytes = 0

  for (const char of stem) {
    bytes += encoder.encode(char).length

    if (bytes > limit) {
      break
    }

    safeStem += char
  }

  return `${safeStem.trimEnd().replace(/\.+$/, '')}${suffix}.${extension}`
}

/**
 * Removes path separators, traversal and unsafe characters from a filename stem.
 * @param stem - Expanded filename without a file extension.
 * @returns A single path component, possibly empty.
 */
export function sanitizeFilenameStem(stem: string) {
  return stem
    .replace(/[\\/<>:"|?*\p{Cc}]/gu, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
}
