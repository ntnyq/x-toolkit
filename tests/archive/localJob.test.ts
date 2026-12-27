import { assert, expect, test, vi } from 'vitest'
import {
  getDateBounds,
  projectPost,
} from '~/features/archive/utils/archiveFilter'
import { runLocalArchiveTask } from '~/features/archive/utils/localJob'
import { readLocalArchive } from '~/features/archive/utils/sources/localArchive'
import { createTask } from '~/features/archive/utils/task'
import { normalizePreferences } from '~/features/preferences/utils/preferences'

const { send, save } = vi.hoisted(() => ({
  send: vi.fn(),
  save: vi.fn(),
}))

vi.mock('~/features/archive/utils/client', () => ({
  sendArchiveRequest: send,
}))
vi.mock('~/utils/download/saveBlob', () => ({
  saveBlob: save,
}))

const account = new File(
  [
    'window.YTD.account.part0 = [{"account":{"accountId":"111","username":"example"}}]',
  ],
  'data/account.js',
)
const photo = {
  id_str: '456',
  type: 'photo',
  media_url_https: 'https://pbs.twimg.com/media/abc.jpg',
}
const video = {
  id_str: '789',
  type: 'video',
  video_info: {
    variants: [
      { url: 'https://video.twimg.com/vid/1280x720/large.mp4', bitrate: 200 },
      { url: 'https://video.twimg.com/vid/640x360/small.mp4', bitrate: 100 },
    ],
  },
}

function tweets(...media: unknown[]) {
  const rows = media.map(item => ({
    tweet: { id_str: '123', extended_entities: { media: [item] } },
  }))

  return new File(
    [`window.YTD.tweets.part0 = ${JSON.stringify(rows)}`],
    'data/tweets.js',
  )
}

test('a later copy of the post cannot inherit an unrelated attachment from the same position', async () => {
  const data = await readLocalArchive([
    account,
    tweets(photo, {
      ...photo,
      media_url_https: 'https://pbs.twimg.com/media/other.jpg',
    }),
    new File(['old'], 'data/tweets_media/123-abc.jpg'),
  ])

  expect(data.posts).toHaveLength(1)
  expect(data.attachments.size).toBe(0)
})

test.each([
  ['highest', true, '1280x720', 'large'],
  ['smallest', true, '640x360', 'small'],
  ['highest', false, '640x360', 'small'],
  ['highest', false, undefined, 'abc'],
] as const)(
  'saves the linked %s rendition (both sizes %s, resolution %s) under the projected filename',
  async (quality, both, resolution, basename) => {
    const data = await readLocalArchive([
      account,
      tweets(resolution ? video : photo),
      new File(['abc'], 'data/tweets_media/123-abc.jpg'),
      new File(['small'], 'data/tweets_media/123-small.mp4'),
      ...(both ? [new File(['large'], 'data/tweets_media/123-large.mp4')] : []),
    ])
    const task = createTask(
      {
        type: 'archive-create',
        source: 'local',
        budget: 5,
        profile: data.profile,
        fingerprint: data.fingerprint,
        options: {
          scope: { mode: 'all' },
          kinds: ['original'],
          formats: ['photo', 'video'],
          skip: true,
          stream: false,
          text: false,
          layout: 'month',
        },
      },
      normalizePreferences({
        quality,
        filenameTemplate: resolution ? '{quality}.mp4' : 'custom.jpg',
      }),
    )
    const [post] = data.posts

    assert(post)
    const {
      outputs: [output],
    } = await projectPost(task, post, getDateBounds(task.options.scope))

    assert(output)
    expect(output.item.actual).toBe(resolution)

    const other = await projectPost(
      {
        ...task,
        settings: {
          ...task.settings,
          quality: quality === 'highest' ? 'smallest' : 'highest',
        },
      },
      post,
      getDateBounds(task.options.scope),
    )

    expect(other.outputs[0]?.item.key !== output.item.key).toBe(both)

    task.scan = 'completed'
    task.download = 'downloading'
    send
      .mockResolvedValueOnce({ items: [{ ...output.item, submission: 'job' }] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ items: [] })
    save.mockClear().mockResolvedValue({ id: 1 })
    await runLocalArchiveTask(task, data, new AbortController().signal)
    expect(save).toHaveBeenCalledTimes(1)
    expect(await save.mock.calls[0]?.[0].text()).toBe(basename)
    expect(save.mock.calls[0]?.[1].filename).toBe(
      output.item.directory + (resolution ? `${resolution}.mp4` : 'custom.jpg'),
    )
  },
)
