import { expect, test } from 'vitest'
import { resolvePostBarLayout } from '../../features/preferences/utils/postBarLayout'

const download = { icons: 72, labels: 143 }
const reader = { icons: 36, labels: 107 }

test('auto keeps labels in priority order until the icon targets need the space', () => {
  const widths = [download, reader]

  for (const [available, visible, labelled] of [
    [250, 2, 2],
    [249, 2, 1],
    [179, 2, 1],
    [178, 2, 0],
    [108, 2, 0],
    [107, 1, 0],
    [71, 0, 0],
  ] as const) {
    expect(resolvePostBarLayout(widths, available, 'auto')).toEqual({
      visible,
      labelled,
    })
  }
})

test('overflow keeps the download and arrow together and honors reordered actions', () => {
  expect(resolvePostBarLayout([reader, download], 71, 'icons')).toEqual({
    visible: 1,
    labelled: 0,
  })
  expect(resolvePostBarLayout([reader, download], 249, 'labels')).toEqual({
    visible: 1,
    labelled: 1,
  })
  expect(resolvePostBarLayout([download, reader], 142, 'labels')).toEqual({
    visible: 0,
    labelled: 0,
  })
  expect(resolvePostBarLayout([download, reader], 500, 'icons')).toEqual({
    visible: 2,
    labelled: 0,
  })
})
