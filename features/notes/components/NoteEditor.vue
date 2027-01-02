<script lang="ts" setup>
import { Check, Plus, Trash2 } from '@lucide/vue'
import * as v from 'valibot'
import { i18n } from '#i18n'
import LabeledField from '~/components/shared/LabeledField.vue'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Input } from '~/components/ui/input'
import { Textarea } from '~/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { NOTE_LIMITS } from '../constants'
import { NoteFieldsSchema, parseGroups } from '../utils/model'
import { readNotes, updateNote } from '../utils/storage'
import type { Note, NoteTarget } from '../utils/model'

/**
 * Fixed account pair supplied by the profile or directory.
 */
const props = defineProps<{
  /**
   * Snapshot of both identities for this editing session.
   */
  target: NoteTarget
}>()

/**
 * Signal completion on save, deletion or dismissal.
 */
const emit = defineEmits<{
  /**
   * Close the editor and refresh any visible directory.
   */
  close: []
}>()

/**
 * First editable field once the asynchronous note lookup completes.
 */
const identityRef = useTemplateRef('identityRef')

/**
 * Short description of the account or its owner.
 */
const identity = shallowRef('')
/**
 * Free-form explanation of the follow decision.
 */
const reason = shallowRef('')
/**
 * Raw input retains separators while the user types.
 */
const groupText = shallowRef('')
/**
 * Keep the form unavailable until the stored revision is known.
 */
const isLoading = shallowRef(true)
/**
 * Prevent a second submission or dismissal during a write.
 */
const isSaving = shallowRef(false)
/**
 * Only a second explicit submission removes the record.
 */
const isDeleting = shallowRef(false)
/**
 * Localized feedback for reads, writes and stale drafts.
 */
const noteError = shallowRef<
  'notes.readError' | 'notes.conflict' | 'notes.writeError'
>()
/**
 * Original revision stays fixed while the draft is being edited.
 */
const original = shallowRef<Note>()
/**
 * Suggest only names used by the same viewer.
 */
const suggestions = shallowRef<string[]>([])

/**
 * Deduplicated group membership for the current draft.
 */
const groups = computed(() => parseGroups(groupText.value))
/**
 * Normalized submission, valid when at least one field is filled.
 */
const fields = computed(() =>
  v.safeParse(NoteFieldsSchema, {
    identity: identity.value,
    reason: reason.value,
    groups: groups.value,
  }),
)
/**
 * Explain why an overlong group list blocks saving.
 */
const hasInvalidGroups = computed(
  () =>
    groups.value.length > NOTE_LIMITS.groups
    || groups.value.some(name => name.length > NOTE_LIMITS.group),
)

/**
 * Use the draft spelling as the selection key so a suggested name can
 * remove a case-insensitive match without renaming other typed groups.
 */
const groupChoices = computed(() =>
  suggestions.value.map(
    name =>
      groups.value.find(group => group.toLowerCase() === name.toLowerCase())
      ?? name,
  ),
)

/**
 * Load fresh data before editing, including edits from other options tabs.
 */
async function load() {
  isLoading.value = true
  noteError.value = undefined

  try {
    const notes = await readNotes(props.target.viewerId)

    original.value = notes.find(note => note.userId === props.target.userId)
    suggestions.value = parseGroups(
      notes.flatMap(note => note.fields.groups).join(','),
    )
    identity.value = original.value?.fields.identity ?? ''
    reason.value = original.value?.fields.reason ?? ''
    groupText.value = original.value?.fields.groups.join(', ') ?? ''
  } catch {
    noteError.value = 'notes.readError'
  } finally {
    isLoading.value = false

    if (!original.value && !noteError.value) {
      await nextTick()
      identityRef.value?.inputElement?.focus()
    }
  }
}

/**
 * Save a validated draft or delete only after explicit confirmation.
 */
async function save() {
  const draft = fields.value.success ? fields.value.output : undefined

  if (isSaving.value || (!isDeleting.value && !draft)) {
    return
  }

  isSaving.value = true

  try {
    if (
      await updateNote(
        props.target,
        original.value?.revision,
        isDeleting.value ? undefined : draft,
      )
    ) {
      emit('close')
    } else {
      noteError.value = 'notes.conflict'
    }
  } catch {
    noteError.value = 'notes.writeError'
  } finally {
    isSaving.value = false
  }
}

onMounted(() => {
  return load()
})
</script>

