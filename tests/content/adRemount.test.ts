import { parseHTML } from 'linkedom'
import { expect, test, vi } from 'vitest'
import { createAdReview } from '~/entrypoints/content/cleanup/adReview'
import {
  getAdEvidence,
  getAdPostId,
} from '~/entrypoints/content/cleanup/promoted'

const menu =
  '<a href="/brand">Ad</a><button data-slot="xds-menu-trigger" aria-haspopup="menu"><svg><use href="#icon-more-dots-hor"></use></svg></button>'
const card =
  '<div id="post-attachments"><div><a href="https://bit.ly/Abc123?twclid=sample" target="_blank"><div>Ad from example.org</div></a></div></div>'

function makeRow(content: string) {
  const { document } = parseHTML(
    `<html><body><ul><li data-index="1"><div role="article" data-href="/brand/status/123"><article>${content}</article></div></li></ul></body></html>`,
  )

  return document.querySelector('li')!
}

test('only labeled Bitly campaign attachments qualify as short-link ads', () => {
  expect(getAdEvidence(makeRow(card))).toBe('link')

  for (const html of [
    card.replace('bit.ly', 'bit.ly.example.net'),
    card.replace('twclid', 'ref'),
    card.replace('Ad from', 'Visit'),
    card.replace('Abc123', ''),
    card.replace('post-attachments', 'post-text'),
  ]) {
    expect(getAdEvidence(makeRow(html))).toBe(false)
  }
})

test('a quote preserves the outer ad ID but cannot supply its disclosure', () => {
  const quote = `<div role="article" data-href="/brand/status/456"><article>${menu}${card}</article></div>`
  const row = makeRow(menu + quote)

  expect(getAdEvidence(row)).toBe('link')
  expect(getAdPostId(row)).toBe('123')
  expect(getAdEvidence(makeRow(quote))).toBe(false)
  expect(getAdEvidence(makeRow(card + quote))).toBe('link')
  row.append(row.ownerDocument.createElement('article'))
  expect(getAdPostId(row)).toBeUndefined()
  expect(getAdEvidence(row)).toBe(false)
})

test('remounted home ads stay hidden and report once per outer post ID', () => {
  const report = vi.fn()
  const review = createAdReview(report)
  const row = makeRow(card)

  for (const item of [row, row, makeRow(menu)]) {
    const hidden = new Set<Element>()

    review.reconcile(new Map([[item, 'home:link']]), hidden, false)
    expect(hidden.has(item)).toBe(true)
  }

  expect(report.mock.calls).toEqual([[['home:link']]])
})
