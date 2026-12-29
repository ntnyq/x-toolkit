<script lang="ts" setup>
import { PackageOpen } from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { insertMeme } from '../utils/library'
import {
  fetchPackImage,
  getPackName,
  installPack,
  readCatalog,
  readManifest,
  readPack,
  writePack,
} from '../utils/pack'
import type { LibraryImage, Pack } from '../types'

/**
 * Refresh the personal grid only after copying an original.
 */
const emit = defineEmits<{
  saved: []
}>()

/**
 * Current offline installation, independent of the available revision.
 */
const pack = shallowRef<Pack>()
/**
 * Last checked catalog pointer.
 */
const latest = shallowRef<number>()
/**
 * Previews are revoked when the section closes or changes revision.
 */
const cards = shallowRef<{ name: string; url: string; image?: LibraryImage }[]>(
  [],
)
/**
 * Serialize catalog requests and installation.
 */
const isBusy = shallowRef(false)
/**
 * Report offline fallback and write results to assistive technology.
 */
const status = shallowRef('')

/**
 * Avoid creating object URLs after navigation.
 */
let isVisible = false
/**
 * Localized pack controls and picker group.
 */
const { t } = i18n

/**
 * Release all object URLs owned by the current view.
 */
function clearCards() {
  for (const card of cards.value) {
    URL.revokeObjectURL(card.url)
  }

  cards.value = []
}

/**
 * Show installed files even if the catalog cannot be reached.
 */
function showCache() {
  clearCards()

  if (isVisible) {
    cards.value =
      pack.value?.images.map(image => ({
        name: image.item.name,
        url: URL.createObjectURL(image.thumbnail),
        image,
      })) ?? []
  }
}

/**
 * Keep installed content available after a failed update.
 * @param action - Explicit user operation.
 */
async function run(action: () => Promise<void>) {
  if (isBusy.value) {
    return
  }

  isBusy.value = true
  status.value = ''

  try {
    await action()
  } catch {
    status.value = t('memes.packError')
  } finally {
    isBusy.value = false
  }
}

/**
 * Fetch previews only after expanding the pack.
 * @param event - Native details toggle.
 */
function toggle(event: Event) {
  isVisible = (event.target as HTMLDetailsElement).open

  if (!isVisible) {
    clearCards()

    return
  }

  return run(async () => {
    pack.value = await readPack()
    showCache()
    latest.value = undefined
    latest.value = await readCatalog()

    if (!pack.value) {
      const previews = await Promise.all(
        (await readManifest(latest.value)).map(async entry => ({
          name: getPackName(entry),
          blob: await fetchPackImage(entry.preview),
        })),
      )

      if (isVisible) {
        cards.value = previews.map(({ name, blob }) => ({
          name,
          url: URL.createObjectURL(blob),
        }))
      }
    }
  })
}

/**
 * Switch revisions or clear just the featured cache.
 * @param version - Omit to uninstall.
 */
function change(version?: number) {
  return run(async () => {
    if (version) {
      pack.value = await installPack(version, t('memes.packTitle'))
    } else {
      await writePack()
      pack.value = undefined
      status.value = t('memes.packRemoved')
    }

    showCache()
  })
}

/**
 * Copy an immutable original without adopting a reserved personal group.
 * @param image - Cached rendition and search metadata.
 */
function save(image: LibraryImage) {
  return run(async () => {
    const added = await insertMeme({
      ...image,
      item: { ...image.item, created: Date.now(), groups: [] },
    })

    status.value = t(added ? 'memes.added' : 'memes.duplicate')
    emit('saved')
  })
}

onUnmounted(() => {
  isVisible = false
  clearCards()
})
</script>

<template>
  <details
    @toggle="toggle"
    class="rounded-lg border px-3 py-2"
  >
    <summary class="cursor-pointer font-medium">
      <PackageOpen class="mx-1 inline size-4" />{{ t('memes.pack') }} ·
      {{ t('memes.packTitle') }}
    </summary>
    <p class="mt-3 text-sm text-muted-foreground">{{ t('memes.packHint') }}</p>
    <div class="my-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
      <div
        v-for="card in cards"
        :key="card.name"
        class="flex min-w-0 flex-col gap-2"
      >
        <img
          :src="card.url"
          :alt="card.name"
          class="aspect-square w-full rounded-lg object-contain"
        />
        <span class="text-sm">{{ card.name }}</span>
        <Button
          @click="save(card.image)"
          v-if="card.image"
          :disabled="isBusy"
          variant="outline"
          size="sm"
          >{{ t('memes.packSave') }}</Button
        >
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <span
        v-if="pack"
        class="text-sm"
        >{{ t('memes.packInstalled') }} · v{{ pack.version }}</span
      >
      <Button
        @click="change(latest)"
        v-if="latest && !pack"
        :disabled="isBusy"
        >{{ t('memes.packInstall') }} v{{ latest }}</Button
      >
      <Button
        @click="change(2)"
        v-if="pack?.version === 1 && latest === 2"
        :disabled="isBusy"
        >{{ t('memes.packUpdate') }} v2</Button
      >
      <Button
        @click="change(1)"
        v-if="pack?.version === 2"
        :disabled="isBusy"
        variant="outline"
        >{{ t('memes.packRollback') }} v1</Button
      >
      <Button
        @click="change()"
        v-if="pack"
        :disabled="isBusy"
        variant="outline"
        >{{ t('memes.packRemove') }}</Button
      >
    </div>
    <p
      role="status"
      class="mt-2 text-sm"
    >
      {{ isBusy ? t('memes.packBusy') : status }}
    </p>
    <small class="text-muted-foreground">X Toolkit · MIT</small>
  </details>
</template>
