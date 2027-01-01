<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import JsonFilePicker from '~/components/shared/JsonFilePicker.vue'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import { Input } from '~/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { saveExport } from '~/utils/download/saveBlob'
import { SYNC_PROVIDERS } from '../constants'
import {
  AUTOMATION_RESULTS,
  DEFAULT_TRIGGERS,
  notifyListChanges,
  readPlan,
  savePlan,
  STATUS_KEY,
} from '../utils/automation'
import {
  createConfig,
  MAX_BACKUP_BYTES,
  mergeConfig,
  parseConfig,
  PREFERENCE_KEYS,
  selectConfig,
} from '../utils/config'
import {
  ConnectionSchema,
  connectProvider,
  getBinding,
  syncPermissions,
} from '../utils/connection'
import { createRecoveryKey } from '../utils/encryption'
import { commitReview, inspectRemote, readLocal } from '../utils/sync'
import type { AutomationPlan } from '../utils/automation'
import type { Connection } from '../utils/connection'
import type { Review } from '../utils/sync'

/**
 * Most recent local snapshot, independent of the selected categories.
 */
const local = shallowRef(createConfig())
/**
 * Immutable inputs retained until cancellation or confirmation.
 */
const review = shallowRef<Review & { connection?: Connection }>()
/**
 * Opt-in preference keys and numeric viewer IDs.
 */
const selection = ref<string[]>([])
/**
 * Explicit per-field resolutions for this preview.
 */
const choices = ref<Record<string, 'local' | 'remote'>>({})
/**
 * Destination entered on this device.
 */
const repository = ref('')
/**
 * GitHub remains selected until the user chooses WebDAV or loads an approved plan.
 */
const destination = ref<Connection['kind']>(SYNC_PROVIDERS.github)
/**
 * Existing HTTPS collection entered by the user.
 */
const address = ref('')
/**
 * WebDAV identity, isolated from GitHub credentials.
 */
const username = ref('')
/**
 * Local credential sent exclusively to the reviewed collection.
 */
const password = ref('')
/**
 * Credential draft, persisted only after explicit automation consent.
 */
const token = ref('')
/**
 * Independent recovery key excluded from both file formats.
 */
const secret = ref('')
/**
 * Reveal newly generated keys for copying.
 */
const isGenerated = ref(false)
/**
 * Confirmation that the key is stored outside the sync destination.
 */
const isSaved = ref(false)
/**
 * Disable conflicting actions during reads and writes.
 */
const isBusy = ref(false)
/**
 * Localized feedback without raw provider errors.
 */
const message = ref('')
/**
 * Last confirmed automation generation on this device.
 */
const activePlan = shallowRef<AutomationPlan>()
/**
 * Changes take effect only after a successful manual review.
 */
const triggers = ref({ ...DEFAULT_TRIGGERS })
/**
 * Latest background result, updated while the view remains open.
 */
const status = ref<(typeof AUTOMATION_RESULTS)[number]>()
/**
 * Consent to storing both credentials on this device.
 */
const isApproved = ref(false)

/**
 * Require explicit approval when any unattended trigger is selected.
 */
const isAutomatic = computed(() => Object.values(triggers.value).some(Boolean))

/**
 * Changing the form alone never changes the approved background destination.
 */
const isWebdav = computed(() => destination.value === SYNC_PROVIDERS.webdav)
/**
 * Manual sync to a different account or directory preserves the approved plan.
 */
const isSwitching = computed(() => {
  const saved = activePlan.value?.connection

  if (!saved || saved.kind !== destination.value) {
    return !!saved
  }

  if (saved.kind === SYNC_PROVIDERS.github) {
    return saved.repository !== repository.value.trim().toLowerCase()
  }

  // Compare the normalized URL after preview, including its trailing slash.
  const reviewed = review.value?.connection
  const directory =
    reviewed?.kind === SYNC_PROVIDERS.webdav
      ? reviewed.address
      : address.value.trim()

  return saved.address !== directory || saved.username !== username.value
})
/**
 * Provider-specific field completeness before requesting host access.
 */
