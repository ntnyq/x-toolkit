<script lang="ts" setup>
import {
  ArrowRight,
  Braces,
  ChevronsUpDown,
  CloudDownload,
  FileArchive,
  FileStack,
  FileText,
  Folder,
  FolderOpen,
  Info,
  ListFilter,
  PanelsTopLeft,
  Settings2,
  UserRound,
} from '@lucide/vue'
import { ComboboxInput } from 'reka-ui'
import { i18n } from '#i18n'
import DateRangePicker from '~/components/shared/DateRangePicker.vue'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Alert } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import {
  Combobox,
  ComboboxAnchor,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxViewport,
} from '~/components/ui/combobox'
import { Label } from '~/components/ui/label'
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group'
import { Switch } from '~/components/ui/switch'
import { MEDIA_KINDS, POST_MEDIA_KINDS } from '~/constants/media'
import { buildFilename, useDownloadPreferences } from '~/features/preferences'
import {
  ARCHIVE_DIRECTORY_LAYOUTS,
  ARCHIVE_MEDIA_FORMATS,
  ARCHIVE_POST_KINDS,
} from '~/schemas/archive/model'
import { buildArchiveDirectory } from '../utils/archiveFilter'
import { getArchiveChoices } from '../utils/presentation'
import ArchiveSelect from './ArchiveSelect.vue'
import ArchiveTimeZone from './ArchiveTimeZone.vue'
import type { VNode } from 'vue'
import type {
  ArchiveOptions,
  ArchiveProfile,
  ArchiveSource,
  ArchiveTask,
} from '~/schemas/archive/model'

/**
 * Account and task context for configuring an archive scan.
 */
interface Props {
  /**
   * Verified account for the selected source.
   */
  profile?: ArchiveProfile
  /**
   * Candidates for incremental collection.
   */
  tasks: ArchiveTask[]
  /**
   * Pending archive operation.
   */
  busy: boolean
  /**
   * Task chosen from the incremental archive menu.
   */
  base?: ArchiveTask
}

/**
 * Available profile, history and optional incremental starting point.
 */
const props = defineProps<Props>()

/**
 * Submits the chosen collection options or dismisses the form.
 */
const emit = defineEmits<{
  create: [options: ArchiveOptions]
  cancel: []
}>()

defineSlots<{
  default: () => VNode[]
}>()

/**
 * Selected collection method shared with the source controls.
 */
const source = defineModel<ArchiveSource>({ required: true })

/**
 * Saved naming and conversion settings used in the path preview.
 */
const { preferences, isReady } = useDownloadPreferences()

/**
 * Scope that determines which additional fields are submitted.
 */
const mode = shallowRef<ArchiveOptions['scope']['mode']>('all')
/**
 * Editable post count for the latest-post scope, including an empty draft.
 */
const limit = shallowRef('100')

/**
 * Inclusive first calendar date in the chosen time zone.
 */
const start = shallowRef('')
/**
 * Inclusive last calendar date in the chosen time zone.
 */
const end = shallowRef('')
/**
 * Calendar time zone, initially the browser's local zone.
 */
const zone = shallowRef(new Intl.DateTimeFormat().resolvedOptions().timeZone)
/**
 * Editable filters and output settings shared by all scan scopes.
 */
const options = reactive<Omit<ArchiveOptions, 'scope'>>({
  kinds: ['original'],
  formats: [...POST_MEDIA_KINDS],
  layout: 'month',
  skip: true,
  stream: false,
  text: false,
})

/**
 * Only submit positive whole counts, leaving intermediate text editable.
 */
const postLimit = computed(() => Number(limit.value))

/**
 * Keep the enabled state in sync with the numeric input pattern.
 */
const isValidLimit = computed(
  () =>
    /^\d+$/.test(limit.value)
    && Number.isSafeInteger(postLimit.value)
    && postLimit.value > 0,
)

/**
 * Matching base task or the first completed scan for this source and account.
 */
const previous = computed(
  () =>
    (props.base?.source === source.value
    && props.base.profile.userId === props.profile?.userId
      ? props.base
      : undefined)
    ?? props.tasks.find(
      item =>
        item.source === source.value
        && item.profile.userId === props.profile?.userId
        && item.scan === 'completed',
    ),
)

/**
 * Prevents creation without a ready account, valid selection or required base task.
 */
const isDisabled = computed(
  () =>
    props.busy
    || !isReady.value
    || !props.profile
    || (mode.value === 'dateRange' && (!start.value || !end.value))
    || (mode.value === 'latest' && !isValidLimit)
    || (mode.value === 'incremental'
      && (!previous.value
        || previous.value.profile.userId !== props.profile.userId))
    || !options.kinds.length
    || (!options.formats.length && !options.text),
)
/**
 * Sample output path for the first selected format using the saved filename template.
 */
