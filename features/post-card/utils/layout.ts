import { getReaderRuns } from '~/features/reader/utils/posts'
import type { CardPost, Content, Images, Settings } from '../types'

/**
 * Default settings for a fresh selection.
 * @returns A new mutable draft for each dialog.
 */
export function createSettings() {
  return {
    mode: 'full',
    ratio: '1.25',
    theme: '0',
    author: true,
    avatar: true,
    date: true,
    stats: false,
    media: true,
    quote: true,
    width: 1200,
    radius: 16,
    padding: 32,
    font: 21,
    margin: '36',
    dark: false,
    shadow: true,
  }
}

/**
 * Layout needs font metrics only, including in non-DOM tests.
 */
type TextMeasure = {
  font: string
  measureText: (text: string) => { width: number }
}

/**
 * Segment by grapheme cluster to preserve joined emoji.
 */
const GRAPHEMES = new Intl.Segmenter()
/**
 * Avoid starting a wrapped line with closing punctuation.
 */
const PUNCTUATION = /^[，。！？；：、）】」』,.!?;:]/u

/**
 * Preserve contractions and grouped numbers such as “we’re” and “4,000”.
 */
const WORDS = new Intl.Segmenter('en', { granularity: 'word' })

/**
 * Keep Latin words and their closing punctuation together when they fit a line.
 * Other scripts and oversized tokens retain grapheme-level break opportunities.
 * @param value - One run with a consistent font.
 * @param width - Maximum line width in design pixels.
 * @param measure - Context set to the run's font.
 * @returns Units that can be moved to the next line intact.
 */
function* getWrapUnits(value: string, width: number, measure: TextMeasure) {
  let offset = 0

  for (const { segment, index, isWordLike } of WORDS.segment(value)) {
    if (index < offset) {
      continue
    }

    if (isWordLike && /^[\p{Script=Latin}\p{M}\d_’'.,]+$/u.test(segment)) {
      const end = index + segment.length
      const suffix = /^[.,!?;:’”%)]+/.exec(value.slice(end))?.[0] ?? ''
      const word = segment + suffix

      if (measure.measureText(word).width <= width) {
        offset = end + suffix.length
        yield word
        continue
      }
    }

    for (const part of GRAPHEMES.segment(segment)) {
      yield part.segment
    }
  }
}

/**
 * Keep shaping within each styled run, including joined emoji and combining marks.
 * @param content - Text and optional emphasis offsets.
 * @param width - Available design width.
 * @param size - Font size in design pixels.
 * @param measure - Shared font measurement context.
 * @returns Paragraphs separated at explicit line breaks.
 */
export function wrapText(
  content: Content,
  width: number,
  size: number,
  measure: TextMeasure,
) {
  const paragraphs: Line[][] = []
  let rows: Line[] = []
  let line: Line = []
  let used = 0

  function finish() {
    rows.push(line)
    line = []
    used = 0
  }

  for (const run of getReaderRuns(content)) {
    const font = `${run.italic ? 'italic ' : ''}${run.bold ? 700 : 400} ${size}px system-ui,sans-serif`

    measure.font = font

    for (const segment of getWrapUnits(run.value, width, measure)) {
      if (segment === '\n' || segment === '\r\n') {
        finish()
        paragraphs.push(rows)
        rows = []
        continue
      }

      const last = line.at(-1)
      const previous = last?.font === font ? last : undefined
      const value = (previous?.text ?? '') + segment
      const length = measure.measureText(value).width

      if (line.length && used + length - (previous?.width ?? 0) > width) {
        // Keep a separating space on the completed line instead of indenting
        // the next word. It contributes no visible ink past the right edge.
        if (segment === ' ' && last) {
          last.text += segment
          finish()
          continue
        }

        let carry = ''

        if (
          PUNCTUATION.test(segment)
          && previous
          && !/[a-z0-9]$/i.test(previous.text)
        ) {
          const parts = [...GRAPHEMES.segment(previous.text)]

          if (parts.length > 1) {
            carry = parts.at(-1)!.segment
            previous.text = previous.text.slice(0, -carry.length)
            previous.width = measure.measureText(previous.text).width
          }
        }

        finish()
        const text = carry + segment

        used = measure.measureText(text).width
        line.push({ text, font, width: used })
      } else {
        used += length - (previous?.width ?? 0)

        if (previous) {
          line.pop()
        }

        line.push({ text: value, font, width: length })
      }
    }
  }

  finish()
  paragraphs.push(rows)

  return paragraphs
}

