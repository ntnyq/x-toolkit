<script lang="ts" setup>
import {
  Archive,
  ArrowUpRight,
  ChevronRight,
  History,
  Images,
  Languages,
  ListChecks,
  MonitorPlay,
  Moon,
  Plus,
  Radio,
  Sun,
} from '@lucide/vue'
import { useDark, useMounted } from '@vueuse/core'
import { computed } from 'vue'
import toolkitIcon from '../../../assets/images/toolkit.svg'
import { version } from '../../../package.json'
import type en from '../locales/en.json'

/**
 * Localized page content supplied by the English and Chinese routes.
 */
const props = defineProps<{
  /**
   * Both locales follow the English content structure.
   */
  copy: typeof en
}>()

/**
 * Project links for the source code and published release notes.
 */
const repository = 'https://github.com/ntnyq/x-toolkit'

/**
 * Follow the system theme until the visitor picks an appearance.
 */
const isDark = useDark({ storageKey: 'x-toolkit-theme' })
/**
 * Defer the browser preference in the toggle label until hydration.
 */
const isMounted = useMounted()

/**
 * Selects the language switch destination.
 */
const isChinese = computed(() => props.copy.lang === 'zh-CN')
/**
 * Localized product homepage.
 */
const home = computed(() => (isChinese.value ? '/zh/' : '/'))
/**
 * Keeps every guide link on the separate documentation domain.
 */
const docs = computed(() => `https://x-toolkit-docs.ntnyq.dev${home.value}`)

useHead(() => ({
  title: `${props.copy.pageTitle} | ${props.copy.name}`,
  htmlAttrs: { lang: props.copy.lang },
  meta: [{ name: 'description', content: props.copy.description }],
  link: [
    { rel: 'icon', href: toolkitIcon },
    { rel: 'canonical', href: `https://x-toolkit.ntnyq.dev${home.value}` },
    { rel: 'alternate', hreflang: 'en', href: 'https://x-toolkit.ntnyq.dev/' },
    {
      rel: 'alternate',
      hreflang: 'zh-CN',
      href: 'https://x-toolkit.ntnyq.dev/zh/',
    },
  ],
}))

/**
 * Feature icons follow the order of the localized tool list.
 */
const icons = [Images, MonitorPlay, Radio, ListChecks, Archive, History]
</script>

<template>
  <div class="landing">
    <header>
      <div class="bar wrap">
        <a
          :href="home"
          class="brand"
        >
          <img
            :src="toolkitIcon"
            width="36"
            height="36"
            alt=""
          />
          {{ copy.name }}
        </a>
        <nav>
          <a href="#features">{{ copy.features }}</a>
          <a href="#faq">{{ copy.faq }}</a>
          <a :href="docs">{{ copy.docs }} <ArrowUpRight :size="15" /></a>
        </nav>
        <div class="utilities">
          <a
            :href="isChinese ? '/' : '/zh/'"
            :title="isChinese ? 'English' : '简体中文'"
            ><Languages :size="20"
          /></a>
          <button
            @click="isDark = !isDark"
            :aria-label="copy.appearance"
            :aria-pressed="isMounted && isDark"
            type="button"
          >
            <Sun
              :size="20"
              class="sun"
            />
            <Moon
              :size="19"
              class="moon"
            />
          </button>
        </div>
      </div>
    </header>
    <main>
      <div class="hero">
        <a
          :href="`${repository}/releases`"
          class="release"
        >
          <span>v{{ version }}</span> {{ copy.release }}
          <ChevronRight :size="14" />
        </a>
        <h1>
          {{ copy.title }}
          <span
            role="img"
            aria-label="X"
          />
          {{ copy.suffix }}
        </h1>
        <p>{{ copy.tagline }}</p>
        <div class="actions">
          <a
            class="install"
            href="https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep"
          >
            <img
              src="/landing/chrome.svg"
              alt=""
              width="22"
              height="22"
            />
            {{ copy.install }}
          </a>
          <a :href="repository"><span aria-hidden="true" />{{ copy.source }}</a>
        </div>
        <DownloadDemo
          :copy="copy.demo"
          :product-name="copy.name"
        />
      </div>
      <section
        id="features"
        class="wrap"
      >
        <h2>{{ copy.heading }}</h2>
        <div class="features">
          <a
            v-for="(tool, index) in copy.tools"
            :key="tool.title"
            :href="docs + tool.link"
          >
            <component
              :is="icons[index]"
              :size="27"
            />
            <h3>{{ tool.title }} <ChevronRight :size="17" /></h3>
            <p>{{ tool.text }}</p>
          </a>
        </div>
      </section>
      <section
        id="faq"
        class="wrap"
      >
        <h2>{{ copy.faq }}</h2>
        <details
          v-for="item in copy.questions"
          :key="item.title"
        >
          <summary>{{ item.title }} <Plus :size="20" /></summary>
          <p>
            {{ item.text }} <a :href="docs + item.link">{{ item.label }}</a>
          </p>
        </details>
      </section>
    </main>
    <footer class="wrap">
      <a
        :href="home"
        class="brand"
        ><img
          :src="toolkitIcon"
          width="25"
          height="25"
          alt=""
        />{{ copy.name }}</a
      >
      <a :href="docs">{{ copy.docs }}</a>
      <a :href="`${docs}development/local`">{{ copy.development }}</a>
      <a :href="`${docs}privacy-policy`">{{ copy.privacy }}</a>
      <a :href="repository">GitHub</a>
    </footer>
  </div>
