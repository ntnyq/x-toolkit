import { expect, test } from 'vitest'

test('accepts only bounded local imports without page URLs or source post claims', async () => {
  const v = await import('valibot')
  const { PickerRequestSchema } = await import('~/features/memes/messages')
  const message = { type: 'import-meme', name: 'orbit.png', data: 'iVBORw0K' }

  expect(v.is(PickerRequestSchema, message)).toBe(true)

  for (const extra of [
    { name: '' },
    { data: '***!' },
    { postId: '42' },
    { url: 'https://example.com' },
    { name: 'x'.repeat(256) },
  ]) {
    expect(v.is(PickerRequestSchema, { ...message, ...extra })).toBe(false)
  }
})
