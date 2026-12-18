<script lang="ts" setup>
import {
  BadgeCheck,
  Bookmark,
  ChartNoAxesColumn,
  Check,
  Download,
  Ellipsis,
  Heart,
  MessageCircle,
  Play,
  Repeat2,
  RotateCcw,
  Upload,
} from '@lucide/vue'
import { useTimeoutFn } from '@vueuse/core'
import { computed, shallowRef } from 'vue'
import toolkitIcon from '../../../assets/images/toolkit.svg'
import type en from '../locales/en.json'

/**
 * Labels for the interactive sample and its panel title.
 */
const props = defineProps<{
  /**
   * Post text, actions and status messages in the current language.
   */
  copy: typeof en.demo
  /**
   * Localized name displayed next to the extension icon.
   */
  productName: string
}>()

/**
 * Completes the preview locally after the 1.5 second progress animation.
 */
const { start, isPending } = useTimeoutFn(completeDemo, 1500, {
  immediate: false,
})

/**
 * Whether the button offers to reset the completed preview.
 */
const isComplete = shallowRef(false)
/**
 * Visibility of the panel anchored to the post download action.
 */
const isOpen = shallowRef(true)
/**
 * Whether the panel lists media from several posts.
 */
const isBatch = shallowRef(false)
/**
 * Resolution shared by the video and batch previews.
 */
const quality = shallowRef('1080p')
/**
 * Sample media IDs included in the batch.
 */
const selection = shallowRef(['video', 'photo'])

/**
 * Sample batch items, including the video at the chosen resolution.
 */
const media = computed(() => [
  { id: 'video', image: 'train', label: quality.value, format: 'MP4' },
  { id: 'cover', image: 'train', label: props.copy.cover, format: 'JPG' },
  { id: 'photo', image: 'meadow', label: props.copy.photo, format: 'JPG' },
])

/**
 * Sample MP4 resolutions and file sizes, highest resolution first.
 */
const qualities = [
  { label: '1080p', size: '18.6 MB' },
  { label: '720p', size: '9.4 MB' },
  { label: '480p', size: '4.2 MB' },
]

/**
 * Marks the simulated transfer as finished until the next selection.
 */
function completeDemo() {
  isComplete.value = true
}

/**
 * Switches the sample panel while preserving the selected video quality.
 * @param batch - Whether to list selectable media across posts.
 */
function selectMode(batch: boolean) {
  isBatch.value = batch
  isComplete.value = false
}

/**
 * Runs or resets the preview without requesting a real download.
 */
function toggleDemo() {
  if (isComplete.value) {
    isComplete.value = false
  } else {
    start()
  }
}
</script>

