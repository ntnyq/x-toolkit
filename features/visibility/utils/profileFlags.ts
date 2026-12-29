import type { Signals } from './profile'

/**
 * Label and tone pairs for each explicit account flag.
 */
const FIELDS = [
  {
    key: 'protected',
    yes: ['privatePosts', 'info'],
    no: ['publicPosts', 'success'],
  },
  {
    key: 'sensitive',
    yes: ['flagged', 'warning'],
    no: ['unflagged', 'success'],
  },
  {
    key: 'warning',
    yes: ['hasWarning', 'warning'],
    no: ['noWarning', 'success'],
  },
  {
    key: 'graduated',
    yes: ['passed', 'success'],
    no: ['notPassed', 'warning'],
  },
] as const

/**
 * @param signals - Loaded profile fields, which may be incomplete.
 * @returns Display states in profile order, with unknown flags kept neutral.
 */
export function getProfileFlags(signals?: Signals) {
  return FIELDS.map(({ key, yes, no }) => {
    const flag = signals?.[key]
    const [label, variant] =
      flag === undefined ? (['unknown', 'neutral'] as const) : flag ? yes : no

    return {
      key,
      label: `visibility.${label}` as const,
      variant,
    }
  })
}
