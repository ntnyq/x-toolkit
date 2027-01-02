<script lang="ts" setup>
import { i18n } from '#i18n'
import { Input } from '~/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { SYNC_PROVIDERS } from '../constants'
import type { Connection } from '../utils/connection'

defineProps<{
  /**
   * Selected backend, validated by the parent before changing drafts.
   */
  destination: Connection['kind']
  /**
   * Lock connection fields while synchronizing.
   */
  isBusy: boolean
}>()

/**
 * Keep credential invalidation and approval checks in the settings controller.
 */
const emit = defineEmits<{
  changeDestination: [value: unknown]
  resetPassword: []
  revokeApproval: []
}>()

/**
 * GitHub repository in owner/name form.
 */
const repository = defineModel<string>('repository', { required: true })
/**
 * GitHub token for the current connection.
 */
const token = defineModel<string>('token', { required: true })
/**
 * WebDAV endpoint used for this draft.
 */
const address = defineModel<string>('address', { required: true })
/**
 * Username paired with the current endpoint.
 */
const username = defineModel<string>('username', { required: true })
/**
 * Password cleared when the endpoint or user changes.
 */
const password = defineModel<string>('password', { required: true })

/**
 * Localized destination labels and instructions.
 */
const { t } = i18n
</script>

<template>
  <h3 class="text-base font-semibold">{{ t('backup.remoteSync') }}</h3>
  <Tabs
    @update:model-value="emit('changeDestination', $event)"
    :model-value="destination"
    activation-mode="manual"
  >
    <TabsList class="w-full">
      <TabsTrigger
        :value="SYNC_PROVIDERS.github"
        :disabled="isBusy"
        >GitHub</TabsTrigger
      >
      <TabsTrigger
        :value="SYNC_PROVIDERS.webdav"
        :disabled="isBusy"
        >WebDAV</TabsTrigger
      >
    </TabsList>
    <TabsContent
      :value="SYNC_PROVIDERS.github"
      class="grid gap-3"
    >
      <h3 class="font-semibold">{{ t('backup.github') }}</h3>
      <p class="text-muted-foreground">{{ t('backup.help') }}</p>
      <label class="grid gap-1"
        >{{ t('backup.repo')
        }}<Input
          @input="emit('revokeApproval')"
          v-model="repository"
          :disabled="isBusy"
          placeholder="owner/x-toolkit-sync"
          autocomplete="off"
      /></label>
      <label class="grid gap-1"
        >{{ t('backup.token')
        }}<Input
          v-model="token"
          :disabled="isBusy"
          type="password"
          autocomplete="off"
      /></label>
    </TabsContent>
    <TabsContent
      :value="SYNC_PROVIDERS.webdav"
      class="grid gap-3"
    >
      <p class="text-muted-foreground">{{ t('backup.webdavHelp') }}</p>
      <label class="grid gap-1"
        >{{ t('backup.address')
        }}<Input
          @input="emit('resetPassword')"
          v-model="address"
          :disabled="isBusy"
          type="url"
          placeholder="https://dav.example.com/x-toolkit/"
          autocomplete="off"
      /></label>
      <label class="grid gap-1"
        >{{ t('backup.username')
        }}<Input
          @input="emit('resetPassword')"
          v-model="username"
          :disabled="isBusy"
          autocomplete="off"
      /></label>
      <label class="grid gap-1"
        >{{ t('backup.password')
        }}<Input
          v-model="password"
          :disabled="isBusy"
          type="password"
          autocomplete="off"
      /></label>
    </TabsContent>
  </Tabs>
</template>