const preview = computed(() => {
  if (!props.profile) {
    return ''
  }

  const post = {
    id: '123456789',
    author: props.profile.author,
    createdAt: new Date().toISOString(),
  }
  const format = options.formats[0] ?? MEDIA_KINDS.photo

  return (
    buildArchiveDirectory(
      {
        profile: props.profile,
        options: { ...options, scope: { mode: 'all' } },
      },
      post,
      format,
    )
    + buildFilename(
      { ...post, postId: post.id, mediaIndex: 1 },
      preferences.value.filenameTemplate,
      {
        extension:
          format === MEDIA_KINDS.photo || format === MEDIA_KINDS.poster
            ? 'jpg'
            : format === MEDIA_KINDS.animatedGif
              ? preferences.value.gifDownloadFormat
              : 'mp4',
      },
    )
  )
})

/**
 * Groups API methods without replacing a selected search when the group is reactivated.
 */
const sourceGroup = computed({
  get() {
    return source.value === 'timeline' || source.value === 'search'
      ? 'api'
      : source.value
  },
  set(value) {
    // Both timeline and search share the same API radio button.
    if (value === 'api' && source.value === 'search') {
      return
    }

    source.value = value === 'api' ? 'timeline' : value
  },
})
/**
 * Offers incremental collection when a matching base task is available.
 */
const scopes = computed(() =>
  getArchiveChoices(
    previous.value
      ? (['all', 'latest', 'dateRange', 'incremental'] as const)
      : (['all', 'latest', 'dateRange'] as const),
  ),
)
/**
 * Explains missing inputs or when the user can choose downloads.
 */
const hint = computed(() =>
  i18n.t(
    !options.kinds.length || (!options.formats.length && !options.text)
      ? 'archive.invalid'
      : source.value === 'local' && !props.profile
        ? 'archive.package'
        : options.stream
          ? 'archive.auto'
          : 'archive.selectAfter',
  ),
)

/**
 * Collection sources displayed in the same order as keyboard navigation.
 */
const sourceChoices = computed(() => [
  { value: 'page', label: i18n.t('archive.page'), icon: PanelsTopLeft },
  { value: 'api', label: 'X API', icon: Braces },
  { value: 'local', label: i18n.t('archive.local'), icon: FileArchive },
])

/**
 * Icons for text retention, skipping existing files and downloading during collection.
 */
const SWITCHES = { text: FileText, skip: FileStack, stream: CloudDownload }

/**
 * Suggested post counts for the latest-post scope.
 */
const PRESETS = [100, 500, 1000]

/**
 * Apply the selected calendar days without converting them to UTC.
 * @param first - Inclusive start date.
 * @param last - Inclusive end date.
 */
function setDateRange(first: string, last: string) {
  start.value = first
  end.value = last
}

/**
 * Emits the options with only the fields required by the selected scope.
 */
function submit() {
  const scope: ArchiveOptions['scope'] =
    mode.value === 'latest'
      ? { mode: 'latest', limit: postLimit.value }
      : mode.value === 'dateRange'
        ? {
            mode: 'dateRange',
            start: start.value,
            end: end.value,
            zone: zone.value,
          }
        : mode.value === 'incremental'
          ? { mode: 'incremental', previousTaskId: previous.value?.id ?? '' }
          : { mode: 'all' }

  if (isDisabled.value) {
    return
  }

  emit('create', { ...toRaw(options), scope })
}

/**
 * Adds or removes a post kind or output format in place.
 *
 * @param values - Mutable list of selected options.
 * @param key - Option toggled by the user.
 */
function toggle<T>(values: T[], key: T) {
  const index = values.indexOf(key)

  if (index === -1) {
    values.push(key)
  } else {
    values.splice(index, 1)
  }
}

watch(mode, value => {
  // The newest posts are known only after the full scan has been sorted.
  if (value === 'latest') {
    options.stream = false
  }

  if (value === 'incremental' && previous.value) {
    const { scope: _, ...saved } = previous.value.options

    Object.assign(options, structuredClone(saved), { skip: true })
  }
})

if (props.base) {
  mode.value = 'incremental'
}

watch([source, () => props.profile?.userId], () => {
  mode.value = 'all'

  if (source.value !== 'page') {
    options.formats = options.formats.filter(
      value => value !== MEDIA_KINDS.replay,
    )
  }

  if (source.value === 'local') {
    options.stream = false
  }
})
</script>

