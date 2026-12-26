<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { getReaderRuns } from './posts'
import ReaderSettings from './ReaderSettings.vue'
import type { observeReader } from '~/entrypoints/content/reader'
import type { ReaderPost } from './posts'

/**
 * Live reader data from the active X tab.
 */
const props = defineProps<{
  /**
   * Thread, preferences and account-scoped position operations.
   */
  reader: ReturnType<typeof observeReader>
  /**
   * X surface used when the theme follows the page.
   */
  pageTheme: string
}>()

/**
 * Native modal provides keyboard focus containment inside the shadow tree.
 */
const dialogRef = useTemplateRef('dialogRef')
/**
 * Scroll only the reading column, keeping navigation stationary.
 */
const viewportRef = useTemplateRef('viewportRef')
/**
 * Content height can change after media loads.
 */
const contentRef = useTemplateRef('contentRef')

/**
 * Mutually exclusive narrow outline and layout panel.
 */
const panel = shallowRef<'outline' | 'layout'>()
/**
 * Fraction of the scrollable column already covered.
 */
const progress = shallowRef(0)
/**
 * Clipboard action feedback.
 */
const status = shallowRef('')

/**
 * Current thread and alternative continuations.
 */
const rows = computed(() =>
  props.reader.rows.value.map(row => ({
    ...row,
    runs: getReaderRuns(row.post),
  })),
)
/**
 * Shared layout preferences.
 */
const layout = computed(() => props.reader.settings.preferences.value.layout)
/**
 * Plain text for the active path only.
 */
const body = computed(() => rows.value.map(row => row.post.text).join('\n\n'))
/**
 * Estimate using 400 CJK characters or 220 other words per minute.
 */
const minutes = computed(() => {
  const other = body.value.replace(
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,
    '',
  )

  return Math.max(
    1,
    Math.ceil(
      (body.value.length - other.length) / 400
        + (other.match(/\S+/g)?.length ?? 0) / 220,
    ),
  )
})

/**
 * Avoid a database write per scroll event.
 */
let timer: number | undefined

/**
 * Track loaded media and typography changes.
 */
const resize = new ResizeObserver(measure)

/**
 * Recompute the percentage after a scroll or a layout adjustment.
 */
function measure() {
  const el = viewportRef.value

  if (!el) {
    return
  }

  const range = el.scrollHeight - el.clientHeight

  progress.value =
    range > 0 ? Math.min(1, Math.max(0, el.scrollTop / range)) : 1
}

/**
 * Save only while mounted and after a deliberate scroll.
 */
function record() {
  measure()
  window.clearTimeout(timer)
  timer = window.setTimeout(flush, 500)
}

/**
 * Flush outstanding changes on close and page navigation.
 */
function flush() {
  if (timer !== undefined) {
    window.clearTimeout(timer)
    timer = undefined
    props.reader.save(progress.value)
  }
}

/**
 * Navigate to a post after optional branch selection.
 * @param post - Destination post.
 * @param branch - Switch the active path before scrolling.
 */
async function jump(post: ReaderPost, branch = false) {
  if (branch) {
    props.reader.choose(post)
  }

  panel.value = undefined
  await nextTick()
  contentRef.value
    ?.querySelector(`[data-post="${post.id}"]`)
    ?.scrollIntoView({ block: 'start' })
  record()
}

/**
 * Copy only after a user gesture.
 */
async function copy() {
  try {
    await navigator.clipboard.writeText(body.value)
    status.value = i18n.t('reader.copied')
  } catch {
    status.value = i18n.t('errors.actionFailed')
  }
}

/**
 * Return to the original post without changing the surrounding timeline.
 * @param id - Validated post identifier.
 * @returns Public X permalink.
 */
function getUrl(id: string) {
  return `https://x.com/i/web/status/${id}`
}

/**
 * Stop inline playback behind the modal before it advances saved progress.
 * Reader media lives in the shadow tree and remains independently playable.
 * @param target - Existing video or a later playback event target.
 */
function pauseInlineVideo(target: EventTarget | null) {
  if (
    target instanceof HTMLVideoElement
    && !target.paused
    && document.pictureInPictureElement !== target
    && target.closest('article')
  ) {
    target.pause()
  }
}

/**
 * X may start another preview after the dialog opens.
 * @param event - Playback starting in the underlying document.
 */
function onPlay(event: Event) {
  pauseInlineVideo(event.target)
}

