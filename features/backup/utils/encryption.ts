import * as v from 'valibot'
import { MAX_BACKUP_BYTES, parseConfig } from './config'
import type { Config } from './config'

/**
 * Authenticate the space identity as additional data.
 */
const EnvelopeSchema = v.strictObject({
  version: v.literal(1),
  space: v.pipe(v.string(), v.uuid()),
  iv: v.string(),
  ciphertext: v.string(),
})

/**
 * Encode bytes without exceeding the argument stack on larger files.
 * @param bytes - Binary data.
 * @returns Standard Base64.
 */
export function encodeBytes(bytes: Uint8Array) {
  return btoa(Array.from(bytes, byte => String.fromCodePoint(byte)).join(''))
}

/**
 * Decode GitHub or envelope data.
 * @param value - Base64 text.
 * @returns Binary bytes.
 */
export function decodeBytes(value: string) {
  return Uint8Array.from(atob(value), char => char.codePointAt(0)!)
}

/**
 * Generate an independent 256-bit recovery secret.
 * @returns Printable key for transfer outside the sync destination.
 */
export function createRecoveryKey() {
  return encodeBytes(crypto.getRandomValues(new Uint8Array(32)))
}

/**
 * Import only full-length recovery keys.
 * @param secret - User-held key.
 * @returns Non-extractable encryption key.
 */
async function importKey(secret: string) {
  const raw = decodeBytes(secret)

  if (raw.length !== 32) {
    throw new Error('key')
  }

  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])
}

/**
 * Seal the entire merged document with a fresh nonce.
 * @param config - Validated data.
 * @param space - Random identity pinned on first sync.
 * @param secret - Recovery key held in the settings page.
 * @returns Uploadable envelope.
 */
export async function encryptConfig(
  config: Config,
  space: string,
  secret: string,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encoder = new TextEncoder()
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(space) },
    await importKey(secret),
    encoder.encode(JSON.stringify(parseConfig(config))),
  )
  const content = JSON.stringify({
    version: 1,
    space,
    iv: encodeBytes(iv),
    ciphertext: encodeBytes(new Uint8Array(data)),
  })

  if (content.length > MAX_BACKUP_BYTES) {
    throw new Error('size')
  }

  return content
}

/**
 * Authenticate before parsing any settings or account IDs.
 * @param content - Remote envelope.
 * @param secret - Recovery key supplied on this device.
 * @returns Space and verified document.
 */
export async function decryptConfig(content: string, secret: string) {
  if (content.length > MAX_BACKUP_BYTES) {
    throw new Error('size')
  }

  const { space, iv, ciphertext } = v.parse(EnvelopeSchema, JSON.parse(content))
  const nonce = decodeBytes(iv)

  if (nonce.length !== 12) {
    throw new Error('nonce')
  }

  const data = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: nonce,
      additionalData: new TextEncoder().encode(space),
    },
    await importKey(secret),
    decodeBytes(ciphertext),
  )

  return {
    space,
    config: parseConfig(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)),
    ),
  }
}