</template>

<style scoped>
.landing {
  --surface: #fff;
  --ink: #0f1419;
  --muted: #536471;
  --line: #e1e8ed;
  --hover: #eff3f4;
  --blue: #1d9bf0;
  --accent: #096caf;
  --tint: #eaf6ff;
  color: var(--ink);
  background: var(--surface);
}
.dark .landing {
  color-scheme: dark;
  --ink: #e7e9ea;
  --muted: #a4b1bb;
  --line: #30363d;
  --hover: #202932;
  --accent: #58baff;
  --tint: #0b2538;
  --surface: #080b0e;
}
.wrap {
  width: min(1080px, 92%);
  margin-inline: auto;
}
header {
  border-bottom: 1px solid var(--line);
}
.bar {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  height: 76px;
  align-items: center;
}
.brand,
nav,
nav a,
.utilities,
.actions,
.actions a,
.release,
h3,
summary,
footer {
  display: flex;
  align-items: center;
}
.brand {
  gap: 10px;
  font-size: 21px;
  font-weight: 760;
  letter-spacing: -0.034em;
  width: fit-content;
}
nav {
  gap: 34px;
  font-weight: 550;
  font-size: 15px;
}
nav a {
  gap: 3px;
}
.utilities {
  justify-self: end;
  gap: 6px;
}
.utilities a,
.utilities button {
  display: grid;
  place-items: center;
  padding: 0;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  color: inherit;
  background: transparent;
}
.sun,
.dark .moon {
  display: none;
}
.dark .sun {
  display: block;
}
.utilities a:hover,
.utilities button:hover {
  background: var(--hover);
}
nav a:hover,
footer a:hover,
.features a:hover h3 {
  color: var(--accent);
}
.hero {
  position: relative;
  isolation: isolate;
  text-align: center;
  padding: clamp(38px, 5.6vh, 76px) 16px 72px;
}
.hero::before {
  content: '';
  position: absolute;
  inset: 32% 0 0;
  z-index: -1;
  background:
    radial-gradient(circle, #77b8e480 1px, transparent 1.3px) center / 16px 16px,
    linear-gradient(transparent, var(--tint));
  mask-image: linear-gradient(transparent, black 45%, black 72%, transparent);
}
.release {
  gap: 8px;
  width: fit-content;
  margin: auto;
  padding: 4px 10px 4px 5px;
  border: 1px solid var(--line);
  border-radius: 24px;
  font-size: 13px;
  font-weight: 550;
}
.release span {
  padding: 2px 9px;
  border-radius: 18px;
  color: var(--accent);
  background: var(--tint);
  font-weight: 660;
}
.release:hover {
  background: var(--hover);
}
h1 {
  margin: 21px 0 15px;
  font-size: clamp(36px, 6.3vw, 88px);
  font-weight: 780;
  letter-spacing: -0.033em;
  word-spacing: 0.025em;
  line-height: 1.09;
}
h1:lang(zh) {
  letter-spacing: -0.025em;
  font-size: clamp(34px, 5.7vw, 80px);
}
h1 span,
.actions span {
  display: inline-block;
  width: 1em;
  height: 1em;
  background: currentColor;
}
h1 span {
  mask: url('simple-icons/icons/x.svg') center / contain no-repeat;
  vertical-align: -0.035em;
  font-size: 0.85em;
}
.hero p {
  margin: auto;
  max-width: 540px;
  font-size: 20px;
  line-height: 1.5;
  text-wrap: balance;
  letter-spacing: -0.017em;
}
p,
footer {
  color: var(--muted);
}
.actions {
  gap: 14px;
  justify-content: center;
  margin: 28px 0 48px;
}
.actions a {
  justify-content: center;
  gap: 10px;
  padding: 0 25px;
  height: 52px;
  border-radius: 28px;
  font-size: 16px;
  font-weight: 660;
  letter-spacing: -0.02em;
  border: 1px solid #aab8c2;
  background: var(--surface);
  transition:
    background 0.2s,
    transform 0.2s;
}
.actions a:hover {
  background: var(--hover);
  transform: translateY(-2px);
}
.actions .install {
  color: var(--surface);
  background: var(--ink);
  border-color: transparent;
}
.actions .install:hover {
  background: color-mix(in srgb, var(--ink) 85%, var(--surface));
}
.actions span {
  mask: url('simple-icons/icons/github.svg') center / contain no-repeat;
  font-size: 22px;
}
section.wrap {
  padding: 52px 0;
}
h2 {
  font-size: clamp(28px, 3.6vw, 44px);
  font-weight: 740;
  letter-spacing: -0.035em;
  text-align: center;
  margin-bottom: 46px;
  line-height: 1.2;
  text-wrap: balance;
}
.features {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 44px 52px;
}
.features a > svg {
  color: var(--blue);
}
h3 {
  margin: 14px 0 6px;
  gap: 5px;
  font-weight: 700;
  font-size: 19px;
  letter-spacing: -0.025em;
}
h3 svg {
  color: var(--muted);
}
section.wrap p {
  font-size: 16px;
  line-height: 1.65;
}
#faq {
  max-width: 736px;
}
details {
  border-top: 1px solid var(--line);
}
summary {
  justify-content: space-between;
  gap: 12px;
  font-size: 18px;
  font-weight: 600;
  cursor: pointer;
  padding: 22px 0;
}
summary::-webkit-details-marker {
  display: none;
}
summary svg {
  flex: none;
  transition: transform 0.2s;
}
details[open] svg {
  transform: rotate(45deg);
}
details p {
  padding: 0 26px 22px 0;
}
details a {
  color: var(--accent);
}
details a:hover {
  text-decoration: underline;
}
footer {
  border-top: 1px solid var(--line);
  gap: 24px;
  padding: 32px 0 42px;
  font-size: 14px;
  flex-wrap: wrap;
}
footer .brand {
  margin-right: auto;
  color: var(--ink);
  font-size: 16px;
}
@media (min-width: 761px) and (max-height: 880px) {
  .bar {
    height: 66px;
  }
  .hero {
    padding-top: 32px;
  }
  h1 {
    margin: 16px 0 12px;
    font-size: min(6.3vw, 72px);
  }
  .actions {
    margin: 24px 0 38px;
  }
}
@media (max-width: 760px) {
  .bar {
    height: auto;
    padding: 14px 0;
    grid-template-columns: 1fr auto;
    row-gap: 14px;
  }
  nav {
    grid-area: 2 / 1 / 3 / -1;
    justify-content: center;
    font-size: 14px;
  }
  .features {
    grid-template-columns: repeat(2, 1fr);
    gap: 32px;
  }
  .hero {
    padding-block: 38px 40px;
  }
  h1 {
    font-size: 9.7vw;
  }
  h1:lang(zh) {
    font-size: 10.5vw;
  }
  .hero p {
    font-size: 17px;
  }
  .actions {
    gap: 8px;
    margin: 24px 0 36px;
  }
  .actions a {
    font-size: 14px;
    height: 46px;
    padding: 0 15px;
    gap: 7px;
  }
  .actions img {
    width: 19px;
  }
  .actions span {
    font-size: 19px;
  }
  footer {
    justify-content: center;
    gap: 15px;
  }
  footer .brand {
    width: 100%;
    justify-content: center;
  }
}
@media (max-width: 540px) {
  .features {
    grid-template-columns: 1fr;
  }
  section.wrap {
    width: 86%;
    padding-block: 36px;
  }
  h2 {
    margin-bottom: 30px;
  }
  .brand {
    font-size: 19px;
    gap: 6px;
  }
  .utilities {
    gap: 0;
  }
}
@media (max-width: 380px) {
  .actions a {
    padding: 0 7px;
    gap: 5px;
    font-size: 13px;
  }
}
</style>
