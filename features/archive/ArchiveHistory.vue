<script lang="ts" setup>
import { FolderOpen, History, ListFilter, Plus } from '@lucide/vue'
import { i18n } from '#i18n'
import logo from '~/assets/images/toolkit.svg'
import { Button } from '~/components/ui/button'
import ArchiveIcon from './ArchiveIcon.vue'
import ArchiveSelect from './ArchiveSelect.vue'
import { archivePhase } from './presentation'
import type { Task } from '~/schemas/archive/model'

const props = defineProps<{
  tasks: Task[]
  selected: string
}>()

const emit = defineEmits<{
  choose: [id: string]
  manifest: []
}>()

const account = defineModel<string>('account', { required: true })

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
const groups = computed(() => {
  const today = new Date()

  today.setHours(0, 0, 0, 0)
  const recent = new Date(today)

  recent.setDate(today.getDate() - 30)
  const result = {
    today: [] as Task[],
    recent: [] as Task[],
    older: [] as Task[],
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
    <div class="scroll">
      <template
        v-for="(items, group) in groups"
        :key="group"
      >
        <p v-if="items.length">{{ i18n.t(`archive.${group}`) }}</p>
        <button
          @click="emit('choose', item.id)"
          v-for="item in items"
          :key="item.id"
          :class="{ current: selected === item.id }"
          :aria-current="selected === item.id"
          class="task"
          type="button"
        >
          <span class="owner"
            ><i
              :class="[archivePhase(item)]"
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
            ><span>{{ i18n.t(`archive.${archivePhase(item)}`) }}</span></span
          >
        </button>
      </template>
    </div>
    <ArchiveIcon
      @click="emit('manifest')"
      :icon="FolderOpen"
      :label="i18n.t('archive.import')"
      :caption="i18n.t('archive.manifest')"
      class="openFile"
    />
  </nav>
</template>
