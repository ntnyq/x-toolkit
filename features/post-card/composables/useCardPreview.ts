import { useResizeObserver } from '@vueuse/core'
import { saveAsAsync } from 'tinysaver'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  reactive,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { i18n } from '#i18n'
import { buildFilename, createArchive, encodePng } from '../utils/export'
import { createSettings, layoutCards } from '../utils/layout'
import { drawCard, loadImages } from '../utils/render'
import type { CardSource } from '~/entrypoints/content/postCard'
import type { CardLayout } from '../types'

/**
 * Source shared with the dialog controls.
 */
interface UseCardPreviewOptions {
  /**
   * Selected post and its verified reply paths.
   */
  source: CardSource
}
/**
 * Recompute layout only when the source or settings change, and release bitmaps on disposal.
 * @param props - Reactive source supplied to the card dialog.
 * @returns Preview state, page controls and export operations.
 */
export function useCardPreview(props: UseCardPreviewOptions) {
  /**
   * Current export surface in the extension shadow root.
   */
  const canvasRef = useTemplateRef<HTMLCanvasElement>('canvasRef')
  /**
   * Scrollable viewport used for fitting and positioning the selected post.
   */
  const figureRef = useTemplateRef<HTMLElement>('figureRef')

  useResizeObserver(figureRef, fit)

  /**
   * Transient layout and visibility settings.
   */
  const options = reactive(createSettings())
  /**
   * Preview magnification independent of PNG dimensions.
   */
  const zoom = ref('fit')
  /**
   * Switch between the selected post and a verified reply path.
   */
  const scope = ref('single')
  /**
   * Selected branch index as a menu value.
   */
  const branch = ref('0')
  /**
   * Inclusive start of the thread excerpt.
   */
  const first = ref('0')
  /**
   * Inclusive end of the thread excerpt.
   */
  const last = ref(String(props.source.paths[0]!.length - 1))
  /**
   * Zero-based page retained across style changes.
   */
  const current = ref(0)
  /**
   * Explicit permission to export an incompletely loaded source.
   */
  const shouldAllowPartial = ref(false)
  /**
   * A full image exceeded the canvas budget and needs confirmation.
   */
  const isOversized = ref(false)
  /**
   * Result of the last export or preview error.
   */
  const message = ref('')
  /**
   * Prevent overlapping clipboard and download requests.
   */
  const isBusy = ref(false)
  /**
   * Keep export disabled until the current preview finishes encoding.
   */
  const isLoading = ref(true)
  /**
   * Measured pages for the current selection and settings.
   */
  const layout = shallowRef<CardLayout>()
  /**
   * A single encoded image shared by copy and download.
   */
  const png = shallowRef<Blob>()
  /**
   * Resolution of the visible canvas, retained while the next layout loads.
   * An empty label hides the canvas before the first draw or after a failure.
   */
  const size = ref('')

  /**
   * Chronological path through the selected post.
   */
  const path = computed(() => props.source.paths[Number(branch.value)]!)
  /**
   * Index that both range controls must retain.
   */
  const position = computed(() => path.value.indexOf(props.source.current))
  /**
   * Only these posts contribute to the current layout.
   */
  const posts = computed(() =>
    scope.value === 'single'
      ? [props.source.current]
      : path.value.slice(Number(first.value), Number(last.value) + 1),
  )
  /**
   * Number of pages ready for navigation.
   */
  const count = computed(() => layout.value?.pages.length ?? 0)
  /**
   * Only multi-page results offer an archive.
   */
  const hasMultiplePages = computed(() => count.value > 1)
  /**
   * Suggest pagination when height exceeds twice the design width.
   */
  const isTall = computed(
    () =>
      options.mode === 'full' && (layout.value?.pages[0]?.height ?? 0) > 1280,
  )
  /**
   * Prevent stale or unconfirmed exports.
   */
  const isDisabled = computed(
    () =>
      !png.value
      || isBusy.value
      || isLoading.value
      || isOversized.value
      || (layout.value?.partial && !shouldAllowPartial.value),
  )
  /**
   * Decoded images scoped to this dialog.
   */
  const images = new Map<string, ImageBitmap>()
  /**
   * Each revision owns its pending image decodes and archive writes.
   */
  let job = new AbortController()

  /**
   * Change CSS dimensions without resizing the backing bitmap.
   */
  function fit() {
    const box = figureRef.value
    const image = canvasRef.value

    if (!box || !image) {
      return
    }

    const ratio =
      zoom.value === '1'
        ? 1
        : Math.min(
            (box.clientWidth
              - Number(getComputedStyle(box).paddingLeft.slice(0, -2)) * 2)
              / image.width,
            zoom.value === 'fit' ? (box.clientHeight - 4) / image.height : 1,
          )

    image.style.width = `${image.width * ratio}px`
    image.style.height = `${image.height * ratio}px`
  }

  /**
   * Invalidate pending results before replacing the preview.
   */
  function cancel() {
    job.abort()
    job = new AbortController()
    isBusy.value = false
    message.value = ''
    png.value = undefined
  }

  /**
   * Copy or save the current PNG, or render all pages in reading order.
   * @param action - Explicit choice from the footer controls.
   */
  async function exportCard(action: 'copy' | 'save' | 'zip') {
    const plan = layout.value

    if (isDisabled.value || !png.value || !plan) {
      return
    }

    const { signal } = job

    isBusy.value = true
    message.value = ''

    try {
      if (action === 'copy') {
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': png.value }),
        ])
      } else if (action === 'save') {
        await saveAsAsync(png.value, buildFilename(current.value, count.value))
      } else {
        const archive = await createArchive(
          count.value,
          (target, index) => drawCard(target, plan, index, options, images),
          signal,
        )

        signal.throwIfAborted()
        await saveAsAsync(archive, 'post-cards.zip')
      }

      if (!signal.aborted) {
        message.value =
          action === 'copy'
            ? i18n.t('postCard.copied')
            : i18n.t('postCard.saved')
      }
    } catch {
      if (!signal.aborted) {
        message.value =
          action === 'copy'
            ? i18n.t('postCard.failedCopy')
            : i18n.t('postCard.failed')
      }
    } finally {
      if (!signal.aborted) {
        isBusy.value = false
      }
    }
  }

  watch(
    branch,
    () => {
      first.value = '0'
      last.value = String(path.value.length - 1)
    },
    { flush: 'sync' },
  )
  watch(
    scope,
    () => {
      zoom.value = scope.value === 'thread' ? 'width' : 'fit'
    },
    { flush: 'sync' },
  )

  watch(
    zoom,
    () => {
      fit()
    },
    { flush: 'post' },
  )

  watch([posts, () => options.quote], () => {
    shouldAllowPartial.value = false
  })
  // A changed selection must never reuse an encoded page from the old layout.
  watch(
    [posts, options, canvasRef],
    async ([selection, , image], previous) => {
      if (!image) {
        return
      }

      cancel()
      const { signal } = job

      isLoading.value = true

      try {
        const urls = new Set<string>()

        for (const post of selection) {
          for (const content of [post, options.quote && post.quote]) {
            if (!content) {
              continue
            }

            if (options.avatar && content.avatar) {
              urls.add(content.avatar)
            }

            if (options.media) {
              for (const item of content.media) {
                urls.add(item.url)
              }
            }
          }
        }

        await loadImages(urls, images, signal)

        if (signal.aborted) {
          return
        }

        const measure = document.createElement('canvas').getContext('2d')!
        const plan = (mode: string) =>
          layoutCards(
            selection,
            { ...options, mode },
            images,
            measure,
            i18n.t('postCard.missingQuote'),
          )
        let result = plan(options.mode)

        isOversized.value = result.oversized

        if (result.oversized) {
          result = plan('pages')
        }

        if (!result.pages[0]?.items.length) {
          layout.value = undefined
          size.value = ''
          message.value = i18n.t('postCard.empty')
          isLoading.value = false

          return
        }

        if (previous[0] === selection) {
          current.value = Math.min(current.value, result.pages.length - 1)
        } else {
          current.value = Math.max(
            0,
            result.pages.findIndex(page =>
              page.items.some(
                item => item.block.post.id === props.source.current.id,
              ),
            ),
          )
        }

        layout.value = result
      } catch {
        if (!signal.aborted) {
          layout.value = undefined
          size.value = ''
          message.value = i18n.t('postCard.failed')
          isLoading.value = false
        }
      }
    },
    { deep: true, flush: 'post' },
  )
  // Page navigation needs only a fresh rasterization, without remeasuring the thread.
  watch([layout, current], async ([plan, index]) => {
    const image = canvasRef.value

    if (!plan || !image) {
      return
    }

    cancel()
    const { signal } = job

    isLoading.value = true

    try {
      drawCard(image, plan, index, options, images)
      // Fit the new bitmap before the browser paints, independently of PNG encoding.
      size.value = `${image.width} × ${image.height} px · PNG`
      await nextTick()

      if (signal.aborted) {
        return
      }

      fit()
      const item = plan.pages[index]?.items.find(
        item => item.block.post.id === props.source.current.id,
      )

      figureRef.value?.scrollTo(
        0,
        scope.value === 'thread' && item
          ? (Math.max(0, item.y - 70) * image.clientWidth) / 640
          : 0,
      )

      const blob = await encodePng(image)

      if (!signal.aborted) {
        png.value = blob
      }
    } catch {
      if (!signal.aborted) {
        size.value = ''
        message.value = i18n.t('postCard.failed')
      }
    } finally {
      if (!signal.aborted) {
        isLoading.value = false
      }
    }
  })

  onBeforeUnmount(() => {
    cancel()

    for (const bitmap of images.values()) {
      bitmap.close()
    }

    images.clear()
  })

  return {
    scope,
    branch,
    first,
    last,
    path,
    position,
    posts,
    options,
    zoom,
    current,
    shouldAllowPartial,
    isOversized,
    message,
    isBusy,
    isLoading,
    layout,
    size,
    count,
    hasMultiplePages,
    isTall,
    isDisabled,
    exportCard,
  }
}
