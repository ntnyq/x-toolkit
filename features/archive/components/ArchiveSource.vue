<script lang="ts" setup>
import {
  FileArchive,
  FolderOpen,
  Info,
  KeyRound,
  TriangleAlert,
} from '@lucide/vue'
import { i18n } from '#i18n'
import { Alert } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { getArchiveChoices } from '../utils/presentation'
import ArchiveIcon from './ArchiveIcon.vue'
import ArchiveSelect from './ArchiveSelect.vue'
import type { ArchiveSource, ArchiveTask } from '~/schemas/archive/model'
import type { LocalArchiveData } from '../types'

/**
 * Source connection state for creation or resumption of a task.
 */
interface Props {
  /**
   * Active task when reconnecting a source.
   */
  task?: ArchiveTask
  /**
   * Package selected in this tab.
   */
  local?: LocalArchiveData
  /**
   * Pending operation.
   */
  busy: boolean
}

/**
 * Task and local package used to determine reconnection controls.
 */
const props = defineProps<Props>()

/**
 * Forwards a file selection or requests removal of API access.
 */
const emit = defineEmits<{
  load: [event: Event]
  forget: []
}>()

/**
 * Collection method selected for a new task.
 */
const source = defineModel<ArchiveSource>({ required: true })
/**
 * User-supplied API authorization held by the archive page.
 */
const access = defineModel<string>('access', { required: true })
/**
 * Number of API requests authorized for the scan or its extension.
 */
const budget = defineModel<number>('budget', { required: true })

/**
 * Hidden input for a single ZIP package.
 */
const zipRef = useTemplateRef('zipRef')
/**
 * Hidden input for an extracted archive directory.
 */
const folderRef = useTemplateRef('folderRef')

/**
 * Uses the original task source when reconnecting.
 */
const current = computed(() => props.task?.source ?? source.value)

/**
 * Official API collection modes offered in the source selector.
 */
const apiOptions = getArchiveChoices(['timeline', 'search'] as const)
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
        local ? `@${local.profile.author}` : i18n.t('archive.importFromDevice')
      }}</b>
      <p>{{ i18n.t('archive.choose') }}</p>
      <p v-if="local">
        {{ i18n.t('archive.posts') }} {{ local.posts.length }} ·
        {{ i18n.t('archive.media') }} {{ local.attachments.size }}
      </p>
    </div>
    <Input
      @change="emit('load', $event)"
      ref="zipRef"
      type="file"
      accept=".zip"
      hidden
    />
    <Input
      @change="emit('load', $event)"
      ref="folderRef"
      type="file"
      hidden
      webkitdirectory
      multiple
    />
    <Button
      @click="zipRef?.inputElement?.click()"
      :disabled="busy"
      variant="outline"
      ><FileArchive />{{ i18n.t('archive.pickZip') }}</Button
    >
    <Button
      @click="folderRef?.inputElement?.click()"
      :disabled="busy"
      variant="outline"
      ><FolderOpen />{{ i18n.t('archive.pickFolder') }}</Button
    >
  </div>
  <template v-else>
    <Alert class="flex hint warn">
      <TriangleAlert /><span>{{ i18n.t('archive.paid') }}</span>
    </Alert>
    <div class="apirow">
      <Label
        >{{ i18n.t('archive.source')
        }}<span v-if="task">{{ i18n.t(`archive.${task.source}`) }}</span
        ><ArchiveSelect
          v-model="source"
          v-else
          :options="apiOptions"
          label="X API"
      /></Label>
      <Label
        >{{ i18n.t('common.bearerToken')
        }}<Input
          v-model.trim="access"
          type="password"
          autocomplete="off"
          required
      /></Label>
      <Label
        >{{ i18n.t('archive.requests')
        }}<Input
          v-model.number="budget"
          type="number"
          min="1"
          max="10000"
          required
      /></Label>
      <ArchiveIcon
        @click="emit('forget')"
        :icon="KeyRound"
        :label="i18n.t('archive.forget')"
        :disabled="busy"
      />
    </div>
  </template>
</template>
