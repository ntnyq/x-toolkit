<script lang="ts" setup>
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FileArchive,
  ScanText,
  X,
} from '@lucide/vue'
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
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import { Label } from '~/components/ui/label'
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Slider } from '~/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { THEMES } from '../constants'
import { buildFilename, createArchive, encodePng } from '../utils/export'
import { createSettings, layoutCards } from '../utils/layout'
import { drawCard, loadImages } from '../utils/render'
import CardSections from './CardSections.vue'
import type { CardSource } from '~/entrypoints/content/postCard'
import type { CardLayout } from '../types'

/**
 * Snapshot captured by the selected More action.
 */
const props = defineProps<{
  /**
   * Frozen post and available thread paths.
   */
  source: CardSource
}>()

/**
 * Release the draft when the dialog closes.
 */
const emit = defineEmits<{
  /**
   * Fired on dismissal, including Escape.
   */
  close: []
}>()

/**
 * Current export surface in the extension shadow root.
 */
const canvasRef = useTemplateRef('canvasRef')
/**
 * Scrollable viewport used for fitting and positioning the selected post.
 */
const figureRef = useTemplateRef('figureRef')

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
 * Keep zero counts distinct from unavailable public metrics.
 */
const hasStats = computed(() =>
  posts.value.some(post => post.stats.some(Boolean)),
)
/**
 * Hide the quote control for standalone posts.
 */
const hasQuote = computed(() => posts.value.some(post => post.quote))
/**
 * Thumbnail colors independent of the surrounding extension theme.
 */
const styles = computed(() =>
  THEMES.map(({ name, colors, paper, dark }) => ({
    name: i18n.t(`postCard.${name}`),
    background:
      colors.length > 1
        ? `linear-gradient(130deg,${colors.join(',')})`
        : colors[0]
          || 'repeating-conic-gradient(#ddd 0 25%,white 0 50%) 0/12px 12px',
    paper,
    ink: dark ? '#b9c7e3' : '#54627a',
  })),
)
/**
 * Active theme before manual adjustments.
 */
const preset = computed(() => THEMES[Number(options.theme)]!)
/**
 * Gradient presets include shadows by default.
 */
const hasShadow = computed(() => preset.value.colors.length > 1)
/**
 * Only preset-owned fields affect the reset indicator.
 */
