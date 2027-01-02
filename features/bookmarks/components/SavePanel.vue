<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Label } from '~/components/ui/label'
import { POST_MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_STATE_LABELS,
  MAX_DOWNLOAD_BATCH_SIZE,
} from '~/features/downloads'
import {
  DOWNLOAD_STATES,
  RETRYABLE_DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import {
  QUALITY_OPTIONS,
  readDownloadPreferences,
} from '~/features/preferences'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { exportBackup } from '../utils/export'
import { planMedia, readSources, submitBatch } from '../utils/media'
import { countMediaKinds, summarizeSelection } from '../utils/selectionStats'
import Choice from './Choice.vue'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'
import type { BookmarkScope } from '~/schemas/bookmarks/scopes'
import type { MediaLink } from '../types'

/**
 * Frozen selection and scope displayed for this confirmation.
 */
const props = defineProps<{
  /**
   * Local revision at preview time.
   */
  account: Account
  /**
   * Full snapshots in the selected sort order.
   */
  rows: StoredBookmark[]
  /**
   * Live receipts shared with the detail drawer and status filters.
   */
  links: MediaLink[]
  /**
   * Group inclusion and backup timestamp policy.
   */
  scope: BookmarkScope
}>()

/**
 * Tell the library to reload its account and download receipts.
 */
const emit = defineEmits<{
  changed: []
}>()

/**
 * Revision after a successful full or partial export.
 */
const owner = shallowRef(props.account)

/**
 * Independent switches prevent media from starting during a plain backup.
 */
const options = reactive({
  json: true,
  media: false,
  again: false,
  busy: false,
  submitted: false,
})

/**
 * Initially include all supported media types.
 */
const kinds = ref<string[]>([...POST_MEDIA_KINDS])

/**
 * Defaults apply only to this dialog and never mutate global preferences.
 */
const preferences = ref<Awaited<ReturnType<typeof readDownloadPreferences>>>()

/**
 * Verified candidates for this selection only.
 */
const sources = shallowRef<Awaited<ReturnType<typeof readSources>>>(new Map())

/**
 * Outputs awaiting an additional confirmation.
 */
const remaining = shallowRef<string[]>([])

/**
 * Failed admissions can be retried after the last batch.
 */
const failed = shallowRef<string[]>([])

/**
 * Display export and queue outcomes independently.
 */
const feedback = reactive({ json: '', media: '' })

/**
 * Resolve duplicate media identities after the requested format changes.
 */
const plan = computed(() =>
  preferences.value
    ? planMedia(props.rows, sources.value, props.links, preferences.value)
    : { items: [], outputs: [] },
)

/**
 * Count summary-only posts independently of media selection.
 */
const summaryCount = computed(() =>
  props.rows.reduce(
    (count, row) => count + Number(row.completeness === 'summary'),
    0,
  ),
)
/**
 * Total attachments per kind before applying user filters.
 */
const countsByKind = computed(() => countMediaKinds(plan.value.items))
/**
 * Attachments included by the current type filters.
 */
const selected = computed(() =>
  plan.value.items.filter(item => kinds.value.includes(item.kind)),
)

/**
 * Compute selection counts and permission warnings in one pass.
 */
const selectionStats = computed(() => summarizeSelection(selected.value))
/**
 * Restrict submission to inactive items eligible for download.
 */
const available = computed(() =>
  selected.value.filter(
    item =>
      item.request
      && (!item.link
        || RETRYABLE_DOWNLOAD_STATES.has(item.link.state)
        || (item.link.state === DOWNLOAD_STATES.complete && options.again)),
  ),
)

/**
 * Never expand a selection between confirmations.
 */
const pending = computed(() => {
  const keys = available.value.map(item => item.key)

  if (!options.submitted) {
    return keys
  }

  const eligible = new Set(keys)

  return remaining.value.filter(key => eligible.has(key))
})

/**
 * Retry only failed outputs in this selection, preserving successful downloads.
 */
const retries = computed(() => {
  const rejected = new Set(failed.value)

  return available.value
    .filter(
      item =>
        rejected.has(item.key)
        || (item.link && RETRYABLE_DOWNLOAD_STATES.has(item.link.state)),
    )
    .map(item => item.key)
})

/**
 * Require one available output and a loaded settings snapshot.
 */
const canSave = computed(
  () =>
    preferences.value
    && !options.busy
    && (options.json || (options.media && pending.value.length > 0)),
)

/**
 * Indicate the exact number of submissions confirmed by this click.
 */
const saveLabel = computed(() =>
  options.busy
    ? i18n.t('common.saving')
    : options.media && pending.value.length
      ? i18n.t('bookmarks.batch', [
          Math.min(pending.value.length, MAX_DOWNLOAD_BATCH_SIZE),
          pending.value.length,
        ])
      : i18n.t('notes.save'),
)

/**
 * Planned filenames are portable; local paths and live requests stay in memory.
 */
function getExportRows() {
  const names = new Map(
    plan.value.outputs.map(item => [
      `${item.postId}/${item.index}`,
      item.filename,
    ]),
  )

  return props.rows.map(row => ({
    ...row,
    media: row.media.map((item, i) => ({
      ...item,
      filename: names.get(`${row.id}/${i + 1}`) ?? item.filename,
    })),
  }))
}

/**
 * JSON always covers the entire frozen selection, even for multiple media batches.
 */
async function save() {
  if (options.busy || !preferences.value) {
    return
  }

  options.busy = true

  try {
    if (options.json) {
      try {
        owner.value = await exportBackup(
          owner.value,
          getExportRows(),
          props.scope,
        )
        feedback.json = i18n.t('bookmarks.exported', [props.rows.length])
        options.json = false
        emit('changed')
      } catch {
        feedback.json = i18n.t('bookmarks.incomplete')
      }
    }

    if (options.media && pending.value.length) {
      const keys = pending.value
      const result = await submitBatch(
        owner.value,
        plan.value,
        keys,
        preferences.value.gifDownloadFormat,
        options.again,
      )

      remaining.value = keys.slice(MAX_DOWNLOAD_BATCH_SIZE)
      failed.value = [...failed.value, ...result.failed]
      options.submitted = true
      feedback.media = i18n.t('bookmarks.result', [
        result.submitted,
        result.failed.length,
        result.skipped,
      ])
      emit('changed')
    }
  } catch {
    feedback.media = i18n.t('bookmarks.changed')
  } finally {
    options.busy = false
  }
}

/**
 * Toggle an output category for this confirmation only.
 */
function toggleKind(kind: string) {
  kinds.value = kinds.value.includes(kind)
    ? kinds.value.filter(k => k !== kind)
    : [...kinds.value, kind]
}

/**
 * Reuse failed identities, excluding previously completed outputs.
 */
function retry() {
  remaining.value = retries.value
  failed.value = []

  return save()
}

// A confirmation can stay open past the one-hour lifetime of a source.
// Drop expired requests even when no queue or preference changes occur.
watchEffect(cleanup => {
  if (!sources.value.size) {
    return
  }

  let deadline = Infinity

  for (const row of props.rows) {
    if (row.expires && sources.value.has(row.id)) {
      deadline = Math.min(deadline, row.expires)
    }
  }

  const timer = setTimeout(
    () => {
      const next = new Map(sources.value)
      const now = Date.now()

      for (const row of props.rows) {
        if ((row.expires ?? 0) <= now) {
          next.delete(row.id)
        }
      }

      sources.value = next
    },
    Math.max(0, deadline - Date.now()),
  )

  cleanup(() => clearTimeout(timer))
})

onMounted(async () => {
  try {
    sources.value = await readSources(owner.value.viewerId, props.rows)
    preferences.value = await readDownloadPreferences()
  } catch {
    feedback.media = i18n.t('bookmarks.storage')
  }
})
</script>

<template>
  <div class="grid min-w-0 gap-4 text-sm">
    <p>
      @{{ owner.handle }} ·
      {{
        scope === BOOKMARK_SCOPES.selected
          ? i18n.t('bookmarks.selected', [rows.length])
          : `${i18n.t(`bookmarks.${scope}`)} · ${rows.length}`
      }}
      · {{ i18n.t('bookmarks.summary') }}
      {{ summaryCount }}
    </p>
    <Label class="flex items-center gap-2"
      ><Checkbox
        v-model="options.json"
        :disabled="options.busy"
      />{{ i18n.t('bookmarks.json') }}</Label
    >
    <p class="text-muted-foreground">{{ i18n.t('bookmarks.plain') }}</p>
    <Label class="flex items-center gap-2"
      ><Checkbox
        v-model="options.media"
        :disabled="options.busy || options.submitted || !plan.items.length"
      />{{ i18n.t('bookmarks.media') }} · {{ plan.items.length }}</Label
    >
    <template v-if="options.media && preferences">
      <fieldset
        :disabled="options.submitted || options.busy"
        class="flex flex-wrap gap-3"
      >
        <Label
          v-for="kind in POST_MEDIA_KINDS"
          :key="kind"
          class="flex items-center gap-2"
          ><Checkbox
            @update:model-value="toggleKind(kind)"
            :model-value="kinds.includes(kind)"
          />{{ i18n.t(`archive.${kind}`) }}
          {{ countsByKind.get(kind) ?? 0 }}</Label
        >
        <div class="w-full flex flex-wrap items-center gap-2">
          {{ i18n.t('replay.quality')
          }}<Choice
            v-model="preferences.quality"
            :options="
              Object.fromEntries(
                QUALITY_OPTIONS.map(q => [q.value, i18n.t(q.label)]),
              )
            "
            :label="i18n.t('replay.quality')"
          />
          GIF
          <Choice
            v-model="preferences.gifDownloadFormat"
            :options="{ gif: 'GIF', mp4: 'MP4' }"
            label="GIF"
          />
        </div>
        <Label class="flex items-center gap-2"
          ><Checkbox v-model="options.again" />{{
            i18n.t('bookmarks.again')
          }}</Label
        >
      </fieldset>
      <p>
        {{
          i18n.t('bookmarks.plan', [
            available.length,
            selectionStats.complete,
            selectionStats.unavailable,
            selectionStats.manual,
          ])
        }}
      </p>
      <p
        v-if="selectionStats.needsImagePermission"
        role="status"
      >
        {{ i18n.t('image.permissionDenied') }}
      </p>
      <CollapsibleSection class="max-h-48 overflow-auto">
        <template #title>{{ i18n.t('browsingHistory.details') }}</template>
        <p
          v-for="item in selected"
          :key="item.key"
          class="py-1 wrap-anywhere"
        >
          {{ item.postId }} ·
          {{
            item.link?.filename || item.filename || i18n.t('archive.openPost')
          }}
          ·
          {{ item.link ? i18n.t(DOWNLOAD_STATE_LABELS[item.link.state]) : '' }}
        </p>
      </CollapsibleSection>
    </template>
    <p
      v-if="feedback.json || feedback.media"
      role="status"
    >
      {{ feedback.json }} {{ feedback.media }}
    </p>
    <Button
      @click="retry"
      v-if="options.submitted && !pending.length && retries.length"
      :disabled="options.busy"
      >{{ i18n.t('archive.retry') }}</Button
    >
    <Button
      @click="save"
      :disabled="!canSave"
      >{{ saveLabel }}</Button
    >
  </div>
</template>
