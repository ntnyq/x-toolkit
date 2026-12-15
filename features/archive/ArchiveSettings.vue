<script lang="ts" setup>
import {
  ArrowRight,
  Braces,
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
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Input } from '~/components/ui/input'
import { Switch } from '~/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { buildFilename } from '~/features/preferences/filename'
import { useDownloadPreferences } from '~/features/preferences/useDownloadPreferences'
import { formats, kinds, layouts } from '~/schemas/archive/model'
import { directory } from './archiveFilter'
import ArchiveSelect from './ArchiveSelect.vue'
import { archiveChoices } from './presentation'
import type { VNode } from 'vue'
import type { ArchiveOptions, Profile, Task } from '~/schemas/archive/model'

interface Props {
  /** Verified account for the selected source. */
  profile?: Profile
  /** Candidates for incremental collection. */
  tasks: Task[]
  /** Pending archive operation. */
  busy: boolean
  /** Task chosen from the incremental archive menu. */
  base?: Task
}

const props = defineProps<Props>()

const emit = defineEmits<{
  create: [options: ArchiveOptions]
  cancel: []
}>()

defineSlots<{
  default: () => VNode[]
}>()

const source = defineModel<Task['source']>({ required: true })

const { preferences, isReady } = useDownloadPreferences()

const mode = shallowRef<ArchiveOptions['scope']['mode']>('all')
const limit = shallowRef(100)
const start = shallowRef('')
const end = shallowRef('')
const zone = shallowRef(new Intl.DateTimeFormat().resolvedOptions().timeZone)
const options = reactive<Omit<ArchiveOptions, 'scope'>>({
  kinds: ['original'],
  formats: ['photo', 'video', 'animated_gif'],
  layout: 'month',
  skip: true,
  stream: false,
  text: false,
})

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

const disabled = computed(
  () =>
    props.busy
    || !isReady.value
    || !props.profile
    || (mode.value === 'incremental'
      && (!previous.value
        || previous.value.profile.userId !== props.profile.userId))
    || !options.kinds.length
    || (!options.formats.length && !options.text),
)
const preview = computed(() => {
  if (!props.profile) {
    return ''
  }

  const post = {
    id: '123456789',
    author: props.profile.author,
    createdAt: new Date().toISOString(),
  }
  const format = options.formats[0] ?? 'photo'

  return (
    directory(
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
          format === 'photo' || format === 'poster'
            ? 'jpg'
            : format === 'animated_gif'
              ? preferences.value.gifDownloadFormat
              : 'mp4',
      },
    )
  )
})

const tabs = computed({
  get() {
    return source.value === 'timeline' || source.value === 'search'
      ? 'api'
      : source.value
  },
  set(value) {
    source.value = value === 'api' ? 'timeline' : value
  },
})
const scopes = computed(() =>
  archiveChoices(
    previous.value
      ? (['all', 'latest', 'dateRange', 'incremental'] as const)
      : (['all', 'latest', 'dateRange'] as const),
  ),
)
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

const switches = { text: FileText, skip: FileStack, stream: CloudDownload }

const zones = Intl.supportedValuesOf('timeZone')
const presets = [100, 500, 1000]

function submit() {
  const scope: ArchiveOptions['scope'] =
    mode.value === 'latest'
      ? { mode: 'latest', limit: limit.value }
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

  if (disabled.value) {
    return
  }

  emit('create', { ...toRaw(options), scope })
}

function toggle<T>(values: T[], key: T) {
  const index = values.indexOf(key)

  if (index === -1) {
    values.push(key)
  } else {
    values.splice(index, 1)
  }
}

watch(mode, value => {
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
    options.formats = options.formats.filter(value => value !== 'replay')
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
      <h1>{{ i18n.t('archive.newTask') }}</h1>
      <span
        v-if="profile"
        class="account"
        ><UserRound />@{{ profile.author }}</span
      >
    </div>
    <Tabs
      v-model="tabs"
      class="sourceTabs"
      ><TabsList :aria-label="i18n.t('archive.source')">
        <TabsTrigger value="page"
          ><PanelsTopLeft />{{ i18n.t('archive.page') }}</TabsTrigger
        >
        <TabsTrigger value="api"><Braces />X API</TabsTrigger>
        <TabsTrigger value="local"
          ><FileArchive />{{ i18n.t('archive.local') }}</TabsTrigger
        >
      </TabsList></Tabs
    >
    <slot />
    <p
      v-if="source !== 'local' && !profile"
      class="hint warn"
    >
      <Info />{{ i18n.t('archive.closed') }}
    </p>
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
          <template v-if="mode === 'latest'"
            ><Input
              v-model.number="limit"
              :aria-label="i18n.t('archive.latest')"
              class="mt-2"
              type="number"
              min="1"
              list="limits"
              required /><datalist id="limits">
              <option
                v-for="n in presets"
                :key="n"
                :value="n"
              /></datalist
          ></template>
          <div
            v-if="mode === 'dateRange'"
            class="dates"
          >
            <Input
              v-model="start"
              :max="end"
              :aria-label="i18n.t('archive.from')"
              type="date"
              required
            /><span>–</span>
            <Input
              v-model="end"
              :min="start"
              :aria-label="i18n.t('archive.to')"
              type="date"
              required
            />
            <Input
              v-model="zone"
              list="zones"
              aria-label="IANA"
              required
            />
            <datalist id="zones">
              <option
                v-for="z in zones"
                :key="z"
                :value="z"
              />
            </datalist>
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
            <label
              v-for="kind in kinds"
              :key="kind"
              ><Checkbox
                @update:model-value="toggle(options.kinds, kind)"
                :model-value="options.kinds.includes(kind)"
              />{{ i18n.t(`archive.${kind}`) }}</label
            >
          </div>
        </div>
        <div>
          <h3>{{ i18n.t('archive.formats') }}</h3>
          <div class="choices">
            <label
              v-for="format in formats.filter(
                f => f !== 'replay' || source === 'page',
              )"
              :key="format"
              ><Checkbox
                @update:model-value="toggle(options.formats, format)"
                :model-value="options.formats.includes(format)"
              />{{ i18n.t(`archive.${format}`) }}</label
            >
          </div>
        </div>
      </div>
      <div class="fields">
        <h2><Settings2 />{{ i18n.t('archive.preferences') }}</h2>
        <div class="switches">
          <template
            v-for="(icon, key) in switches"
            :key
          >
            <label v-if="key !== 'stream' || source !== 'local'"
              ><component :is="icon" />{{ i18n.t(`archive.${key}`)
              }}<Switch
                v-model="options[key]"
                :disabled="key === 'stream' && mode === 'latest'" /></label
          ></template>
        </div>
        <div>
          <h3>{{ i18n.t('archive.folder') }}</h3>
          <ArchiveSelect
            v-model="options.layout"
            :options="archiveChoices(layouts)"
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
        :disabled
        type="submit"
        >{{
          i18n.t(source === 'local' ? 'archive.importLocal' : 'archive.create')
        }}<ArrowRight
      /></Button>
    </footer>
  </form>
</template>
