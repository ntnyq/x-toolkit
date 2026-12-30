import { parseHTML } from 'linkedom'
import { expect, test, vi } from 'vitest'
import {
  computed,
  effectScope,
  onScopeDispose,
  shallowReactive,
  shallowRef,
} from 'vue'
import { useArchiveTask } from '~/features/archive/composables/useArchiveTask'
import { buildOfflineHeaderHtml } from '~/features/archive/utils/offline'
import { createTask } from '~/features/archive/utils/task'
import { normalizePreferences } from '~/features/preferences/utils/preferences'
import { ARCHIVE_MEDIA_FORMATS } from '~/schemas/archive/model'
import {
  BlobSaveCancelledError,
  BlobSaveError,
} from '~/utils/download/blobSaveErrors'

const { saveBlob, sendArchiveRequest } = vi.hoisted(() => ({
  saveBlob: vi.fn(),
  sendArchiveRequest: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {},
}))
vi.mock('@vueuse/core', () => ({
  useIntervalFn: vi.fn(),
}))
vi.mock('~/utils/download/saveBlob', () => ({
  saveBlob,
}))
vi.mock('~/features/archive/utils/client', () => ({
  sendArchiveRequest,
}))

function createExportTask() {
  const task = createTask(
    {
      type: 'archive-create',
      source: 'page',
      profile: { author: 'example', userId: '123' },
      budget: 1,
      options: {
        scope: { mode: 'all' },
        kinds: ['original'],
        formats: ['photo'],
        text: true,
        stream: false,
        skip: true,
        layout: 'month',
      },
    },
    normalizePreferences({}),
  )

  task.scan = 'completed'
  task.download = 'completed'

  return task
}

function setupExport() {
  for (const [key, value] of Object.entries({
    computed,
    onScopeDispose,
    shallowReactive,
    shallowRef,
  })) {
    vi.stubGlobal(key, value)
  }

  const scope = effectScope()
  const state = scope.run(useArchiveTask)

  expect.assert(state)
  const task = createExportTask()
  const other = createExportTask()

  state.tasks.value = [task, other]
  state.selectedTaskId.value = task.id
  sendArchiveRequest.mockImplementation(async () => ({
    tasks: state.tasks.value,
    total: 0,
  }))
  saveBlob.mockReset().mockResolvedValue({})
  const filenames = () =>
    saveBlob.mock.calls.map(([, options]) => options.filename.split('/').at(-1))

  return {
    state,
    scope,
    task,
    other,
    filenames,
  }
}

test('retries only remaining archive files across interruptions and task switches', async ({
  onTestFinished,
}) => {
  const { state, scope, task, other, filenames } = setupExport()

  onTestFinished(() => scope.stop())
  saveBlob
    .mockResolvedValueOnce({ filename: 'archive (1).json' })
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new BlobSaveError())

  await state.exportArchiveFiles()
  expect(filenames()).toEqual(['archive.json', 'posts.jsonl', 'media.csv'])
  expect(state.error.value).toBe('')
  expect(state.exportFailure.value).toMatchObject({
    saved: { 'archive.json': 'archive (1).json', 'posts.jsonl': 'posts.jsonl' },
    failed: 'media.csv',
    cancelled: false,
    remaining: 3,
  })

  state.selectedTaskId.value = other.id
  expect(state.exportFailure.value).toBeUndefined()
  state.selectedTaskId.value = task.id
  saveBlob
    .mockClear()
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new BlobSaveCancelledError())
  await state.exportArchiveFiles()
  expect(filenames()).toEqual(['media.csv', 'failed.csv'])
  expect(state.exportFailure.value).toMatchObject({
    saved: { 'archive.json': 'archive (1).json', 'media.csv': 'media.csv' },
    failed: 'failed.csv',
    cancelled: true,
    remaining: 2,
  })

  saveBlob.mockClear()
  await state.exportArchiveFiles()
  expect(filenames()).toEqual(['failed.csv', 'index.html'])
  expect(state.exportFailure.value).toBeUndefined()
  saveBlob.mockClear()
  await state.exportArchiveFiles()
  expect(filenames()).toEqual([
    'archive.json',
    'posts.jsonl',
    'media.csv',
    'failed.csv',
    'index.html',
  ])
})

test('a changed task starts a new export after a last-file failure', async ({
  onTestFinished,
}) => {
  const { state, task, scope, filenames } = setupExport()

  onTestFinished(() => scope.stop())

  for (let index = 0; index < 4; index++) {
    saveBlob.mockResolvedValueOnce({})
  }

  saveBlob.mockRejectedValueOnce(new BlobSaveError())
  await state.exportArchiveFiles()
  expect(state.exportFailure.value).toMatchObject({
    failed: 'index.html',
    remaining: 1,
  })

  state.tasks.value = [{ ...task, updated: task.updated + 1 }]
  expect(state.exportFailure.value).toBeUndefined()
  saveBlob.mockClear().mockRejectedValueOnce(new BlobSaveError())
  await state.exportArchiveFiles()
  expect(filenames()).toEqual(['archive.json'])
  expect(state.exportFailure.value).toMatchObject({
    saved: {},
    failed: 'archive.json',
    remaining: 5,
  })
})

test('offline format filters default to all media and offer every archive format', () => {
  const { document } = parseHTML(buildOfflineHeaderHtml(createExportTask()))
  const radios = document.querySelectorAll(
    '[role="radiogroup"] input[type="radio"][name="format"]',
  )

  expect(Array.from(radios, radio => radio.getAttribute('value'))).toEqual([
    '',
    ...ARCHIVE_MEDIA_FORMATS,
  ])
  expect(
    Array.from(radios).filter(radio => radio.hasAttribute('checked')),
  ).toEqual([radios[0]])
})

test('offline archives embed the logo and date filters without external dependencies', () => {
  const { document } = parseHTML(buildOfflineHeaderHtml(createExportTask()))

  expect(document.querySelector('header > svg')).toBeTruthy()
  expect(
    document.querySelector('link, script[src], header img[src]'),
  ).toBeNull()
  expect(document.querySelectorAll('input[type="date"]')).toHaveLength(2)
})