/**
 * A line consists of measured spans, preserving rich text on page breaks.
 */
type Line = { text: string; font: string; width: number }[]

/**
 * Prefer the last sentence boundary, then fit an ellipsis by whole graphemes.
 * @param rows - Excerpt lines to trim in place.
 * @param width - Available design width.
 * @param measure - Context for measuring the final ellipsis.
 */
function shorten(rows: Line[], width: number, measure: TextMeasure) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const line = rows[i]!

    for (let j = line.length - 1; j >= 0; j--) {
      const span = line[j]!
      const end = [...span.text.matchAll(/[。！？!?]|\.(?=\s|$)/gu)].at(-1)

      if (end) {
        rows.length = i + 1
        line.length = j + 1
        line[j] = { ...span, text: span.text.slice(0, end.index + 1) }

        return
      }
    }
  }

  const line = rows.at(-1)!

  while (line.length) {
    const span = line.pop()!

    measure.font = span.font
    const remaining = width - line.reduce((sum, item) => sum + item.width, 0)
    const chars = [...GRAPHEMES.segment(span.text)].map(item => item.segment)

    while (
      chars.length
      && measure.measureText(`${chars.join('')}…`).width > remaining
    ) {
      chars.pop()
    }

    if (chars.length || !line.length) {
      line.push({ ...span, text: `${chars.join('')}…` })
      break
    }
  }
}

/**
 * One paragraph, media grid or direct quotation. Each page owns its line slices.
 */
interface Block {
  /**
   * Owning post for repeated headers and metadata.
   */
  post: CardPost
  /**
   * Direct quotation when this block is framed.
   */
  quote?: Content
  /**
   * Measured lines in reading order.
   */
  rows: Line[]
  /**
   * Attachments kept together on a single page.
   */
  media: Content['media']
  /**
   * Reserved grid height in design pixels.
   */
  mediaHeight: number
  /**
   * Effective font size including the quote adjustment.
   */
  size: number
  /**
   * Repeat the quote label after a page break.
   */
  continued?: boolean
}

/**
 * Positioned content and complete design height including margins.
 */
export type Page = {
  items: { block: Block; y: number; height: number; header: boolean }[]
  height: number
}

/**
 * Determine placement before allocating any full-size canvas.
 * @param posts - Selected path in reading order.
 * @param settings - Current export settings.
 * @param images - Decoded media dimensions.
 * @param measure - Font measurement context.
 * @param unavailable - Localized unavailable quote label.
 * @returns Page plan, omission notices and canvas budget status.
 */
