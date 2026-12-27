import { expect, test } from 'vitest'
import { getSiteCode, LOCALES } from '../../constants/languages'
import { readRepositorySource } from '../helpers/source'

test.each(LOCALES)('homepage cards use one short sentence in %s', locale => {
  const code = getSiteCode(locale)
  const { tools } = JSON.parse(
    readRepositorySource(`site/i18n/locales/${code}.json`),
  ) as typeof import('../../site/i18n/locales/en.json')
  // Allow for word spacing and narrower Latin letters at the four-column layout.
  const limit = { en: 68, ja: 32, ko: 40, zh: 32, 'zh-TW': 32 }[code]

  for (const { text } of Object.values(tools)) {
    expect(text).toMatch(/^[^。.!?！？\n]+[。.]$/u)
    expect(Array.from(text).length).toBeLessThanOrEqual(limit)
  }
})
