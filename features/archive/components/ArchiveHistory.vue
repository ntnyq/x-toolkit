<script lang="ts" setup>
import { FolderOpen, History, ListFilter, Plus } from '@lucide/vue'
import { i18n } from '#i18n'
import logo from '~/assets/images/toolkit.svg'
import { Button } from '~/components/ui/button'
import { ScrollArea } from '~/components/ui/scroll-area'
import { getArchivePhase } from '../utils/presentation'
import ArchiveIcon from './ArchiveIcon.vue'
import ArchiveSelect from './ArchiveSelect.vue'
import type { ArchiveTask } from '~/schemas/archive/model'

/**
 * Task history and current selection supplied by the archive page.
 */
const props = defineProps<{
  /**
   * Tasks across accounts in the order they should appear within each group.
   */
  tasks: ArchiveTask[]
  /**
   * Active task ID, or an empty string when no task is selected.
   */
  selected: string
}>()

/**
 * Requests a task change or the local manifest picker.
 */
const emit = defineEmits<{
  choose: [id: string]
  manifest: []
}>()

/**
 * Account ID used to filter history, or "all" to include every profile.
 */
const account = defineModel<string>('account', { required: true })

/**
 * One filter option per account ID plus the unfiltered choice.
 */
const accounts = computed(() => [
  { value: 'all', label: i18n.t('archive.allAccounts') },
  ...Array.from(
    new Map(props.tasks.map(t => [t.profile.userId, t.profile.author])),
    ([value, author]) => ({
      value,
      label: `@${author}`,
    }),
  ),
])
/**
 * Filtered tasks grouped by local update date into today, the preceding 30 days and older.
 */
const groups = computed(() => {
  const today = new Date()

  today.setHours(0, 0, 0, 0)
  const recent = new Date(today)

  recent.setDate(today.getDate() - 30)
  const result: Record<'today' | 'recent' | 'older', ArchiveTask[]> = {
    today: [],
    recent: [],
    older: [],
  }

  for (const task of props.tasks) {
    if (account.value !== 'all' && task.profile.userId !== account.value) {
      continue
    }

    result[
      task.updated >= today.getTime()
        ? 'today'
        : task.updated >= recent.getTime()
          ? 'recent'
          : 'older'
    ].push(task)
  }

  return result
})

watch(accounts, values => {
  if (!values.some(a => a.value === account.value)) {
    account.value = 'all'
  }
})
</script>

<template>
  <nav class="rail">
    <div class="identity">
      <img
        :src="logo"
        alt=""
      />X Toolkit
    </div>
    <Button
      @click="emit('choose', '')"
      class="new"
      variant="outline"
      ><Plus />{{ i18n.t('archive.newTask') }}</Button
    >
    <div class="historyLabel">
      <History />{{ i18n.t('archive.history') }}<span>{{ tasks.length }}</span>
    </div>
    <ArchiveSelect
      v-model="account"
      :label="i18n.t('archive.author')"
      :options="accounts"
      class="accountPick"
      ><ListFilter
    /></ArchiveSelect>
    <ScrollArea class="scroll">
      <template
        v-for="(items, group) in groups"
        :key="group"
      >
        <p v-if="items.length">{{ i18n.t(`archive.${group}`) }}</p>
        <Button
          @click="emit('choose', item.id)"
          v-for="item in items"
          :key="item.id"
          :class="{ current: selected === item.id }"
          :aria-current="selected === item.id"
          class="task h-auto"
          variant="ghost"
        >
          <span class="owner"
            ><i
              :class="[getArchivePhase(item)]"
              class="dot"
            />@{{ item.profile.author
            }}<time>{{
              new Date(item.updated).toLocaleString(
                undefined,
                group === 'today'
                  ? { hour: '2-digit', minute: '2-digit' }
                  : { month: 'numeric', day: 'numeric' },
              )
            }}</time></span
          >
          <span class="sub"
            ><span>{{ i18n.t(`archive.${item.source}`) }}</span
            ><span>{{ i18n.t(`archive.${getArchivePhase(item)}`) }}</span></span
          >
        </Button>
      </template>
    </ScrollArea>
    <ArchiveIcon
      @click="emit('manifest')"
      :icon="FolderOpen"
      :label="i18n.t('archive.import')"
      :caption="i18n.t('archive.manifest')"
      class="openFile"
    />
  </nav>
</template>
