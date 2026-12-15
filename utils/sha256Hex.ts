/**
 * Hashes a UTF-8 string.
 *
 * @param value - Text to hash.
 * @returns The SHA-256 digest as lowercase hexadecimal.
 */
export async function sha256Hex(value: string) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  )

  return Array.from(new Uint8Array(hash), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}