const isAdjusted = computed(
  () =>
    options.radius !== preset.value.radius
    || options.dark !== preset.value.dark
    || options.shadow !== hasShadow.value,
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
  () => options.mode === 'full' && (layout.value?.pages[0]?.height ?? 0) > 1280,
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
 * Describe omitted content or the active long-post strategy.
 */
const info = computed(() => {
  const omitted = layout.value?.omitted

  if (omitted) {
    return omitted === 'media'
      ? i18n.t('postCard.omitMedia')
      : omitted === 'quote'
        ? i18n.t('postCard.omitQuote')
        : i18n.t('postCard.omitText')
  }

  if (isOversized.value) {
    return i18n.t('postCard.large')
  }

  return options.mode === 'full'
    ? i18n.t('postCard.extend')
    : hasMultiplePages.value
      ? i18n.t('postCard.split')
      : i18n.t('postCard.fits')
})
/**
 * Live feedback, prioritizing errors over general guidance.
 */
const status = computed(
  () =>
    message.value
    || (isBusy.value || (isLoading.value && !size.value)
      ? i18n.t('postCard.busy')
      : isOversized.value
        ? i18n.t('postCard.large')
        : !options.author || !options.avatar
          ? i18n.t('postCard.privacy')
          : hasMultiplePages.value
            ? i18n.t('postCard.current')
            : i18n.t('postCard.local')),
)

/**
 * Number of possible starts through the selected post.
 */
const startCount = computed(() => position.value + 1)
/**
 * Number of possible ends from the selected post onward.
 */
const endCount = computed(() => path.value.length - position.value)
/**
 * Compact navigation label for narrow screens.
 */
const pageLabel = computed(() =>
  hasMultiplePages.value
    ? `${current.value + 1} / ${count.value}`
    : isTall.value
      ? i18n.t('postCard.long')
      : layout.value?.omitted
        ? i18n.t('postCard.cut')
        : size.value
          ? '1 / 1'
          : '',
)

/**
 * Display controls shared by every post on the path.
 */
const CHECKS = ['author', 'avatar', 'date', 'stats', 'media'] as const
/**
 * Dimension keys, minimums, maximums and increments in pixels.
 */
const SLIDERS = [
  ['width', 800, 2000, 100],
  ['radius', 0, 40, 2],
  ['padding', 16, 56, 2],
  ['font', 16, 28, 1],
] as const
/**
 * Decoded images scoped to this dialog.
 */
const images = new Map<string, ImageBitmap>()
/**
 * Available background margins in design pixels.
 */
const MARGINS = ['0', '16', '36', '56']
/**
 * Each revision owns its pending image decodes and archive writes.
 */
let job = new AbortController()

/**
 * Apply a single-thumb slider update.
 * @param key - Layout dimension bound to the slider.
 * @param value - Current thumb positions.
 */
function setSlider(
  key: (typeof SLIDERS)[number][0],
  value: number[] | undefined,
) {
  options[key] = value?.[0] ?? options[key]
}

/**
 * Restore only fields owned by the current preset.
 */
function restoreStyle() {
  options.radius = preset.value.radius
  options.dark = preset.value.dark
  options.shadow = preset.value.colors.length > 1
}

/**
 * Return this draft to the single-post defaults.
 */
function reset() {
  scope.value = 'single'
  branch.value = '0'
  first.value = '0'
  last.value = String(path.value.length - 1)
  current.value = 0
  zoom.value = 'fit'
  shouldAllowPartial.value = false
  Object.assign(options, createSettings())
}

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
        action === 'copy' ? i18n.t('postCard.copied') : i18n.t('postCard.saved')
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

/**
 * Keep portalled controls inside the dialog when Shadow DOM retargets a click.
 * @param event - Outside interaction reported by the dialog layer.
 */
function handleInteractOutside(event: CustomEvent<{ originalEvent: Event }>) {
  const path = event.detail.originalEvent.composedPath()

  if (
    path.some(
      node =>
        node instanceof Element
        && node.matches(
          '[data-slot="select-content"], [data-slot="dropdown-menu-content"]',
        ),
    )
  ) {
    event.preventDefault()
  }
}

watch(
  preset,
  () => {
    restoreStyle()
  },
  { flush: 'sync' },
)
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
</script>

<template>
  <Dialog
    @update:open="!$event && emit('close')"
    open
  >
    <DialogContent
      @interact-outside="handleInteractOutside"
      @keydown.esc.stop.prevent="emit('close')"
      :aria-describedby="undefined"
      :show-close-button="false"
      class="pointer-events-auto w-[min(1140px,98vw)] max-w-full overflow-hidden rounded-2xl p-0 text-foreground sm:max-w-full max-[760px]:w-screen max-[760px]:rounded-none"
    >
      <main>
        <header>
          <ScanText class="logo" /><DialogTitle class="font-semibold">{{
            i18n.t('postCard.title')
          }}</DialogTitle>
          <Button
            @click="reset"
            id="reset"
            variant="ghost"
            size="sm"
            >{{ i18n.t('postCard.reset') }}</Button
          ><Button
            @click="emit('close')"
            :aria-label="i18n.t('archive.close')"
            variant="ghost"
            size="icon-sm"
            ><X
          /></Button>
        </header>
        <div class="work">
          <section>
            <div class="bar">
              <small>{{ size }}</small>
              <Select v-model="zoom"
                ><SelectTrigger
                  :aria-label="i18n.t('postCard.zoom')"
                  id="zoom"
                  ><SelectValue /></SelectTrigger
                ><SelectContent align="end"
                  ><SelectItem value="fit">{{
                    i18n.t('postCard.fit')
                  }}</SelectItem
                  ><SelectItem value="width">{{
                    i18n.t('postCard.fitWidth')
                  }}</SelectItem
                  ><SelectItem value="1">100%</SelectItem></SelectContent
                ></Select
              >
            </div>
            <figure ref="figureRef">
              <canvas
                v-show="size"
                ref="canvasRef"
                :aria-label="i18n.t('postCard.preview')"
              />
            </figure>
            <nav>
              <Button
                @click="current--"
                v-if="hasMultiplePages"
                :disabled="isLoading || current === 0"
                id="prev"
                variant="outline"
                size="sm"
                >{{ i18n.t('postCard.previous') }}</Button
              ><span aria-live="polite">{{ pageLabel }}</span><Button
                @click="current++"
                v-if="hasMultiplePages"
                :disabled="isLoading || current >= count - 1"
                id="next"
                variant="outline"
                size="sm"
                >{{ i18n.t('postCard.next') }}</Button
              ><Button
                @click="options.mode = 'pages'"
                v-if="isTall || isOversized"
                variant="outline"
                size="sm"
                >{{ i18n.t('postCard.paginate') }}</Button
              >
            </nav>
          </section>
          <aside>
            <div
              v-if="layout?.partial"
              class="check py-3"
            >
              <Checkbox
                v-model="shouldAllowPartial"
                id="partial"
              /><Label for="partial"
                >{{ i18n.t('postCard.partial') }} ·
                {{ i18n.t('postCard.allow') }}</Label
              >
            </div>
            <CardSections :adjusted="isAdjusted">
              <template #presets>
                <RadioGroup
                  v-model="options.theme"
                  :aria-label="i18n.t('postCard.presets')"
                  class="presets"
                >
                  <RadioGroupItem
                    v-for="(style, i) in styles"
                    v-slot="{ checked }"
                    :key="i"
                    :value="String(i)"
                    :aria-label="style.name"
                    class="preset"
                  >
                    <span
                      :style="{
                        background: style.background,
                        '--paper': style.paper,
                        '--ink': style.ink,
                      }"
                      class="tile"
                      ><Check v-if="checked" /></span
                    >{{ style.name }}
                  </RadioGroupItem></RadioGroup
                >
              </template>
              <template #mode>
                <ToggleGroup
                  v-model="options.mode"
                  :aria-label="i18n.t('postCard.mode')"
                  ><ToggleGroupItem
                    :disabled="isOversized"
                    value="full"
                    >{{ i18n.t('postCard.full') }}</ToggleGroupItem
                  ><ToggleGroupItem value="cut">{{
                    i18n.t('postCard.cut')
                  }}</ToggleGroupItem
                  ><ToggleGroupItem value="pages">{{
                    i18n.t('postCard.pages')
                  }}</ToggleGroupItem></ToggleGroup
                >
                <div
                  v-if="options.mode !== 'full'"
                  class="ratio"
                >
                  <small>{{ i18n.t('postCard.ratio') }}</small
                  ><ToggleGroup
                    v-model="options.ratio"
                    :aria-label="i18n.t('postCard.ratio')"
                    ><ToggleGroupItem value="1">1:1</ToggleGroupItem
                    ><ToggleGroupItem value="1.25">4:5</ToggleGroupItem
                    ><ToggleGroupItem value="1.7777777778"
                      >9:16</ToggleGroupItem
                    ></ToggleGroup
                  >
                </div>
                <p>{{ info }}</p>
              </template>
              <template #scope>
                <p v-if="path.length === 1">{{ i18n.t('postCard.hint') }}</p>
                <ToggleGroup
                  v-model="scope"
                  v-else
                  :aria-label="i18n.t('postCard.scope')"
                  ><ToggleGroupItem value="single">{{
                    i18n.t('postCard.single')
                  }}</ToggleGroupItem
                  ><ToggleGroupItem value="thread"
                    >{{ i18n.t('postCard.thread') }} ·
                    {{ path.length }}</ToggleGroupItem
                  ></ToggleGroup
                >
                <div
                  v-if="scope === 'thread'"
                  class="mt-3 flex flex-wrap gap-2"
                >
                  <Select
                    v-model="branch"
                    v-if="source.paths.length > 1"
                    ><SelectTrigger
                      :aria-label="i18n.t('postCard.branch')"
                      class="w-full"
                      ><SelectValue /></SelectTrigger
                    ><SelectContent
                      ><SelectItem
                        v-for="(items, i) in source.paths"
                        :key="i"
                        :value="String(i)"
                        >{{ i18n.t('postCard.branch') }} {{ i + 1 }} ·
                        {{ items.length }} ·
                        {{ items.at(-1)?.text.slice(0, 24) }}</SelectItem
                      ></SelectContent
                    ></Select
                  >
                  <Select v-model="first"
                    ><SelectTrigger :aria-label="i18n.t('postCard.start')"
                      ><SelectValue /></SelectTrigger
                    ><SelectContent
                      ><SelectItem
                        v-for="i in startCount"
                        :key="i"
                        :value="String(i - 1)"
                        >{{ i18n.t('postCard.start') }} {{ i }}</SelectItem
                      ></SelectContent
                    ></Select
                  >
                  <Select v-model="last"
                    ><SelectTrigger :aria-label="i18n.t('postCard.end')"
                      ><SelectValue /></SelectTrigger
                    ><SelectContent
                      ><SelectItem
                        v-for="i in endCount"
                        :key="i"
                        :value="String(position + i - 1)"
                        >{{ i18n.t('postCard.end') }}
                        {{ position + i }}</SelectItem
                      ></SelectContent
                    ></Select
                  >
                </div>
                <div
                  v-if="hasQuote"
                  class="check quote"
                >
                  <Checkbox
                    v-model="options.quote"
                    id="quote"
                  /><Label for="quote">{{ i18n.t('postCard.quote') }}</Label>
                </div>
              </template>
              <template #content>
                <div class="checks">
                  <div
                    v-for="(label, i) in CHECKS"
                    :key="i"
                    class="check"
                  >
                    <Checkbox
                      v-model="options[label]"
                      :disabled="label === 'stats' && !hasStats"
                      :id="`c${i}`"
                    /><Label :for="`c${i}`">{{
                      i18n.t(`postCard.${label}`)
                    }}</Label>
                  </div>
                </div>
                <p v-if="!hasStats">{{ i18n.t('postCard.noStats') }}</p>
              </template>
              <template #layout>
                <div
                  v-for="([name, min, max, step], i) in SLIDERS"
                  :key="i"
                  class="setting"
                >
                  <Label :id="`s${i}`">{{ i18n.t(`postCard.${name}`) }}</Label
                  ><Slider
                    @update:model-value="setSlider(name, $event)"
                    :aria-label="i18n.t(`postCard.${name}`)"
                    :model-value="[options[name]]"
                    :min
                    :max
                    :step
                  /><output>{{ options[name] }} px</output>
                </div>
              </template>
              <template #adjust>
                <div class="ratio">
                  <small>{{ i18n.t('postCard.margin') }}</small
                  ><ToggleGroup
                    v-model="options.margin"
                    :aria-label="i18n.t('postCard.margin')"
                    ><ToggleGroupItem
                      v-for="value in MARGINS"
                      :key="value"
                      :value
                      >{{ value }}</ToggleGroupItem
                    ></ToggleGroup
                  >
                </div>
                <div class="mt-3 flex flex-wrap items-center gap-2">
                  <Checkbox
                    v-model="options.dark"
                    id="card-dark"
                  /><Label for="card-dark">{{ i18n.t('postCard.dark') }}</Label
                  ><Checkbox
                    v-model="options.shadow"
                    :disabled="!preset.colors.length"
                    id="card-shadow"
                  /><Label for="card-shadow">{{
                    i18n.t('postCard.shadow')
                  }}</Label
                  ><Button
                    @click="restoreStyle"
                    v-if="isAdjusted"
                    variant="ghost"
                    size="sm"
                    >{{ i18n.t('postCard.reset') }}</Button
                  >
                </div>
              </template>
            </CardSections>
          </aside>
        </div>
        <footer>
          <span role="status">{{ status }}</span>
          <Button
            @click="exportCard('copy')"
            :disabled="isDisabled"
            id="copy"
            variant="outline"
            ><Copy />{{ i18n.t('postCard.copy') }}</Button
          >
          <div
            :class="{ split: hasMultiplePages }"
            :aria-label="i18n.t('postCard.save')"
            class="download"
            role="group"
          >
            <Button
              @click="exportCard('save')"
              :disabled="isDisabled"
              id="save"
              ><Download />{{ i18n.t('postCard.save') }}</Button
            >
            <DropdownMenu v-if="hasMultiplePages">
              <DropdownMenuTrigger as-child
                ><Button
                  :disabled="isDisabled"
                  :aria-label="i18n.t('postCard.more')"
                  id="more"
                  ><ChevronDown /></Button
              ></DropdownMenuTrigger>
              <DropdownMenuContent
                :side-offset="6"
                align="end"
                side="top"
              >
                <DropdownMenuItem
                  @select="exportCard('zip')"
                  id="zip"
                  ><FileArchive />{{ i18n.t('postCard.zip') }}</DropdownMenuItem
                >
              </DropdownMenuContent></DropdownMenu
            >
          </div>
        </footer>
      </main></DialogContent
    ></Dialog
  >
