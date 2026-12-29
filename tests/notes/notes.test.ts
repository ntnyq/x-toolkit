import * as v from 'valibot'
import { expect, test } from 'vitest'
import { NOTE_LIMITS } from '~/features/notes/constants'
import {
  filterNotes,
  NoteFieldsSchema,
  NoteTargetSchema,
  parseGroups,
  parseNoteSource,
} from '~/features/notes/utils/model'
import { readNotes, updateNote } from '~/features/notes/utils/storage'
import 'fake-indexeddb/auto'

const target = {
  viewerId: '1',
  handle: 'viewer',
  userId: '2145678901234567890',
  author: 'Alice',
}
const fields = {
  identity: 'Maintainer',
  reason: 'Shared a demo',
  groups: ['Vue', 'Tools'],
}

test('validates the source tab, handle and both numeric account IDs', () => {
  expect(parseNoteSource('#notes/12/Alice_1')).toEqual({
    tabId: 12,
    author: 'alice_1',
  })

  for (const hash of [
    '#notes',
    'https://x.com/a',
    '#notes/-1/a',
    '#notes/4/a/b',
    '#notes/4/a?b',
    '#notes/9007199254740992/b',
  ]) {
    expect(parseNoteSource(hash)).toBeUndefined()
  }

  expect(v.is(NoteTargetSchema, target)).toBe(true)

  for (const invalid of [
    { viewerId: 1 },
    { userId: 1 },
    { author: '@alice' },
    { handle: 'a/b' },
    { reason: 'private' },
  ]) {
    expect(v.is(NoteTargetSchema, { ...target, ...invalid })).toBe(false)
  }
})

test('accepts any single field, trims whitespace and rejects empty or oversized drafts', () => {
  const blank = { identity: ' ', reason: '\t', groups: [] }

  expect(parseGroups(' Vue,vue ，开源、 UI , ,ui')).toEqual([
    'Vue',
    '开源',
    'UI',
  ])

  for (const single of [
    { identity: 'A' },
    { reason: 'B' },
    { groups: ['C'] },
  ]) {
    expect(v.is(NoteFieldsSchema, { ...blank, ...single })).toBe(true)
  }

  for (const invalid of [
    {},
    { groups: [' '] },
    { groups: ['a,b'] },
    { groups: ['g'.repeat(33)] },
    { groups: Array.from({ length: 13 }, (_, i) => String(i)) },
    { reason: 'x'.repeat(NOTE_LIMITS.reason + 1) },
    { identity: 'x'.repeat(NOTE_LIMITS.identity + 1) },
  ]) {
    expect(v.is(NoteFieldsSchema, { ...blank, ...invalid })).toBe(false)
  }
})

test('keeps separate notes across accounts and preserves identity across renames and handle reuse', async () => {
  const other = { ...target, viewerId: '11', handle: 'other' }

  await updateNote(target, undefined, fields)
  await updateNote(other, undefined, { ...fields, identity: 'Other note' })
  const [first] = await readNotes(target.viewerId)

  expect.assert(first)
  await updateNote({ ...target, author: 'newName' }, first.revision, fields)
  await updateNote({ ...target, userId: '2' }, undefined, {
    ...fields,
    groups: [],
  })
  const notes = await readNotes(target.viewerId)

  expect(notes).toHaveLength(2)

  for (const query of ['@NEWNAME', 'maintain', 'a demo', 'tools']) {
    expect(filterNotes(notes, query, 'vue').map(note => note.userId)).toEqual([
      target.userId,
    ])
  }

  expect(filterNotes(notes, '', 'vu')).toHaveLength(0)
  expect(filterNotes(notes, 'Alice', '').map(note => note.userId)).toEqual([
    '2',
  ])
  expect(
    (await readNotes(other.viewerId)).map(note => note.fields.identity),
  ).toEqual(['Other note'])
})

test('serializes concurrent writes and rejects stale saves and deletes', async () => {
  const account = { ...target, viewerId: '3' }

  expect(
    (
      await Promise.all([
        updateNote(account, undefined, fields),
        updateNote(account, undefined, fields),
      ])
    ).sort(),
  ).toEqual([false, true])
  const [first] = await readNotes('3')

  expect.assert(first)
  expect(
    await updateNote(account, first.revision, { ...fields, reason: '  new  ' }),
  ).toBe(true)
  expect(await updateNote(account, first.revision)).toBe(false)
  const [latest] = await readNotes('3')

  expect.assert(latest)
  expect(latest.fields.reason).toBe('new')
  expect(await updateNote(account, latest.revision)).toBe(true)
  expect(await updateNote(account, latest.revision, fields)).toBe(false)
  expect(await readNotes('3')).toEqual([])
})
