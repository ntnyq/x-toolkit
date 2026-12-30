import { i18n } from '#i18n'
import { MEDIA_KINDS } from '~/constants/media'
import { THEMES } from '../constants'
import type { CardLayout, Content, Images, Settings } from '../types'

/**
 * Decode only X image resources with anonymous CORS. Failed images never touch
 * the export canvas, so one unavailable attachment cannot prevent PNG encoding.
 * @param urls - Visible image sources from the snapshot.
 * @param images - Dialog-local cache to populate.
 * @param signal - Aborted when a new preview replaces this one.
 */
export async function loadImages(
  urls: Set<string>,
  images: Images,
  signal: AbortSignal,
) {
  const queue = [...urls].filter(
    url =>
      !images.has(url)
      && /^https:\/\/pbs\.twimg\.com\/(?:profile_images|media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(
        url,
      ),
  )

  async function load() {
    while (queue.length && !signal.aborted) {
      const url = queue.pop()!

      // Firefox content scripts can reject cross-origin Image requests even
      // when the same CDN resource is readable through anonymous CORS fetch.
      try {
        const request = AbortSignal.any([signal, AbortSignal.timeout(8000)])
        const response = await fetch(url, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: request,
        })

        if (!response.ok) {
          continue
        }

        const image = await createImageBitmap(await response.blob())

        if (request.aborted) {
          image.close()
        } else {
          images.set(url, image)
        }
      } catch {
        // Missing or inaccessible images use the same placeholder in all outputs.
      }
    }
  }

  await Promise.all(Array.from({ length: 4 }, load))
}

/**
 * Rasterize one planned page for preview, clipboard or archive.
 * @param canvas - Current preview or reusable archive surface.
 * @param layout - Measured page boundaries.
 * @param index - Zero-based page number.
 * @param s - Settings used for measurement.
 * @param images - Successfully decoded assets.
 */