<template>
  <Dialog
    @update:open="!$event && !isSaving && emit('close')"
    open
  >
    <DialogContent
      @interact-outside.prevent
      class="max-h-[90dvh] overflow-y-auto text-sm p-5 sm:p-7"
    >
      <div class="grid gap-1.5 min-w-0 pr-6">
        <DialogTitle class="wrap-anywhere leading-snug">{{
          i18n.t('notes.open', [target.author])
        }}</DialogTitle>
        <DialogDescription class="wrap-anywhere">{{
          i18n.t('notes.owner', [target.handle])
        }}</DialogDescription>
      </div>
      <p v-if="isLoading">{{ i18n.t('common.loading') }}</p>
      <form
        @submit.prevent="save"
        v-else-if="noteError !== 'notes.readError'"
        class="grid gap-4 min-w-0"
        autocomplete="off"
      >
        <fieldset
          :disabled="isSaving || isDeleting"
          class="grid gap-4 min-w-0"
        >
          <LabeledField
            v-slot="{ id }"
            :label="i18n.t('notes.identity')"
            class="grid gap-1.5"
            ><Input
              v-model="identity"
              ref="identityRef"
              :maxlength="NOTE_LIMITS.identity"
              :placeholder="i18n.t('notes.identityHint')"
              :id
            />
          </LabeledField>
          <LabeledField
            :label="i18n.t('notes.reason')"
            class="grid gap-1.5"
            ><template #status
              ><span class="text-xs tabular-nums text-muted-foreground"
                >{{ reason.length }} / {{ NOTE_LIMITS.reason }}</span
              ></template
            ><template #default="{ id }"
              ><Textarea
                v-model="reason"
                :maxlength="NOTE_LIMITS.reason"
                :placeholder="i18n.t('notes.reasonHint')"
                :id
                rows="6"
                class="resize-y"
              /> </template
          ></LabeledField>
          <div class="grid gap-2 min-w-0">
            <LabeledField
              v-slot="{ id }"
              :label="i18n.t('notes.groups')"
              class="grid gap-1.5"
              ><Input
                v-model="groupText"
                :aria-invalid="hasInvalidGroups"
                :placeholder="i18n.t('notes.groupsHint')"
                :id
              />
            </LabeledField>
            <p
              v-if="hasInvalidGroups"
              role="alert"
              class="text-destructive"
            >
              {{
                i18n.t('notes.limits', [
                  String(NOTE_LIMITS.groups),
                  String(NOTE_LIMITS.group),
                ])
              }}
            </p>
            <ToggleGroup
              @update:model-value="groupText = $event.join(', ')"
              v-if="groupChoices.length"
              :model-value="groups"
              :aria-label="i18n.t('notes.groups')"
              :disabled="isSaving"
              type="multiple"
              class="max-h-24 gap-1.5 overflow-auto bg-transparent p-1"
              wrap
            >
              <ToggleGroupItem
                v-for="name in groupChoices"
                :key="name.toLowerCase()"
                :value="name"
                class="max-w-full gap-1 rounded-full border px-2 aria-pressed:bg-secondary"
              >
                <Check v-if="groups.includes(name)" /><Plus v-else /><span
                  class="truncate"
                  >{{ name }}</span
                >
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </fieldset>
        <p
          v-if="isDeleting"
          role="alert"
          class="text-destructive wrap-anywhere"
        >
          {{ i18n.t('notes.confirm', [target.author]) }}
        </p>
        <div class="flex items-center gap-2 flex-wrap">
          <Button
            @click="isDeleting = true"
            v-if="original && !isDeleting"
            :disabled="isSaving"
            variant="ghost"
            class="text-destructive"
            size="sm"
            ><Trash2 />{{ i18n.t('notes.delete') }}</Button
          >
          <Button
            @click="isDeleting ? (isDeleting = false) : emit('close')"
            :disabled="isSaving"
            class="ms-auto"
            variant="outline"
            size="sm"
            >{{ i18n.t('common.cancel') }}</Button
          >
          <Button
            v-if="isDeleting"
            :disabled="isSaving"
            variant="destructive"
            size="sm"
            type="submit"
            >{{ i18n.t('notes.delete') }}</Button
          >
          <Button
            v-else
            :disabled="isSaving || !fields.success"
            size="sm"
            type="submit"
            >{{ i18n.t('notes.save') }}</Button
          >
        </div>
      </form>
      <div
        v-if="noteError"
        role="alert"
        class="text-destructive"
      >
        {{ i18n.t(noteError) }}
        <Button
          @click="load"
          v-if="noteError === 'notes.readError'"
          variant="outline"
          size="sm"
          >{{ i18n.t('common.retry') }}</Button
        >
      </div>
    </DialogContent>
  </Dialog>
</template>
