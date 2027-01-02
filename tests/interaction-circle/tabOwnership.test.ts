import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { createCircleVisit } from '~/features/interaction-circle/utils/tabOwnership'

const events = fc.constantFrom(
  'bind',
  'verify',
  'authorize',
  'timeout',
  'unreadable',
  'released',
  'mismatch',
  'activate',
  'navigate',
  'removed',
  'confirm',
  'staleConfirm',
  'failed',
  'finished',
  'reuse',
)

test('only the current uninterrupted visit can issue a release', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(
        [],
        ['bind'],
        ['bind', 'verify'],
        ['bind', 'verify', 'authorize'],
        ['bind', 'verify', 'authorize', 'confirm'],
      ),
      fc.array(events, { minLength: 1, maxLength: 120 }),
      (prefix, sequence) => {
        let visit = createCircleVisit()
        let attempt: ReturnType<typeof visit.verify>
        let previous: typeof attempt
        let bound = false
        let refused = false
        let checking = false
        let authorized = false
        let releasing = false

        for (const event of [...prefix, ...sequence]) {
          let expected = false
          let actual = false

          switch (event) {
            case 'reuse':
              visit.revoke()
              previous = attempt
              attempt = undefined
              visit = createCircleVisit()
              bound = refused = checking = authorized = releasing = false
              break
            case 'bind':
              visit.bind()
              bound = true
              break
            case 'verify': {
              const next = visit.verify()
              const allowed = bound && !refused && !checking && !releasing

              actual = !!next
              expected = allowed

              if (next) {
                previous = attempt
                attempt = next
                checking = true
                authorized = false
              }

              break
            }
            case 'authorize':
              attempt?.authorize('document', false)
              authorized = checking && !refused
              break
            case 'released':
              attempt?.authorize('document', true)
              refused ||= checking
              break
            case 'mismatch':
              actual = attempt?.confirm('replacement') ?? false
              refused ||= checking && authorized
              break
            case 'unreadable':
              attempt?.authorize('document', undefined)
              checking = authorized = false
              break
            case 'timeout':
              attempt?.cancel()
              checking = authorized = false
              break
            case 'activate':
            case 'navigate':
            case 'removed':
              visit.revoke()
              refused = true
              break
            case 'confirm': {
              const allowed = checking && authorized && !refused

              actual = attempt?.confirm('document') ?? false
              expected = allowed

              if (allowed) {
                releasing = true
                checking = authorized = false
              }

              break
            }
            case 'staleConfirm':
              actual = previous?.confirm('document') ?? false
              break
            case 'failed':
            case 'finished':
              attempt?.settle(event === 'finished')

              if (releasing) {
                refused ||= event === 'finished'
                releasing = false
              }

              break
          }

          expect(actual).toBe(expected)
          expect(visit.signal.aborted).toBe(refused)
        }
      },
    ),
    { numRuns: 1000 },
  )
})

test('a retry never authorizes a different document after a partial verification', () => {
  fc.assert(
    fc.property(
      fc.uuid(),
      fc.uuid(),
      fc.boolean(),
      (initial, replacement, readable) => {
        const visit = createCircleVisit()

        visit.bind()
        const first = visit.verify()!

        first.authorize(initial, readable ? false : undefined)
        first.cancel()
        const retry = visit.verify()!

        first.authorize(replacement, false)
        retry.authorize(replacement, false)
        expect(first.confirm(initial)).toBe(false)
        expect(retry.confirm(replacement)).toBe(initial === replacement)
        expect(visit.signal.aborted).toBe(initial !== replacement)
      },
    ),
  )
})