const hasCredentials = computed(() =>
  isWebdav.value
    ? !!address.value.trim() && !!username.value && !!password.value
    : !!repository.value.trim() && !!token.value.trim(),
)
/**
 * Prevent accidental initialization before the recovery key is saved.
 */
const canConnect = computed(
  () =>
    !isBusy.value
    && (!isAutomatic.value || isApproved.value)
    && hasCredentials.value
    && !!secret.value
    && isSaved.value,
)
/**
 * Show the actual reviewed destination independently of editable drafts.
 */
const reviewedDestination = computed(() => {
  const connection = review.value?.connection

  if (!connection) {
    return 'JSON'
  }

  return connection.kind === SYNC_PROVIDERS.github
    ? connection.repository
    : connection.address
})
/**
 * Distinguish first creation from updating an existing file.
 */
const action = computed(() =>
  review.value?.remote
    ? review.value.remote.file
      ? 'backup.sync'
      : 'backup.create'
    : 'backup.apply',
)
/**
 * Include remote-only accounts so a new device can restore before scanning X.
 */
const viewers = computed(() =>
  Object.keys({ ...local.value.accounts, ...review.value?.incoming.accounts }),
)
/**
 * Selected local values at preview time.
 */
const before = computed(() => selectConfig(local.value, selection.value))
/**
 * Selected local or remote partitions.
 */
const source = computed(() =>
  selectConfig(review.value?.incoming ?? createConfig(), selection.value),
)
/**
 * Live merge result for the checked scope.
 */
const proposal = computed(() =>
  mergeConfig(
    before.value,
    source.value,
    review.value?.remote?.base,
    choices.value,
  ),
)
/**
 * Display only explicitly populated settings.
 */
const fields = computed(() =>
  PREFERENCE_KEYS.filter(key =>
    Object.hasOwn(proposal.value.next.preferences, key),
  ),
)
/**
 * Prevent publishing an empty document.
 */
const hasData = computed(() => {
  const data =
    review.value && !review.value.remote ? source.value : proposal.value.next

  return (
    Object.keys(data.preferences).length > 0
    || Object.keys(data.accounts).length > 0
  )
})
/**
 * Require a decision for each divergent setting.
 */
const hasConflicts = computed(() =>
  proposal.value.conflicts.some(key => !choices.value[key]),
)
/**
 * Show every change to protection, including removals on the remote device.
 */
const lists = computed(() =>
  Object.entries(proposal.value.next.accounts).map(([id, ids]) => {
    const current = new Set(before.value.accounts[id])
    const incoming = new Set(source.value.accounts[id])
    const result = new Set(ids)
    const changes = (previous: Set<string>) => [
      ...ids.filter(item => !previous.has(item)).map(item => `+${item}`),
      ...[...previous]
        .filter(item => !result.has(item))
        .map(item => `−${item}`),
    ]

    return {
      id,
      count: ids.length,
      local: changes(current),
      remote: changes(incoming),
    }
  }),
)

/**
 * Group portable keys by their existing settings sections.
 */
const GROUPS = [
  {
    label: 'settings.downloads',
    keys: PREFERENCE_KEYS.filter(
      key =>
        !key.startsWith('player.') && key !== 'theme' && key !== 'language',
    ),
  },
  {
    label: 'player.title',
    keys: PREFERENCE_KEYS.filter(key => key.startsWith('player.')),
  },
  { label: 'theme.title', keys: ['theme'] },
  { label: 'settings.language', keys: ['language'] },
] as const
/**
 * Each trigger may be enabled independently.
 */
const TRIGGERS = ['startup', 'changes', 'periodic'] as const
/**
 * Available choices for a divergent preference.
 */