<template>
  <section
    :class="{ open: isOpen }"
    :aria-label="copy.name"
    class="demo"
  >
    <div class="post">
      <div class="author">
        <img
          src="/landing/meadow.webp"
          width="44"
          height="44"
          alt=""
        />
        <strong>Haru</strong>
        <BadgeCheck
          :size="19"
          fill="var(--blue)"
          stroke="white"
        />
        <span>@haru_film · {{ copy.time }}</span>
        <Ellipsis :size="20" />
      </div>
      <p>{{ copy.post }}</p>
      <div class="frame">
        <img
          :alt="copy.image"
          src="/landing/train.webp"
          width="1040"
          height="585"
        />
        <span
          ><Play
            :size="11"
            fill="currentColor"
          />
          0:24</span
        >
      </div>
      <div class="toolbar">
        <span><MessageCircle /> 24</span>
        <span><Repeat2 /> 186</span>
        <span><Heart /> 2.4K</span>
        <span><ChartNoAxesColumn /> 36K</span>
        <Bookmark />
        <Upload />
        <button
          @click="isOpen = !isOpen"
          :aria-label="copy.panel"
          :title="copy.panel"
          :aria-expanded="isOpen"
          type="button"
          aria-controls="preview"
        >
          <Download />
        </button>
      </div>
    </div>
    <Transition
      name="panel"
      appear
    >
      <div
        v-show="isOpen"
        id="preview"
        class="picker"
      >
        <div class="title">
          <img
            :src="toolkitIcon"
            alt=""
            width="26"
            height="26"
          />
          {{ productName }}
          <span>{{ copy.badge }}</span>
        </div>
        <fieldset
          @change="isComplete = false"
          :disabled="isPending"
        >
          <div
            :class="{ batch: isBatch }"
            class="tabs"
          >
            <button
              @click="selectMode(false)"
              :aria-pressed="!isBatch"
              type="button"
            >
              {{ copy.quality }}
            </button>
            <button
              @click="selectMode(true)"
              :aria-pressed="isBatch"
              type="button"
            >
              {{ copy.batch }}
            </button>
          </div>
          <div
            v-if="isBatch"
            class="options"
          >
            <label
              v-for="item in media"
              :key="item.id"
            >
              <input
                v-model="selection"
                :value="item.id"
                type="checkbox"
              />
              <img
                :src="`/landing/${item.image}.webp`"
                width="42"
                height="28"
                alt=""
              />
              {{ item.label }}
              <small>{{ item.format }}</small>
            </label>
          </div>
          <div
            v-else
            class="options"
          >
            <label
              v-for="option in qualities"
              :key="option.label"
            >
              <input
                v-model="quality"
                :value="option.label"
                type="radio"
                name="quality"
              />
              {{ option.label }}
              <em v-if="option === qualities[0]">{{ copy.best }}</em>
              <small>MP4 · {{ option.size }}</small>
            </label>
          </div>
        </fieldset>
        <button
          @click="toggleDemo"
          :class="{ pending: isPending, complete: isComplete }"
          :disabled="isPending || (isBatch && !selection.length)"
          :aria-label="isComplete ? copy.reset : undefined"
          :title="isComplete ? copy.reset : copy.name"
          type="button"
          class="download"
          aria-live="polite"
        >
          <template v-if="isComplete"
            ><Check :size="18" /> {{ copy.done }} <RotateCcw :size="14"
          /></template>
          <template v-else-if="isPending">{{ copy.saving }}</template>
          <template v-else
            ><Download :size="18" /> {{ copy.save }}
            {{ isBatch ? `(${selection.length})` : '' }}</template
          >
        </button>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.demo {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 20px;
  max-width: 864px;
  margin: auto;
  text-align: left;
  font-size: 15px;
}
.post,
.picker {
  border: 1px solid var(--line);
  border-radius: 22px;
  background: var(--surface);
  box-shadow:
    0 22px 55px -15px #18476930,
    0 3px 10px #172e460b;
}
@media (min-width: 761px) {
  .demo {
    position: relative;
  }
  .picker {
    position: absolute;
    right: 0;
  }
  .post {
    max-width: calc(100% - 340px);
    transition: margin-right 0.35s ease;
  }
  .open .post {
    margin-right: 340px;
  }
}
.post {
  padding: 18px 20px 10px;
  width: 524px;
  min-width: 0;
}
.author,
.title,
.toolbar,
.toolbar span,
.frame span,
label,
.download {
  display: flex;
  align-items: center;
}
.author {
  gap: 4px;
  color: var(--muted);
}
.author img {
  border-radius: 50%;
  margin-right: 6px;
  object-fit: cover;
  object-position: bottom;
  height: 44px;
}
.author strong {
  color: var(--ink);
  font-size: 16px;
}
.author svg:last-child {
  margin-left: auto;
}
.post p {
  margin: 10px 0 13px;
  font-size: 17px;
}
.frame {
  position: relative;
}
.frame img {
  border-radius: 15px;
  width: 100%;
  aspect-ratio: 16/9;
  object-fit: cover;
}
.frame span {
  position: absolute;
  left: 10px;
  bottom: 10px;
  background: #000b;
  border-radius: 5px;
  color: #fff;
  font-size: 12px;
  gap: 4px;
  font-weight: 550;
  padding: 2px 6px;
}
.toolbar {
  justify-content: space-between;
  margin-top: 8px;
  color: var(--muted);
  font-size: 13px;
}
.toolbar span {
  gap: 6px;
}
.toolbar svg {
  width: 18px;
  height: 18px;
}
.toolbar button {
  display: grid;
  place-items: center;
  height: 38px;
  width: 38px;
  color: var(--blue);
  background: var(--tint);
  border-radius: 50%;
}
.toolbar button:hover {
  background: var(--blue);
  color: white;
}
.toolbar button svg {
  width: 21px;
  height: 21px;
}
.picker {
  flex: none;
  width: 320px;
  padding: 18px;
  transform-origin: bottom left;
}
.title {
  gap: 9px;
  font-size: 17px;
  letter-spacing: -0.035em;
  font-weight: 740;
}
.title span {
  margin-left: auto;
  background: var(--hover);
  color: var(--muted);
  font-size: 12px;
  font-weight: 550;
  letter-spacing: 0;
  border-radius: 12px;
  padding: 3px 9px;
}
.tabs {
  position: relative;
  display: flex;
  border-bottom: 1px solid var(--line);
  margin: 10px -18px 12px;
}
.tabs button {
  width: 50%;
  padding: 12px 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--muted);
}
.tabs button:hover,
label:hover {
  background: var(--hover);
}
.tabs button[aria-pressed='true'] {
  font-weight: 720;
  color: var(--ink);
}
.tabs::after {
  content: '';
  position: absolute;
  bottom: -1px;
  width: 50%;
  clip-path: inset(0 22% round 4px);
  left: 0;
  height: 4px;
  border-radius: 4px;
  background: var(--blue);
  transition: transform 0.24s ease;
}
.tabs.batch::after {
  transform: translateX(100%);
}
.options {
  display: grid;
  gap: 4px;
}
label {
  height: 44px;
  border-radius: 12px;
  padding: 0 11px;
  font-size: 14px;
  font-weight: 650;
  gap: 9px;
  cursor: pointer;
}
label:has(:checked) {
  background: var(--tint);
}
label:focus-within {
  outline: 2px solid var(--blue);
}
input {
  width: 17px;
  height: 17px;
  accent-color: var(--blue);
  cursor: inherit;
}
em {
  font-size: 11px;
  font-weight: 650;
  font-style: normal;
  color: var(--accent);
}
small {
  margin-left: auto;
  font-size: 12px;
  color: var(--muted);
  font-weight: 450;
}
label img {
  height: 28px;
  border-radius: 5px;
  object-fit: cover;
}
.download {
  isolation: isolate;
  overflow: hidden;
  position: relative;
  justify-content: center;
  gap: 8px;
  height: 42px;
  margin-top: 14px;
  width: 100%;
  border-radius: 24px;
  font-size: 15px;
  background: #0575c2;
  color: white;
  font-weight: 700;
}
.download:hover {
  background: #076ab0;
}
.download:disabled:not(.pending) {
  opacity: 0.5;
}
.pending {
  background: #385b72;
}
.pending::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: #0575c2;
  transform-origin: left;
  animation: progress 1.5s ease-out both;
}
.complete {
  background: #008058;
}
@keyframes progress {
  from {
    transform: scaleX(0);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .panel-enter-active {
    transition:
      opacity 0.27s,
      transform 0.42s cubic-bezier(0.2, 0.9, 0.25, 1.16);
    transition-delay: 0.16s;
  }
  .panel-leave-active {
    transition:
      opacity 0.16s,
      transform 0.16s;
  }
  .panel-enter-from,
  .panel-leave-to {
    opacity: 0;
    transform: translate(-26px, 16px) scale(0.88);
  }
  .post {
    animation: enter 0.45s ease-out;
  }
  .toolbar button {
    animation: highlight 0.8s 0.3s ease-out;
  }
  .options {
    animation: enter 0.22s ease-out;
  }
  @keyframes enter {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
  }
  @keyframes highlight {
    50% {
      box-shadow: 0 0 0 8px #1d9bf029;
      transform: scale(1.08);
    }
  }
}
@media (max-width: 760px) {
  .demo {
    flex-direction: column;
    gap: 12px;
  }
  .post,
  .picker {
    width: min(100%, 450px);
    padding: 14px;
  }
  .post {
    padding-bottom: 7px;
  }
  .picker {
    transform-origin: top right;
  }
  .tabs {
    margin-inline: -14px;
  }
  .toolbar span {
    gap: 3px;
  }
  .toolbar {
    font-size: 12px;
  }
  .toolbar svg {
    width: 16px;
  }
}
@media (max-width: 460px) {
  .toolbar > svg {
    display: none;
  }
  .author {
    font-size: 13px;
  }
  .author img {
    height: 36px;
    width: 36px;
  }
  .post p {
    font-size: 15px;
  }
}
</style>