</template>

<style scoped>
main {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  height: min(880px, 98dvh);
  min-width: 0;
}
header,
footer,
nav,
.bar,
.ratio,
.check {
  display: flex;
  align-items: center;
  gap: 10px;
}
header,
footer {
  padding: 12px 22px;
}
header {
  border-bottom: 1px solid var(--xtk-line, var(--xtk-default-line));
  font-size: 17px;
}
small,
footer span,
nav,
p {
  font-size: 13px;
  color: var(--xtk-muted, var(--xtk-default-muted));
}
button:not(:disabled),
label[for] {
  cursor: pointer;
}
.logo {
  color: var(--xtk-accent, var(--xtk-theme-accent));
}
#reset,
#zoom {
  margin-left: auto;
}
#zoom {
  width: 120px;
}
.work {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 350px;
  min-height: 0;
}
section {
  display: flex;
  flex-direction: column;
  background: var(--xtk-surface, var(--xtk-default-surface));
  min-height: 0;
  min-width: 0;
}
.bar {
  padding: 12px 20px;
}
figure {
  margin: 0;
  overflow: auto;
  flex: 1;
  display: flex;
  padding: 0 22px 2px;
}
canvas {
  margin: auto;
  max-width: none;
  flex: none;
  background: repeating-conic-gradient(#e3e6ec 0 25%, white 0 50%) 0/16px 16px;
}
aside {
  padding: 0 22px;
  overflow: auto;
  border-left: 1px solid var(--xtk-line, var(--xtk-default-line));
}
aside :deep(.presets) {
  grid-template-columns: repeat(3, 1fr);
  gap: 10px 12px;
}
aside :deep(.preset) {
  aspect-ratio: auto;
  border: none;
  box-shadow: none;
  width: 100%;
  height: auto;
  border-radius: 6px;
  color: inherit;
  font-size: 12px;
}
.tile {
  display: grid;
  position: relative;
  place-items: center;
  height: 48px;
  border-radius: 7px;
  border: 1px solid #0002;
  margin-bottom: 5px;
}
.tile:after {
  content: '';
  width: 66%;
  height: 30px;
  border-radius: 4px;
  background:
    linear-gradient(var(--ink), var(--ink)) 8px 8px/28% 3px no-repeat,
    linear-gradient(var(--ink), var(--ink)) 8px 15px/70% 2px no-repeat,
    linear-gradient(var(--ink), var(--ink)) 8px 20px/50% 2px no-repeat,
    var(--paper);
  box-shadow: 0 2px 5px #0002;
}
.tile svg {
  position: absolute;
  right: 3px;
  bottom: 3px;
  background: var(--xtk-accent, var(--xtk-theme-accent));
  color: white;
  border-radius: 50%;
  width: 16px;
  height: 16px;
  padding: 2px;
}
.preset[aria-checked='true'] .tile {
  outline: 2px solid var(--xtk-accent, var(--xtk-theme-accent));
  outline-offset: 2px;
}
.preset:hover .tile {
  filter: brightness(0.96);
}
aside :deep([data-slot='toggle-group']),
aside :deep([data-slot='toggle-group-item']) {
  flex: 1;
}
aside :deep([data-slot='toggle-group-item']) {
  font-size: 13px;
}
aside :deep([data-slot='toggle-group-item'][aria-pressed='true']),
aside :deep(.preset[aria-checked='true']) {
  color: var(--xtk-accent, var(--xtk-theme-accent));
  font-weight: 600;
}
.ratio,
p {
  margin-top: 10px;
}
.checks {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 15px 6px;
}
.quote {
  margin-top: 14px;
}
.check {
  gap: 7px;
}
.setting {
  display: grid;
  grid-template-columns: 68px 1fr 64px;
  gap: 10px;
  margin-top: 11px;
  align-items: center;
}
output {
  background: var(--xtk-surface, var(--xtk-default-surface));
  padding: 4px;
  text-align: center;
  border-radius: 6px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
footer {
  border-top: 1px solid var(--xtk-line, var(--xtk-default-line));
}
footer span {
  margin-right: auto;
}
nav {
  justify-content: center;
  padding: 8px 6px 12px;
}
@media (max-width: 760px) {
  main {
    width: 100%;
    border-radius: 0;
  }
  .work {
    display: block;
    height: auto;
    overflow: auto;
  }
  section {
    height: 44dvh;
    position: sticky;
    top: 0;
    z-index: 5;
    border-bottom: 1px solid var(--xtk-line, var(--xtk-default-line));
  }
  aside {
    border: 0;
    padding: 0 16px;
  }
  footer {
    flex-wrap: wrap;
    gap: 5px;
    padding: 8px 10px;
  }
  footer button[data-slot] {
    flex: 1;
    padding: 0 2px;
    font-size: 12px;
    gap: 4px;
  }
  footer svg,
  header small {
    display: none;
  }
  footer span {
    width: 100%;
    font-size: 12px;
  }
  header {
    gap: 6px;
    padding: 8px 10px;
    font-size: 15px;
  }
  .logo {
    width: 18px;
  }
  #reset {
    padding: 0 5px;
    font-size: 13px;
  }
  #zoom {
    width: 110px;
    font-size: 13px;
    padding: 0 9px;
  }
  .bar {
    padding: 6px 12px;
  }
  figure {
    padding: 0 10px 2px;
  }
  nav {
    padding: 4px;
  }
  .bar small {
    font-size: 12px;
  }
}
@media (max-height: 540px) {
  section {
    position: static;
    height: 300px;
  }
  .work {
    display: block;
    overflow: auto;
  }
}

@media (max-width: 760px) {
  nav {
    gap: 6px;
  }
  nav button[data-slot] {
    padding: 0 8px;
  }
}
.download {
  display: inline-flex;
  align-items: center;
}
.split #save {
  border-radius: 6px 0 0 6px;
}
.download :deep(#more) {
  border-radius: 0 6px 6px 0;
  border-left: 1px solid #fff6;
  width: 36px;
  padding: 0;
  flex: none;
}
.download :deep(#more svg) {
  display: block;
  transition: transform 0.15s;
}
.download :deep(#more[aria-expanded='true'] svg) {
  transform: rotate(180deg);
}
.download button:focus-visible {
  position: relative;
  z-index: 1;
}
#zip {
  cursor: pointer;
}
@media (max-width: 760px) {
  .download {
    flex: 1.35;
  }
  .download :deep(#more) {
    width: 40px;
  }
}

@media (max-width: 760px) {
  main {
    height: 100dvh;
  }
  footer button[data-slot] {
    white-space: normal;
    line-height: 1.1;
  }
  nav {
    font-size: 12px;
  }
}
</style>