const SIDES = ['local', 'remote'] as const
/**
 * Localized labels for the active interface language.
 */
const { t } = i18n

/**
 * Accept only localized status identifiers written by the worker.
 * @param value - Current storage value.
 */
function updateStatus(value: unknown) {
  status.value = AUTOMATION_RESULTS.find(item => item === value)
}

/**
 * Keep the result current without reloading credentials over a draft.
 * @param changes - Storage changes in this extension.
 * @param area - Storage area name.
 */
const onStatus: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
  changes,
  area,
) => {
  if (area === 'local' && STATUS_KEY in changes) {
    updateStatus(changes[STATUS_KEY]?.newValue)
  }
}

/**
 * Revoke all triggers and remove the saved credentials immediately.
 */
function disableAutomation() {
  return run(async () => {
    await savePlan(activePlan.value?.id)
    activePlan.value = undefined
    password.value = ''
    triggers.value = { ...DEFAULT_TRIGGERS }
    isApproved.value = false
    token.value = ''
    secret.value = ''
    isGenerated.value = false
    isSaved.value = false
    message.value = t('backup.disabled')
  })
}

/**
 * Reset secrets on provider switches and only restore matching credentials.
 * @param value - Tab requested by the user or the saved plan.
 */
function changeDestination(value: unknown) {
  if (value !== SYNC_PROVIDERS.github && value !== SYNC_PROVIDERS.webdav) {
    return
  }

  destination.value = value
  const plan =
    activePlan.value?.connection.kind === value ? activePlan.value : undefined
  const saved = plan?.connection

  repository.value =
    saved?.kind === SYNC_PROVIDERS.github ? saved.repository : ''
  token.value = saved?.kind === SYNC_PROVIDERS.github ? saved.token : ''
  address.value = saved?.kind === SYNC_PROVIDERS.webdav ? saved.address : ''
  username.value = saved?.kind === SYNC_PROVIDERS.webdav ? saved.username : ''
  password.value = saved?.kind === SYNC_PROVIDERS.webdav ? saved.password : ''
  secret.value = plan?.secret ?? ''
  isGenerated.value = false
  isSaved.value = !!plan
  isApproved.value = !!plan
  triggers.value = { ...(plan?.triggers ?? DEFAULT_TRIGGERS) }

  if (activePlan.value) {
    selection.value = [...(plan?.selection ?? [])]
  }

  message.value = ''
}

/**
 * A different address or account must never receive a previously saved password.
 */
function resetPassword() {
  password.value = ''
  isApproved.value = false
}

/**
 * Release the remote adapter and outstanding decisions.
 */
function cancelReview() {
  review.value = undefined
  choices.value = {}
}

/**
 * Display a newly generated secret for offline storage.
 */
function generateKey() {
  secret.value = createRecoveryKey()
  isGenerated.value = true
  isSaved.value = false
}

/**
 * Toggle a whole category or one numeric viewer partition.
 * @param keys - Keys represented by the checkbox.
 */
function toggle(keys: readonly string[]) {
  selection.value = selection.value.includes(keys[0]!)
    ? selection.value.filter(key => !keys.includes(key))
    : [...selection.value, ...keys]
  choices.value = {}
}

/**
 * Drop the previous preview and report only localized, non-sensitive errors.
 * @param task - One user operation.
 * @param errorKey - Fallback message.
 */
async function run(
  task: () => Promise<void>,
  errorKey:
    | 'backup.invalid'
    | 'backup.failed'
    | 'errors.actionFailed' = 'errors.actionFailed',
) {
  if (isBusy.value) {
    return
  }

  isBusy.value = true
  message.value = ''

  try {
    await task()
  } catch (error) {
    review.value = undefined
    message.value = t(
      error instanceof Error && error.message === 'stale'
        ? 'backup.stale'
        : errorKey,
    )
  } finally {
    isBusy.value = false
  }
}

/**
 * Start each review with fresh local data.
 */
