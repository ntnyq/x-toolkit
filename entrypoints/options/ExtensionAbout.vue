<script lang="ts" setup>
import { BookOpen, Globe, History, House } from '@lucide/vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Card } from '~/components/ui/card'
import { Item } from '~/components/ui/item'
import { Separator } from '~/components/ui/separator'
import { getDocsUrl, getSiteUrl } from '~/constants/languages'
import { REPOSITORY_URL } from '~/constants/project'
import { activeLocale } from '~/utils/language'
import ProjectSupport from './ProjectSupport.vue'

/**
 * Project resources and author profiles localized with the interface.
 */
const groups = computed(() => [
  {
    title: '',
    links: [
      {
        icon: History,
        label: i18n.t('changelog.view'),
        href: '/changelog.html',
      },
      {
        logo: "mask-[url('../assets/images/github.svg')]",
        label: i18n.t('about.repository'),
        href: REPOSITORY_URL,
      },
      {
        icon: BookOpen,
        label: i18n.t('about.documentation'),
        href: getDocsUrl(activeLocale.value),
      },
      {
        icon: Globe,
        label: i18n.t('about.website'),
        href: getSiteUrl(activeLocale.value),
      },
    ],
  },
  {
    title: i18n.t('about.author'),
    links: [
      {
        logo: "mask-[url('../assets/images/x.svg')]",
        label: 'X',
        detail: '@ntnyq',
        href: 'https://x.com/ntnyq',
      },
      {
        icon: House,
        label: i18n.t('about.personalWebsite'),
        detail: 'ntnyq.com',
        href: 'https://ntnyq.com/',
      },
    ],
  },
])

/**
 * Installed extension version shown below the localized name.
 */
const version = browser.runtime.getManifest().version
</script>

<template>
  <section class="space-y-7 text-sm">
    <h2 class="text-xl font-semibold">{{ i18n.t('about.title') }}</h2>
    <div class="flex flex-col items-center py-2">
      <AppIcon class="size-16" />
      <strong class="mt-4 text-xl font-semibold">{{
        i18n.t('extension.name')
      }}</strong>
      <span class="mt-1 text-muted-foreground">v{{ version }}</span>
    </div>
    <ProjectSupport />
    <div
      v-for="group in groups"
      :key="group.title"
    >
      <h3
        v-if="group.title"
        class="mb-3 text-base font-semibold"
      >
        {{ group.title }}
      </h3>
      <Card class="gap-0 overflow-hidden py-0">
        <template
          v-for="(link, index) in group.links"
          :key="link.href"
        >
          <Separator v-if="index" />
          <Item
            class="flex-nowrap rounded-none border-0 gap-3 hover:bg-secondary focus-visible:bg-secondary"
            as-child
          >
            <a
              :href="link.href"
              target="_blank"
              rel="noreferrer"
              class="font-medium"
            >
              <!-- Simple Icons brand marks inherit the active theme's text color. -->
              <span
                v-if="'logo' in link"
                :class="link.logo"
                class="size-5 shrink-0 mask-contain mask-center mask-no-repeat bg-current"
                aria-hidden="true"
              />
              <component
                v-else
                :is="link.icon"
                class="size-5 shrink-0"
                aria-hidden="true"
              />
              <span class="mr-auto">{{ link.label }}</span>
              <span
                v-if="'detail' in link"
                class="font-normal text-muted-foreground"
                >{{ link.detail }}</span
              >
              <UiIcon
                name="external"
                class="size-4 text-muted-foreground"
              />
            </a>
          </Item>
        </template>
      </Card>
    </div>
  </section>
</template>
