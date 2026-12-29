import { expect, test } from 'vitest'
import { getProfileFlags } from '../../features/visibility/utils/profileFlags'

test('missing profile flags stay neutral even when posts have been loaded', () => {
  const flags = getProfileFlags({ samples: [{ id: '1', sensitive: true }] })

  expect(flags).toHaveLength(4)

  for (const flag of flags) {
    expect(flag).toMatchObject({
      label: 'visibility.unknown',
      variant: 'neutral',
    })
  }
})

test('graduated access has the opposite polarity from profile warnings', () => {
  const flags = getProfileFlags({
    samples: [],
    protected: true,
    sensitive: false,
    warning: true,
    graduated: true,
  })

  expect(flags.map(({ label, variant }) => [label, variant])).toEqual([
    ['visibility.privatePosts', 'info'],
    ['visibility.unflagged', 'success'],
    ['visibility.hasWarning', 'warning'],
    ['visibility.passed', 'success'],
  ])
  expect(getProfileFlags({ samples: [], graduated: false })).toContainEqual({
    key: 'graduated',
    label: 'visibility.notPassed',
    variant: 'warning',
  })
})