export function drawCard(
  canvas: HTMLCanvasElement,
  layout: CardLayout,
  index: number,
  s: Settings,
  images: Images,
) {
  const { pages, inset: x, width: w } = layout
  const page = pages[index]!
  const h = page.height
  const theme = THEMES[Number(s.theme)]!
  const ink = s.dark ? '#f6f7fd' : '#152335'
  const muted = s.dark ? '#b7c5db' : '#627283'
  const border = s.dark ? '#415168' : '#dde4eb'
  const paper =
    s.dark === theme.dark ? theme.paper : s.dark ? '#20252c' : '#fff'
  const margin = Number(s.margin)

  canvas.width = s.width
  canvas.height = Math.ceil((h * s.width) / 640)
  const ctx = canvas.getContext('2d')!

  ctx.scale(s.width / 640, s.width / 640)

  function rect(
    left: number,
    top: number,
    width: number,
    height: number,
    radius: number,
    color: string | CanvasGradient,
  ) {
    ctx.beginPath()
    ctx.roundRect(left, top, width, height, radius)
    ctx.fillStyle = color
    ctx.fill()
  }

  function text(
    value: string,
    left: number,
    top: number,
    size: number,
    color = muted,
    max = w,
    weight = 400,
  ) {
    ctx.font = `${weight} ${size}px system-ui,sans-serif`
    ctx.fillStyle = color
    ctx.fillText(value, left, top, max)
  }

  if (theme.colors.length) {
    const gradient = ctx.createLinearGradient(0, 0, 640, h)

    theme.colors.forEach((color, i) =>
      gradient.addColorStop(i / (theme.colors.length - 1 || 1), color),
    )
    rect(0, 0, 640, h + 1, 0, gradient)

    if (s.shadow) {
      ctx.shadowColor = '#12234a38'
      ctx.shadowBlur = s.width * 0.03
      ctx.shadowOffsetY = s.width * 0.012
    }
  }

  rect(margin, margin, 640 - 2 * margin, h - 2 * margin, s.radius, paper)
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = border

  if (theme.colors.length === 1) {
    ctx.stroke()
  }

  function author(item: Content, y: number, quoted = false, continued = false) {
    let left = x + (quoted ? 16 : 0)
    const size = quoted ? 24 : 44

    if (s.avatar && item.avatar) {
      const image = images.get(item.avatar)

      ctx.save()
      rect(left, y, size, size, size / 2, border)
      ctx.clip()

      if (image) {
        ctx.drawImage(image, left, y, size, size)
      } else {
        text('?', left + size * 0.36, y + size * 0.7, size * 0.55)
      }

      ctx.restore()
      left += size + 10
    }

    const handle = item.author ? `@${item.author}` : ''
    const remaining = x + w - left - (quoted ? 16 : 0)

    if (quoted) {
      const name = s.author
        ? [item.name, handle].filter(Boolean).join('  ')
        : ''

      text(
        [continued ? i18n.t('postCard.continued') : '', name]
          .filter(Boolean)
          .join('  '),
        left,
        y + 18,
        15,
        ink,
        remaining,
        600,
      )
    } else if (s.author) {
      text(
        item.name || handle,
        left,
        y + (item.name && handle ? 18 : 29),
        18,
        ink,
        remaining,
        650,
      )

      if (item.name) {
        text(handle, left, y + 40, 15, muted, remaining)
      }
    }
  }

  for (const [i, { block, y, height, header }] of page.items.entries()) {
    const { post, quote, rows, size, media, mediaHeight } = block
    const top = x + y

    if (header) {
      const start = top - layout.headerHeight(post)

      if (i) {
        rect(x, start - 18, w, 1, 0, border)
      }

      if (layout.headerHeight(post)) {
        author(post, start)
      }
    }

    if (quote) {
      ctx.beginPath()
      ctx.roundRect(x, top, w, height, 14)
      ctx.stroke()
      author(quote, top + 14, true, block.continued)
    }

    const left = x + (quote ? 16 : 0)
    const inner = w - (quote ? 32 : 0)
    let cursor = top + layout.quoteHeight(block) - (quote ? 14 : 0)

    for (const row of rows) {
      let offset = left

      for (const span of row) {
        ctx.font = span.font
        ctx.fillStyle = ink
        ctx.fillText(span.text, offset, cursor + size)
        offset += span.width
      }

      cursor += size * 1.5
    }

    if (rows.length) {
      cursor += 12
    }

    const columns = Math.min(media.length, 2)

    media.forEach(({ url, kind }, j) => {
      const picture = images.get(url)
      const cellWidth = inner / columns
      const cellHeight = mediaHeight / Math.ceil(media.length / columns)
      const scale = picture
        ? Math.min(
            (cellWidth - 4) / picture.width,
            (cellHeight - 4) / picture.height,
          )
        : 1
      const width = picture ? picture.width * scale : cellWidth - 4
      const height = picture ? picture.height * scale : cellHeight - 4
      const a = left + (j % columns) * cellWidth + (cellWidth - width) / 2
      const b =
        cursor
        + Math.floor(j / columns) * cellHeight
        + (cellHeight - height) / 2

      ctx.save()
      rect(a, b, width, height, 10, border)
      ctx.clip()

      if (picture) {
        ctx.drawImage(picture, a, b, width, height)
      } else {
        text(
          i18n.t('postCard.missing'),
          a + 10,
          b + height / 2,
          14,
          ink,
          width - 20,
        )
      }

      ctx.restore()

      if (kind !== MEDIA_KINDS.photo) {
        rect(a + 4, b + 4, 48, 22, 5, '#141923cc')
        text(
          kind === MEDIA_KINDS.animatedGif ? 'GIF' : i18n.t('postCard.video'),
          a + 10,
          b + 20,
          12,
          'white',
          36,
        )
      }
    })

    if (page.items[i + 1]?.block.post !== post && layout.metaHeight(post)) {
      const labels = [
        i18n.t('postCard.replies'),
        i18n.t('postCard.reposts'),
        i18n.t('postCard.likes'),
      ]
      const stats = s.stats
        ? post.stats.map((value, k) => value && `${value} ${labels[k]}`)
        : []

      text(
        [s.date && post.dateLabel, ...stats].filter(Boolean).join('   ·   '),
        x,
        top + height + 28,
        14,
      )
    }
  }

  const omitted =
    layout.omitted === 'media'
      ? i18n.t('postCard.omitMedia')
      : layout.omitted === 'quote'
        ? i18n.t('postCard.omitQuote')
        : layout.omitted
          ? i18n.t('postCard.omitText')
          : ''
  const label = [
    layout.partial ? i18n.t('postCard.partial') : '',
    omitted,
    pages.length > 1 ? `${index + 1} / ${pages.length}` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  if (label) {
    rect(x, h - x - 28, w, 1, 0, border)
    text(label, x, h - x - 3, 14, s.dark ? '#9cccff' : '#135ebc', w, 600)
  }
}