async function refresh() {
  local.value = await readLocal()
  choices.value = {}
}

/**
 * Save plaintext only for the explicitly checked categories.
 */
function exportFile() {
  return run(async () => {
    await refresh()

    if (!hasData.value) {
      message.value = t('backup.empty')

      return
    }

    const portable = { ...before.value }

    delete portable.edits
    await saveExport(
      new Blob([JSON.stringify(parseConfig(portable))], {
        type: 'application/json',
      }),
      'x-toolkit.config.json',
    )
  })
}

/**
 * Validate before exposing the incoming partitions for selection.
 * @param files - Files copied by the shared JSON picker.
 */
function inspectFile(files: File[]) {
  const [file] = files

  return run(async () => {
    if (!file || file.size > MAX_BACKUP_BYTES) {
      throw new Error('size')
    }

    const incoming = parseConfig(JSON.parse(await file.text()))

    if (incoming.edits) {
      throw new Error('metadata')
    }

    await refresh()
    review.value = { local: local.value, incoming }
  }, 'backup.invalid')
}

/**
 * Validate the destination synchronously to request permission in the user gesture.
 */
function previewRemote() {
  return run(async () => {
    const connection = v.parse(
      ConnectionSchema,
      isWebdav.value
        ? {
            kind: SYNC_PROVIDERS.webdav,
            address: address.value,
            username: username.value,
            password: password.value,
          }
        : {
            kind: SYNC_PROVIDERS.github,
            repository: repository.value,
            token: token.value,
          },
    )

    if (!(await browser.permissions.request(syncPermissions(connection)))) {
      throw new Error('permission')
    }

    const provider = await connectProvider(connection)
    const remote = await inspectRemote(
      provider,
      await getBinding(connection),
      secret.value.trim(),
    )

    await refresh()
    review.value = {
      local: local.value,
      incoming: remote.config,
      remote,
      connection,
    }
  }, 'backup.failed')
}

/**
 * Commit the reviewed selection only; changes after preview require a fresh read.
 */
function confirm() {
  const current = review.value

  if (!current || hasConflicts.value || !hasData.value) {
    return
  }

  return run(
    async () => {
      await commitReview(
        current,
        [...selection.value],
        proposal.value.next,
        current.remote ? activePlan.value?.id : undefined,
      )

      if (
        current.remote
        && current.connection
        && (isAutomatic.value || (activePlan.value && !isSwitching.value))
      ) {
        const plan = await savePlan(
          activePlan.value?.id,
          isAutomatic.value
            ? {
                connection: current.connection,
                secret: current.remote.secret,
                triggers: { ...triggers.value },
                selection: [...selection.value],
              }
            : undefined,
        )

        activePlan.value = plan
      } else if (!current.remote) {
        await notifyListChanges(Object.keys(proposal.value.next.accounts))
      }

      review.value = undefined
      isGenerated.value = false
      await refresh()
      message.value = t('backup.done')
    },
    current.remote ? 'backup.failed' : 'errors.actionFailed',
  )
}

onMounted(() => {
  browser.storage.onChanged.addListener(onStatus)

  return run(async () => {
    const plan = await readPlan()

    if (plan) {
      activePlan.value = plan
      changeDestination(plan.connection.kind)
      updateStatus((await browser.storage.local.get(STATUS_KEY))[STATUS_KEY])
    }

    await refresh()
  })
})
onUnmounted(() => {
  return browser.storage.onChanged.removeListener(onStatus)
})
</script>

