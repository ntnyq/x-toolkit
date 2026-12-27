import * as v from 'valibot'

/**
 * Keep the legacy media channel out of ad subscription and delivery.
 */
export const AD_CHANNEL = 'x-toolkit:ad-timeline:v3'

/**
 * An opaque subscription ID is scoped to one isolated script on this page.
 */
export const AdSubscriptionSchema = v.strictObject({
  channel: v.literal(AD_CHANNEL),
  type: v.literal('ads-enabled'),
  client: v.pipe(v.string(), v.uuid()),
  enabled: v.boolean(),
})

/**
 * Each extension installs its own media hooks in the main world. Only the
 * first compatible hook should observe ads for the shared document.
 * @returns A subscriber set for the publisher, or undefined for later copies.
 */
export function claimAdPublisher() {
  const key = Symbol.for(AD_CHANNEL)

  if (Object.hasOwn(window, key)) {
    return
  }

  Object.defineProperty(window, key, { value: true })

  return new Set<string>()
}
