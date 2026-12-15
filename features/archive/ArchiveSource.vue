<script lang="ts" setup>
import {
  FileArchive,
  FolderOpen,
  Info,
  KeyRound,
  TriangleAlert,
} from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import ArchiveIcon from './ArchiveIcon.vue'
import ArchiveSelect from './ArchiveSelect.vue'
import { archiveChoices } from './presentation'
import type { Task } from '~/schemas/archive/model'
import type { LocalData } from './sources/localArchive'

interface Props {
  /** Active task when reconnecting a source. */
  task?: Task
  /** Package selected in this tab. */
  local?: LocalData
  /** Pending operation. */
  busy: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  load: [event: Event]
  forget: []
}>()

const source = defineModel<Task['source']>({ required: true })
const access = defineModel<string>('access', { required: true })
const budget = defineModel<number>('budget', { required: true })

const zipRef = useTemplateRef('zipRef')
const folderRef = useTemplateRef('folderRef')

const current = computed(() => props.task?.source ?? source.value)

const apiOptions = archiveChoices(['timeline', 'search'] as const)
</script>

<template>
  <div
    v-if="current === 'page'"
    class="hint"
  >
    <Info /><span>{{ i18n.t('archive.manual') }}</span>
  </div>
  <div
    v-else-if="current === 'local'"
    class="drop"
  >
    <FileArchive />
    <div>
      <b>{{
        local ? `@${local.profile.author}` : i18n.t('archive.package')
      }}</b>
      <p>{{ i18n.t('archive.choose') }}</p>
      <p v-if="local">
        {{ i18n.t('archive.posts') }} {{ local.posts.length }} ·
        {{ i18n.t('archive.media') }} {{ local.attachments.size }}
      </p>
    </div>
    <input
      @change="emit('load', $event)"
      ref="zipRef"
      type="file"
      accept=".zip"
      hidden
    />
    <input
      @change="emit('load', $event)"
      ref="folderRef"
      type="file"
      hidden
      webkitdirectory
      multiple
    />
    <Button
      @click="zipRef?.click()"
      :disabled="busy"
      variant="outline"
      ><FileArchive />{{ i18n.t('archive.pickZip') }}</Button
    >
    <Button
      @click="folderRef?.click()"
      :disabled="busy"
      variant="outline"
      ><FolderOpen />{{ i18n.t('archive.pickFolder') }}</Button
    >
  </div>
  <template v-else>
    <div class="hint warn">
      <TriangleAlert /><span>{{ i18n.t('archive.paid') }}</span>
    </div>
    <div class="apirow">
      <label
        >{{ i18n.t('archive.source')
        }}<span v-if="task">{{ i18n.t(`archive.${task.source}`) }}</span
        ><ArchiveSelect
          v-model="source"
          v-else
          :options="apiOptions"
          label="X API"
      /></label>
      <label
        >Bearer Token<Input
          v-model.trim="access"
          type="password"
          autocomplete="off"
          required
      /></label>
      <label
        >{{ i18n.t('archive.requests')
        }}<Input
          v-model.number="budget"
          type="number"
          min="1"
          max="10000"
          required
      /></label>
      <ArchiveIcon
        @click="emit('forget')"
        :icon="KeyRound"
        :label="i18n.t('archive.forget')"
        :disabled="busy"
      />
    </div>
  </template>
</template>