<template>
  <section class="grid min-w-0 gap-4 text-sm">
    <h2 class="text-xl font-semibold sm:text-2xl">{{ t('backup.title') }}</h2>
    <p class="text-muted-foreground">{{ t('backup.scope') }}</p>
    <Card
      v-if="activePlan"
      class="gap-2 p-4 shadow-none"
    >
      <strong
        >{{
          activePlan.connection.kind === SYNC_PROVIDERS.webdav
            ? 'WebDAV'
            : 'GitHub'
        }}
        · {{ t('backup.active') }}</strong
      >
      <p
        v-if="status"
        role="status"
      >
        {{ t(status) }}
      </p>
      <Button
        @click="disableAutomation"
        v-if="!review"
        :disabled="isBusy"
        variant="outline"
        class="h-auto w-fit max-w-full whitespace-normal"
        >{{ t('backup.disable') }}</Button
      >
    </Card>
    <Card class="gap-4 p-4 shadow-none">
      <div class="grid gap-3 sm:grid-cols-2">
        <label
          v-for="group in GROUPS"
          :key="group.label"
          class="flex items-center gap-2"
          ><Checkbox
            @update:model-value="toggle(group.keys)"
            :disabled="isBusy"
            :model-value="selection.includes(group.keys[0]!)"
          />{{ t(group.label) }}</label
        >
      </div>
      <div
        v-if="viewers.length"
        class="grid gap-3 border-t pt-3"
      >
        <h3 class="font-medium">{{ t('relationships.allowed') }} · X ID</h3>
        <label
          v-for="id in viewers"
          :key="id"
          class="flex flex-wrap items-center gap-2"
          ><Checkbox
            @update:model-value="toggle([id])"
            :disabled="isBusy"
            :model-value="selection.includes(id)"
          />{{ id }}
          <span class="text-muted-foreground"
            >{{ t('backup.local') }} {{ local.accounts[id]?.length ?? '—' }}
            <template v-if="review">
              · {{ t('backup.incoming') }}
              {{ review.incoming.accounts[id]?.length ?? '—' }}</template
            ></span
          ></label
        >
      </div>
      <div
        v-if="!review"
        class="flex flex-wrap gap-2"
      >
        <Button
          @click="exportFile"
          :disabled="isBusy || !selection.length"
          >{{ t('backup.export') }}</Button
        >
        <JsonFilePicker
          @select="inspectFile"
          :disabled="isBusy"
          :label="t('backup.import')"
        />
      </div>
    </Card>
    <Card
      v-if="review"
      class="gap-3 p-4 shadow-none"
    >
      <h3 class="font-semibold wrap-anywhere">
        {{ t('backup.diff') }} · {{ reviewedDestination }}
      </h3>
      <p v-if="review.remote && isSwitching && isAutomatic">
        {{ t('backup.replace') }}
      </p>
      <p v-if="review.remote && isAutomatic">{{ t('backup.autoScope') }}</p>
      <p v-if="!hasData">{{ t('backup.empty') }}</p>
      <p
        v-if="fields.length"
        class="text-muted-foreground"
      >
        {{ t('backup.local') }} / {{ t('backup.incoming') }} →
        {{ t('backup.result') }}
      </p>
      <p
        v-if="hasConflicts"
        role="alert"
      >
        {{ t('backup.choose') }}
      </p>
      <div
        v-for="key in fields"
        :key
        class="flex flex-wrap items-center justify-between gap-2 border-t pt-2"
      >
        <code class="text-xs wrap-anywhere">{{ key }}</code>
        <div
          v-if="proposal.conflicts.includes(key)"
          class="flex flex-wrap gap-2"
        >
          <Button
            @click="choices[key] = side"
            v-for="side in SIDES"
            :key="side"
            :disabled="isBusy"
            :variant="choices[key] === side ? 'default' : 'outline'"
            >{{ t(side === 'local' ? 'backup.local' : 'backup.incoming') }} ·
            {{ (side === 'local' ? before : source).preferences[key] }}</Button
          >
        </div>
        <span v-else
          >{{ before.preferences[key] ?? '—' }} /
          {{ source.preferences[key] ?? '—' }} →
          {{ proposal.next.preferences[key] }}</span
        >
      </div>
      <div
        v-for="item in proposal.membershipConflicts"
        :key="item.key"
        class="grid gap-2 border-t pt-2"
      >
        <p class="wrap-anywhere">{{ item.viewer }} → {{ item.id }}</p>
        <div class="flex flex-wrap gap-2">
          <Button
            @click="choices[item.key] = side"
            v-for="side in SIDES"
            :key="side"
            :disabled="isBusy"
            :variant="choices[item.key] === side ? 'default' : 'outline'"
          >
            {{
              t(
                (side === 'local') === item.local
                  ? 'backup.protect'
                  : 'backup.remove',
              )
            }}
          </Button>
        </div>
      </div>
      <p v-if="lists.length">{{ t('backup.merge') }}</p>
      <div
        v-for="list in lists"
        :key="list.id"
        class="grid gap-1 border-t pt-2"
      >
        <strong
          >{{ list.id }} · {{ t('backup.result') }} {{ list.count }}</strong
        >
        <p class="max-h-32 overflow-auto wrap-anywhere">
          {{ t('backup.local') }} {{ list.local.join(' ') || '—' }}
        </p>
        <p
          v-if="review.remote"
          class="max-h-32 overflow-auto wrap-anywhere"
        >
          {{ isWebdav ? 'WebDAV' : 'GitHub' }}
          {{ list.remote.join(' ') || '—' }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button
          @click="confirm"
          :disabled="isBusy || !hasData || hasConflicts"
          class="h-auto whitespace-normal"
          >{{ t(action) }}</Button
        >
        <Button
          @click="cancelReview"
          :disabled="isBusy"
          variant="outline"
          >{{ t('common.cancel') }}</Button
        >
      </div>
    </Card>
    <Card
      v-else
      class="gap-3 p-4 shadow-none"
    >
      <Tabs
        @update:model-value="changeDestination"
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
              @input="isApproved = false"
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
              @input="resetPassword"
              v-model="address"
              :disabled="isBusy"
              type="url"
              placeholder="https://dav.example.com/x-toolkit/"
              autocomplete="off"
          /></label>
          <label class="grid gap-1"
            >{{ t('backup.username')
            }}<Input
              @input="resetPassword"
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
      <div class="flex flex-wrap items-end gap-2">
        <label class="grid min-w-0 flex-auto gap-1"
          >{{ t('backup.key')
          }}<Input
            @update:model-value="isSaved = false"
            v-model="secret"
            :disabled="isBusy"
            :type="isGenerated ? 'text' : 'password'"
            autocomplete="off"
        /></label>
        <Button
          @click="generateKey"
          :disabled="isBusy || !!secret"
          variant="outline"
          >{{ t('backup.generate') }}</Button
        >
      </div>
      <label class="flex items-center gap-2"
        ><Checkbox
          v-model="isSaved"
          :disabled="isBusy"
        />{{ t('backup.saved') }}</label
      >
      <fieldset class="grid gap-3 border-t pt-3">
        <legend class="font-medium">{{ t('backup.automatic') }}</legend>
        <label
          v-for="trigger in TRIGGERS"
          :key="trigger"
          class="flex items-center gap-2"
        >
          <Checkbox
            v-model="triggers[trigger]"
            :disabled="isBusy"
          />{{ t(`backup.${trigger}`) }}
        </label>
        <p class="text-muted-foreground">{{ t('backup.autoHelp') }}</p>
        <label
          v-if="isAutomatic"
          class="flex items-center gap-2"
        >
          <Checkbox
            v-model="isApproved"
            :disabled="isBusy"
          />{{ t('backup.approve') }}
        </label>
      </fieldset>
      <p v-if="isSwitching">{{ t('backup.replace') }}</p>
      <Button
        @click="previewRemote"
        :disabled="!canConnect"
        class="w-fit max-w-full"
        >{{ t('backup.preview') }}</Button
      >
    </Card>
    <p role="status">{{ isBusy ? '…' : message }}</p>
  </section>
</template>
