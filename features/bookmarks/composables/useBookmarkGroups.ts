import * as v from 'valibot'
import { computed, ref, shallowRef } from 'vue'
import { GroupNameSchema } from '~/schemas/bookmarks/model'
import { normalize, planGroups, toggleValue } from '../utils/query'
import { commit, readRows, withAccountLock } from '../utils/repository'
import type { Ref } from 'vue'
import type { Account, Group, StoredBookmark } from '~/schemas/bookmarks/model'
import type { BookmarkDialogMode, BookmarkFilters } from '../types'

/**
 * Inputs shared with the library controller.
 */
interface UseBookmarkGroupsOptions {
  /**
   * Current account.
   */
  owner: Ref<Account | undefined>
  /**
   * Revision being edited.
   */
  preview: Ref<Account | undefined>
  /**
   * Rows selected for the operation.
   */
  target: Ref<StoredBookmark[]>
  /**
   * Open dialog.
   */
  mode: Ref<BookmarkDialogMode | undefined>
  /**
   * Active query constraints.
   */
  filters: BookmarkFilters
}

/**
 * Preview membership changes and save account groups.
 * @param options - Shared reactive library state.
 * @returns State and operations for the library view.
 */
export function useBookmarkGroups(options: UseBookmarkGroupsOptions) {
  const { owner, preview, target, mode, filters } = options
  /**
   * IDs selected for a membership edit.
   */
  const groupIds = ref<string[]>([])

  /**
   * Search existing names or create a new group.
   */
  const groupName = shallowRef('')

  /**
   * Group currently being renamed.
   */
  const editing = shallowRef<Group>()

  /**
   * Preview includes whole-row exclusions at the twelve-group limit.
   */
  const changes = computed(() =>
    planGroups(target.value, groupIds.value, mode.value === 'leave'),
  )

  /**
   * Group names are unique within the previewed account after NFKC folding.
   */
  async function saveName() {
    const account = preview.value

    if (
      !account
      || !mode.value
      || !['create', 'rename', 'join'].includes(mode.value)
    ) {
      return
    }

    const parsed = v.safeParse(GroupNameSchema, groupName.value)
    const id = editing.value?.id

    if (
      !parsed.success
      || account.groups.some(
        g => g.id !== id && normalize(g.name) === normalize(parsed.output),
      )
    ) {
      throw new Error('invalidGroup')
    }

    const group = {
      id: id ?? crypto.randomUUID(),
      name: parsed.output,
      createdAt: editing.value?.createdAt ?? Date.now(),
    }
    const groups = id
      ? account.groups.map(g => (g.id === id ? group : g))
      : [...account.groups, group]

    preview.value = await withAccountLock(account.viewerId, () =>
      commit({ ...account, groups }),
    )
    owner.value = preview.value

    if (mode.value === 'join') {
      groupIds.value.push(group.id)
      groupName.value = ''
    } else {
      mode.value = undefined
    }
  }

  /**
   * Removing a group preserves all posts and unrelated memberships.
   */
  async function deleteGroup() {
    const group = editing.value
    const account = preview.value

    if (!account || !group || mode.value !== 'deleteGroup') {
      return
    }

    await withAccountLock(account.viewerId, async () => {
      const plan = planGroups(await readRows(account), [group.id], true)

      owner.value = await commit(
        { ...account, groups: account.groups.filter(g => g.id !== group.id) },
        plan.changed,
      )
    })
    filters.groups = filters.groups.filter(id => id !== group.id)
    mode.value = undefined
  }

  /**
   * Start a new group or edit an existing local group.
   */
  function editGroup(group?: Group) {
    editing.value = group
    groupName.value = group?.name ?? ''
    preview.value = owner.value
    mode.value = group ? 'rename' : 'create'
  }

  /**
   * Select groups for the membership preview.
   */
  function toggleGroup(id: string) {
    groupIds.value = toggleValue(groupIds.value, id)
  }

  return {
    groupIds,
    groupName,
    editing,
    changes,
    saveName,
    deleteGroup,
    editGroup,
    toggleGroup,
  }
}
