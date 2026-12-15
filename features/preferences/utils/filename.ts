import { normalizeVariants } from '~/utils/video/variants'
import {
  DEFAULT_FILENAME_TEMPLATE,
  FILENAME_TOKENS,
  MAX_FILENAME_STEM_BYTES,
  MAX_FILENAME_TEMPLATE_LENGTH,
} from '../constants'
import type { DownloadRequest } from '~/features/downloads/types'
import type { VideoVariant } from '~/types/video'

/**
 * Checks filename length, path safety, and supported replacement tokens.
 *
 * @param value - User-entered filename template.
 * @returns An empty string when valid, or the translation key for the first error.
 */
export function validateFilenameTemplate(
  value: string,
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
    FILENAME_TOKENS.has(token) ? '' : '{}',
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
 * @returns A sanitized filename with no directory segments.
 */
export function buildFilename(
  request: Omit<DownloadRequest, 'type' | 'url'> & {
    type?: DownloadRequest['type']
    url?: string
  },
  template: string,
  {
    dimensions,
    extension = 'mp4',
    imageSize,
  }: {
    dimensions?: Pick<VideoVariant, 'width' | 'height'>
    extension?: 'gif' | 'mp4' | 'jpg' | 'png' | 'webp'
    imageSize?: string
  } = {},
): string {
  const variant = dimensions ?? normalizeVariants([{ url: request.url }])[0]
  const tokenValues: Record<string, string> = {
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
  const resolvedTemplate = validateFilenameTemplate(template)
    ? DEFAULT_FILENAME_TEMPLATE
    : template
  const stem = resolvedTemplate
    .replace(
      request.type === 'download-image'
        ? /\.(?:jpe?g|png|webp|gif|mp4)$/i
        : extension === 'gif'
          ? /\.(?:gif|mp4)$/i
          : /\.mp4$/i,
      '',
    )
    .replace(/\{(\w+)\}/g, (_, token: string) => tokenValues[token] ?? '')
    .replace(/[\\/<>:"|?*\p{Cc}]/gu, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  // Bound UTF-8 bytes too: browser filesystems typically cap one name at 255 bytes.
  let safeStem = ''

  for (const char of stem || `X-${request.postId}-${request.mediaIndex}`) {
    if (
      new TextEncoder().encode(safeStem + char).length > MAX_FILENAME_STEM_BYTES
    ) {
      break
    }

    safeStem += char
  }

  // Prefix reserved Windows device names even when a file extension follows.
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safeStem)) {
    safeStem = `_${safeStem}`
  }

  return `${safeStem.trimEnd().replace(/\.+$/, '')}.${extension}`
}