export function layoutCards(
  posts: CardPost[],
  settings: Settings,
  images: Images,
  measure: TextMeasure,
  unavailable: string,
) {
  const s = settings
  const inset = Number(s.margin) + s.padding
  const width = 640 - 2 * inset
  const isFull = s.mode === 'full'
  const isCut = s.mode === 'cut'
  const isPartial = posts.some(
    post => post.partial || (s.quote && post.quote?.partial),
  )
  const headerHeight = (item: Content) =>
    (s.author && (item.author || item.name)) || (s.avatar && item.avatar)
      ? 60
      : 0
  const metaHeight = (post: CardPost) =>
    (s.date && post.dateLabel) || (s.stats && post.stats.some(Boolean)) ? 34 : 0
  const quoteHeight = (block: Block) =>
    block.quote
      ? 28 + (headerHeight(block.quote) || block.continued ? 34 : 0)
      : 0
  const blocks: Block[] = []

  for (const post of posts) {
    function addContent(item: Content, quoted: boolean) {
      const size = s.font - (quoted ? 3 : 0)
      const inner = width - (quoted ? 32 : 0)
      const media = s.media ? item.media : []
      const picture = images.get(media[0]?.url ?? '')
      const mediaHeight =
        media.length === 1 && picture
          ? (inner * picture.height) / picture.width
          : Math.ceil(media.length / 2) * inner * 0.46
      const base = {
        post,
        quote: quoted ? item : undefined,
        size,
        media,
        mediaHeight,
      }
      const text =
        item.text
        || (!media.length && quoted && !item.media.length ? unavailable : '')
      const paragraphs = text
        ? wrapText({ ...item, text }, inner, size, measure)
        : []

      if (quoted) {
        if (text || media.length) {
          blocks.push({ ...base, rows: paragraphs.flat() })
        }
      } else {
        for (const rows of paragraphs) {
          blocks.push({ ...base, rows, media: [], mediaHeight: 0 })
        }

        if (media.length) {
          blocks.push({ ...base, rows: [] })
        }
      }
    }

    addContent(post, false)

    if (s.quote && post.quote) {
      addContent(post.quote, true)
    }
  }

  const heightOf = (block: Block) =>
    quoteHeight(block)
    + block.rows.length * block.size * 1.5
    + block.mediaHeight
    + (block.rows.length && block.mediaHeight ? 12 : 0)
  const totals = new Map<CardPost, number>()

  for (const block of blocks) {
    totals.set(
      block.post,
      (totals.get(block.post) ?? -12) + 12 + heightOf(block),
    )
  }

  function paginate(footer: number) {
    const capacity = isFull
      ? Infinity
      : Math.floor(640 * Number(s.ratio)) - 2 * inset - footer
    const pages: Page[] = []
    let omitted = ''

    function start() {
      const page: Page = { items: [], height: 0 }

      pages.push(page)

      return page
    }

    let page = start()

    for (const original of blocks) {
      if (omitted) {
        break
      }

      let block = original

      while (true) {
        const post = block.post
        const last = page.items.at(-1)?.block.post
        const needsHeader = last !== post
        const overhead = headerHeight(post) + metaHeight(post)
        const gap = last ? (needsHeader ? 36 : 12) : 0
        const room = capacity - page.height - gap - (needsHeader ? overhead : 0)
        const empty = capacity - overhead

        function place(part: Block) {
          // Page height already includes the current post's metadata. Insert
          // further paragraphs before it so the footer stays below the last block.
          const y =
            page.height
            + gap
            + (needsHeader ? headerHeight(post) : -metaHeight(post))
          const height = heightOf(part)

          page.items.push({ block: part, y, height, header: needsHeader })
          page.height = y + height + metaHeight(post)
        }

        if (
          !isCut
          && last
          && needsHeader
          && totals.get(post)! <= empty
          && totals.get(post)! > room
        ) {
          page = start()
          continue
        }

        if (heightOf(block) <= room) {
          place(block)
          break
        }

        if (block.mediaHeight && heightOf(block) > empty && (!last || isFull)) {
          const available = empty - (heightOf(block) - block.mediaHeight)

          if (available >= 48) {
            place({ ...block, mediaHeight: available })
            break
          }
        }

        const lineHeight = block.size * 1.5
        let count = Math.floor((room - quoteHeight(block)) / lineHeight)

        if (isCut) {
          omitted = block.quote
            ? 'quote'
            : block.media.length
              ? 'media'
              : 'text'

          if (!block.quote && block.rows.length && count > 0) {
            const rows = block.rows.slice(0, count).map(line => line.slice())

            shorten(rows, width, measure)
            place({ ...block, rows })
          }

          break
        }

        if (
          heightOf(block) > empty
          && block.rows.length
          && count >= (last ? 2 : 1)
        ) {
          if (block.rows.length - count === 1 && count > 2) {
            count--
          }

          count = Math.min(count, block.rows.length)
          place({
            ...block,
            rows: block.rows.slice(0, count),
            media: [],
            mediaHeight: 0,
          })
          block = { ...block, rows: block.rows.slice(count), continued: true }
        } else if (!last) {
          omitted = 'media'
          break
        }

        page = start()
      }
    }

    for (const part of pages) {
      part.height += 2 * inset + footer
    }

    return {
      pages,
      omitted,
    }
  }

  // Reserve a footer only when a page label is actually needed.
  let result = paginate(isPartial ? 40 : 0)

  if (!isPartial && (result.omitted || result.pages.length > 1)) {
    result = paginate(40)
  }

  const height = Math.ceil((result.pages[0]!.height * s.width) / 640)

  return {
    ...result,
    partial: isPartial,
    inset,
    width,
    headerHeight,
    metaHeight,
    quoteHeight,
    // Bound both the longest edge and the backing store (about 64 MB in RGBA).
    oversized: height > 8192 || height * s.width > 16000000,
  }
}
