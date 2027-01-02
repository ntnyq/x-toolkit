<script lang="ts" setup>
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { BOOKMARK_LIBRARY_PATH } from '../constants'
import {
  commit,
  onLibraryChange,
  openLibrary,
  withAccountLock,
} from '../utils/repository'
import type { Account } from '~/schemas/bookmarks/model'

/**
 * Settings can inspect local accounts without opening X.
 */
const accounts = shallowRef<Account[]>([])

/**
 * Account awaiting explicit deletion confirmation.
 */
const removal = shallowRef<Account>()

/**
 * Errors remain visible beside the account list.
 */
const requestError = shallowRef('')

/**
 * Never open the database from a private window.
 */
const isPrivate = browser.extension.inIncognitoContext

/**
 * Refresh counts and export times and dismiss an obsolete deletion prompt.
 */
async function refresh() {
  if (!isPrivate) {
    accounts.value = await (await openLibrary()).getAll('accounts')

    if (
      removal.value
      && !accounts.value.some(
        account => account.revision === removal.value?.revision,
      )
    ) {
      removal.value = undefined
    }
  }
}

/**
 * Clear only the confirmed account and refuse if a scan holds the lock.
 */
async function clear(account: Account) {
  try {
    requestError.value = ''
    await withAccountLock(account.viewerId, async () => {
      await commit(account, [], [], new Map(), true)
    })
  } catch {
    requestError.value = `${i18n.t('bookmarks.busy')} ${i18n.t('bookmarks.changed')}`
  }

  removal.value = undefined
  await refresh()
}

if (!isPrivate) {
  onScopeDispose(onLibraryChange(refresh))
}

onMounted(() => {
  refresh()
  window.addEventListener('focus', refresh)
})

onUnmounted(() => {
  return window.removeEventListener('focus', refresh)
})
</script>

<template>
  <section class="space-y-4 text-sm">
    <h2 class="text-xl font-semibold">{{ i18n.t('bookmarks.settings') }}</h2>
    <p
      v-if="!isPrivate"
      class="text-base"
    >
      {{ i18n.t('bookmarks.manageHint') }}
    </p>
    <p class="rounded-xl bg-secondary p-4 text-muted-foreground">
      {{ i18n.t(isPrivate ? 'bookmarks.private' : 'bookmarks.privacy') }}
    </p>
    <Button
      v-if="!isPrivate"
      :href="BOOKMARK_LIBRARY_PATH"
      as="a"
      target="_blank"
      rel="noreferrer"
      >{{ i18n.t('bookmarks.openLibrary') }} <UiIcon name="external"
    /></Button>
    <p
      v-if="requestError"
      role="alert"
    >
      {{ requestError }}
    </p>
    <div
      v-for="account in accounts"
      :key="account.viewerId"
      class="flex flex-wrap items-center justify-between gap-3 border-t py-3"
    >
      <div>
        <strong>@{{ account.handle }} · {{ account.count }}</strong>
        <p>
          {{ i18n.t('bookmarks.lastBackup') }} ·
          {{ account.backup ? new Date(account.backup).toLocaleString() : '—' }}
        </p>
        <p v-if="account.exported">
          {{
            account.exported.scope === BOOKMARK_SCOPES.selected
              ? i18n.t('bookmarks.save')
              : i18n.t(`bookmarks.${account.exported.scope}`)
          }}
          · {{ new Date(account.exported.at).toLocaleString() }}
        </p>
      </div>
      <Button
        @click="removal = account"
        variant="outline"
        >{{ i18n.t('relationships.clear') }}</Button
      >
    </div>
    <Dialog
      @update:open="removal = undefined"
      :open="!!removal"
      ><DialogContent v-if="removal"
        ><DialogTitle>{{ i18n.t('relationships.clear') }}</DialogTitle
        ><DialogDescription
          >{{ i18n.t('bookmarks.removeHint', [removal.handle, removal.count]) }}
          · {{ i18n.t('notes.groups') }}
          {{ removal.groups.length }}</DialogDescription
        ><Button
          @click="clear(removal)"
          variant="destructive"
          >{{ i18n.t('notes.delete') }}</Button
        ></DialogContent
      ></Dialog
    >
  </section>
</template>