onMounted(async () => {
  dialogRef.value?.showModal()
  document.documentElement.toggleAttribute('data-xtk-reading', true)
  document.addEventListener('play', onPlay, true)

  for (const video of document.querySelectorAll('article video')) {
    pauseInlineVideo(video)
  }

  props.reader.refresh()

  if (contentRef.value) {
    resize.observe(contentRef.value)
  }

  window.addEventListener('pagehide', flush)
  const ratio = await props.reader.restore()

  await nextTick()
  const el = viewportRef.value

  if (el && ratio && !el.scrollTop) {
    el.scrollTop = ratio * (el.scrollHeight - el.clientHeight)
  }

  measure()
})
onBeforeUnmount(() => {
  flush()
  resize.disconnect()
  document.removeEventListener('play', onPlay, true)
  window.removeEventListener('pagehide', flush)
  document.documentElement.toggleAttribute('data-xtk-reading', false)
  dialogRef.value?.close()
})
</script>

<template>
  <dialog
    @keydown.esc.stop
    @cancel.prevent="panel ? (panel = undefined) : reader.close()"
    ref="dialogRef"
    :data-xtk-theme="layout.theme === 'auto' ? pageTheme : layout.theme"
    :aria-label="i18n.t('reader.title')"
    class="pointer-events-auto fixed inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none flex-col overflow-hidden bg-background p-0 text-foreground"
  >
    <header class="flex flex-wrap items-center gap-1 border-b p-2 sm:px-5">
      <Button
        @click="reader.close"
        variant="ghost"
        size="sm"
        >← X</Button
      >
      <Button
        @click="panel = panel === 'outline' ? undefined : 'outline'"
        v-if="rows.length > 1"
        class="lg:hidden"
        variant="ghost"
        size="sm"
        >{{ i18n.t('reader.outline') }}</Button
      >
      <span
        class="ml-auto text-xs text-muted-foreground"
        role="status"
        >{{ status }}</span
      >
      <Button
        @click="panel = panel === 'layout' ? undefined : 'layout'"
        :aria-label="i18n.t('reader.layout')"
        :aria-expanded="panel === 'layout'"
        variant="ghost"
        size="sm"
        >Aa</Button
      >
      <Button
        @click="copy"
        variant="ghost"
        size="sm"
        >{{ i18n.t('reader.copy') }}</Button
      >
      <Button
        @click="reader.close"
        :aria-label="i18n.t('archive.close')"
        variant="ghost"
        size="sm"
        >✕</Button
      >
    </header>
    <div class="relative flex min-h-0 flex-1">
      <nav
        v-if="rows.length > 1"
        :aria-label="i18n.t('reader.outline')"
        :class="{ hidden: panel !== 'outline' }"
        class="absolute inset-y-0 left-0 z-10 w-64 max-w-full overflow-auto border-r bg-background p-4 lg:static lg:block"
      >
        <h2 class="mb-3 px-2 text-sm font-semibold">
          {{ i18n.t('reader.outline') }}
        </h2>
        <Button
          @click="jump(post)"
          v-for="({ post }, i) in rows"
          :key="post.id"
          variant="ghost"
          class="w-full justify-start px-2"
          ><span class="text-muted-foreground">{{ i + 1 }}</span
          ><span class="truncate">{{ post.text || post.id }}</span></Button
        >
      </nav>
      <section
        v-if="panel === 'layout'"
        class="absolute inset-y-0 right-0 z-20 w-md max-w-full overflow-auto border-l bg-background p-5 shadow-lg"
      >
        <h2 class="mb-5 font-semibold">{{ i18n.t('reader.layout') }}</h2>
        <ReaderSettings :settings="reader.settings" />
        <p
          v-if="reader.settings.hasError.value"
          role="alert"
        >
          {{ i18n.t('settings.saveFailed') }}
        </p>
      </section>
      <main
        @scroll="record"
        ref="viewportRef"
        class="min-w-0 flex-1 overflow-y-auto overscroll-contain px-5 sm:px-10"
        tabindex="0"
      >
        <div
          ref="contentRef"
          :style="{ maxWidth: `${layout.width}px` }"
          class="mx-auto py-10 wrap-anywhere sm:py-16"
        >
          <p class="mb-6 text-sm text-muted-foreground">
            {{ i18n.t('reader.summary', [rows.length, minutes]) }}
          </p>
          <article
            v-for="({ post, branches, missing, quote, runs }, i) in rows"
            :key="post.id"
            :data-post="post.id"
            :class="{ 'border-t pt-9': i && layout.dividers }"
            class="scroll-mt-6 pb-9"
          >
            <a
              v-if="missing && post.parent"
              :href="getUrl(post.parent)"
              target="_blank"
              rel="noreferrer"
              class="mb-4 block text-sm underline"
              >{{ i18n.t('reader.missing') }}</a
            >
            <div class="mb-5 flex items-center gap-3 text-sm">
              <img
                v-if="post.avatar"
                :src="post.avatar"
                alt=""
                referrerpolicy="no-referrer"
                class="size-10 rounded-full"
              />
              <div>
                <strong>{{ post.name }}</strong> <span v-if="post.author"
                  >@{{ post.author }}</span
                >
                <time
                  v-if="layout.time && post.date"
                  class="block text-xs text-muted-foreground"
                  >{{ new Date(post.date).toLocaleString() }}</time
                >
              </div>
              <a
                :href="getUrl(post.id)"
                rel="noreferrer"
                target="_blank"
                class="ml-auto shrink-0 text-xs underline"
                >{{ i + 1 }} / {{ rows.length }} ↗</a
              >
            </div>
            <div
              :class="{ 'font-serif': layout.font === 'serif' }"
              :style="{
                fontSize: `${layout.size}px`,
                lineHeight: layout.height,
              }"
              dir="auto"
              class="whitespace-pre-wrap"
            >
              <template
                v-for="(run, j) in runs"
                :key="j"
                ><component
                  :is="run.href ? 'a' : 'span'"
                  :href="run.href"
                  :class="{
                    'font-bold': run.bold,
                    italic: run.italic,
                    'underline underline-offset-4': run.href,
                  }"
                  target="_blank"
                  rel="noreferrer"
                  ><template
                    v-for="(line, k) in run.value.split('\n')"
                    :key="k"
                    ><span
                      v-if="k"
                      :style="{ height: `${layout.gap}em` }"
                      class="block"
                    />{{ line }}</template
                  ></component
                ></template
              >
            </div>
            <a
              v-if="
                post.partial || (!post.text && !reader.media(post.id).length)
              "
              :href="getUrl(post.id)"
              class="mt-4 block text-sm underline"
              target="_blank"
              rel="noreferrer"
              >{{ i18n.t('reader.partial') }}</a
            >
            <template v-if="layout.media">
              <div
                v-for="item in reader.media(post.id)"
                :key="item.id"
                class="mt-5"
              >
                <img
                  v-if="item.imageUrl && item.kind === 'photo'"
                  :src="item.imageUrl"
                  :alt="item.altText ?? ''"
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  class="mx-auto max-h-[75vh] rounded-lg"
                />
                <video
                  v-else-if="item.variants[0]"
                  :src="item.variants[0].url"
                  preload="none"
                  class="w-full rounded-lg"
                  controls
                  playsinline
                />
                <a
                  v-else
                  :href="getUrl(post.id)"
                  target="_blank"
                  rel="noreferrer"
                  class="underline"
                  >{{ i18n.t('reader.original') }}</a
                >
              </div>
            </template>
            <a
              v-if="layout.quotes && post.quote"
              :href="getUrl(post.quote)"
              target="_blank"
              rel="noreferrer"
              class="mt-5 block rounded-xl border p-4 text-base whitespace-pre-wrap"
              ><strong
                v-if="quote?.author"
                class="block"
                >@{{ quote.author }}</strong
              >{{ quote?.text || i18n.t('reader.missing') }} ↗</a
            >
            <Button
              @click="jump(branch, true)"
              v-for="branch in branches"
              :key="branch.id"
              variant="outline"
              class="mt-4 max-w-full"
              >{{ i18n.t('reader.branch') }} ↳
              <span class="truncate">{{
                branch.text || branch.id
              }}</span></Button
            >
          </article>
          <footer
            class="flex flex-wrap items-center gap-3 border-t pt-5 text-sm text-muted-foreground"
          >
            <p>{{ i18n.t('reader.loaded') }}</p>
            <Button
              @click="reader.close"
              size="sm"
              variant="outline"
              >{{ i18n.t('reader.back') }}</Button
            >
            <Button
              @click="reader.expand"
              v-if="reader.canExpand.value"
              size="sm"
              variant="outline"
              >{{ i18n.t('reader.more') }}</Button
            >
            <Button
              @click="reader.refresh"
              size="sm"
              variant="outline"
              >{{ i18n.t('reader.refresh') }}</Button
            >
          </footer>
        </div>
      </main>
    </div>
    <div
      class="flex items-center gap-3 border-t px-5 py-2 text-xs tabular-nums"
    >
      <div class="h-1 flex-1 overflow-hidden rounded-sm bg-muted">
        <div
          :style="{ width: `${progress * 100}%` }"
          class="h-full bg-foreground"
        />
      </div>
      {{ Math.round(progress * 100) }}%
    </div>
  </dialog>
</template>