<template>
  <form
    @submit.prevent="submit"
    class="setup"
  >
    <div class="heading">
      <h1>{{ i18n.t('archive.chooseSource') }}</h1>
      <span
        v-if="profile"
        class="account"
        ><UserRound />@{{ profile.author }}</span
      >
    </div>
    <RadioGroup
      v-model="sourceGroup"
      :aria-label="i18n.t('archive.source')"
      orientation="horizontal"
      class="sourceChoices flex items-center text-muted-foreground"
    >
      <RadioGroupItem
        v-for="choice in sourceChoices"
        :key="choice.value"
        :value="choice.value"
        class="inline-flex h-full w-auto shrink items-center justify-center aspect-auto rounded-none border-0 border-b-2 border-transparent shadow-none text-inherit dark:bg-transparent"
      >
        <component :is="choice.icon" />{{ choice.label }}
      </RadioGroupItem>
    </RadioGroup>
    <Alert
      v-if="source !== 'local' && !profile"
      class="flex hint warn"
    >
      <Info /><span>{{ i18n.t('archive.closed') }}</span>
    </Alert>
    <slot />
    <div class="prefs">
      <div class="fields">
        <h2><ListFilter />{{ i18n.t('archive.range') }}</h2>
        <div>
          <h3>{{ i18n.t('archive.scope') }}</h3>
          <ArchiveSelect
            v-model="mode"
            :label="i18n.t('archive.scope')"
            :options="scopes"
          />
          <Combobox
            @update:model-value="limit = String($event)"
            v-if="mode === 'latest'"
            :model-value="limit"
            :reset-search-term-on-blur="false"
            :reset-search-term-on-select="false"
            :reset-model-value-on-clear="false"
            class="mt-2"
            open-on-click
            ignore-filter
          >
            <ComboboxAnchor
              class="flex h-9 items-center rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring"
            >
              <ComboboxInput
                v-model="limit"
                :aria-label="i18n.t('archive.latest')"
                :aria-invalid="!isValidLimit"
                inputmode="numeric"
                pattern="[0-9]+"
                class="min-w-0 flex-1 px-3 outline-none"
                required
              />
              <HintTooltip :text="i18n.t('archive.latest')"
                ><ComboboxTrigger as-child
                  ><Button
                    :aria-label="i18n.t('archive.latest')"
                    variant="ghost"
                    size="icon-sm"
                    type="button"
                    ><ChevronsUpDown /></Button></ComboboxTrigger
              ></HintTooltip>
            </ComboboxAnchor>
            <ComboboxList
              ><ComboboxViewport class="p-1"
                ><ComboboxItem
                  v-for="n in PRESETS"
                  :key="n"
                  :value="String(n)"
                  >{{ n }}</ComboboxItem
                ></ComboboxViewport
              ></ComboboxList
            >
          </Combobox>
          <div
            v-if="mode === 'dateRange'"
            class="dates"
          >
            <DateRangePicker
              @select="setDateRange"
              :from="start"
              :to="end"
            />
            <ArchiveTimeZone v-model="zone" />
          </div>
          <p
            v-if="mode === 'incremental' && previous"
            class="muted mt-2"
          >
            {{
              i18n.t('archive.inherit', [
                new Date(previous.updated).toLocaleString(),
              ])
            }}
          </p>
        </div>
        <div>
          <h3>{{ i18n.t('archive.postTypes') }}</h3>
          <div class="choices">
            <Label
              v-for="kind in ARCHIVE_POST_KINDS"
              :key="kind"
              ><Checkbox
                @update:model-value="toggle(options.kinds, kind)"
                :model-value="options.kinds.includes(kind)"
              />{{ i18n.t(`archive.${kind}`) }}</Label
            >
          </div>
        </div>
        <div>
          <h3>{{ i18n.t('archive.formats') }}</h3>
          <div class="choices">
            <Label
              v-for="format in ARCHIVE_MEDIA_FORMATS.filter(
                f => f !== MEDIA_KINDS.replay || source === 'page',
              )"
              :key="format"
              ><Checkbox
                @update:model-value="toggle(options.formats, format)"
                :model-value="options.formats.includes(format)"
              />{{ i18n.t(`archive.${format}`) }}</Label
            >
          </div>
        </div>
      </div>
      <div class="fields">
        <h2><Settings2 />{{ i18n.t('archive.preferences') }}</h2>
        <div class="switches">
          <template
            v-for="(icon, key) in SWITCHES"
            :key
          >
            <Label v-if="key !== 'stream' || source !== 'local'"
              ><component :is="icon" />{{ i18n.t(`archive.${key}`)
              }}<Switch
                v-model="options[key]"
                :disabled="key === 'stream' && mode === 'latest'" /></Label
          ></template>
        </div>
        <div>
          <h3>{{ i18n.t('archive.folder') }}</h3>
          <ArchiveSelect
            v-model="options.layout"
            :options="getArchiveChoices(ARCHIVE_DIRECTORY_LAYOUTS)"
            :label="i18n.t('archive.folder')"
            ><Folder
          /></ArchiveSelect>
          <div
            v-if="preview"
            class="path"
          >
            <FolderOpen />{{ preview }}
          </div>
          <p
            v-if="preferences.saveAs"
            class="muted"
          >
            {{ i18n.t('archive.prompt') }}
          </p>
        </div>
      </div>
    </div>
    <footer>
      <span class="muted">{{ hint }}</span>
      <Button
        @click="emit('cancel')"
        :disabled="busy"
        variant="outline"
        >{{ i18n.t('common.cancel') }}</Button
      >
      <Button
        :disabled="isDisabled"
        type="submit"
        >{{
          i18n.t(source === 'local' ? 'archive.importLocal' : 'archive.create')
        }}<ArrowRight
      /></Button>
    </footer>
  </form>
</template>
