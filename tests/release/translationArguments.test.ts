import { expectTypeOf, test } from 'vitest'
import type { i18n } from '#i18n'
import type { TranslationArguments } from '../../locales/arguments'

test('translation calls validate keys and their exact placeholder contracts', () => {
  const translate: typeof i18n.t = () => ''

  expectTypeOf(translate('about.author')).toEqualTypeOf<string>()
  translate('archive.matched', [1, '2'])
  translate('videoTitle.missingSeries', {
    series: 'A',
  })
  // @ts-expect-error Unknown translation key.
  translate('about.unknownKey')
  // @ts-expect-error This message takes no arguments.
  translate('about.author', [1])
  // @ts-expect-error Two positional values are required.
  translate('archive.matched', [1])
  // @ts-expect-error The series placeholder is required.
  translate('videoTitle.missingSeries', { other: 1 })
  const key = 'about.author' as 'about.author' | 'archive.matched'

  // @ts-expect-error A union with incompatible arguments must be narrowed.
  translate(key)
})

test('plural counts can supply the first placeholder alongside named values', () => {
  type Plural = { plural: true; substitutions: 1 }
  type Named = Plural & { namedSubstitutions: ['title'] }
  type Value = string | number
  expectTypeOf<TranslationArguments<Plural>>().toEqualTypeOf<
    [number, [Value]?]
  >()
  expectTypeOf<TranslationArguments<Named>>().toEqualTypeOf<
    [number, { title: Value }] | [number, [Value], { title: Value }]
  >()
})
