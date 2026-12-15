import { convertFromBytes, formatByteSize, STORAGE_UNITS } from '@ntnyq/utils'

/**
 * Formats byte counts using binary B, KB, and MB thresholds.
 *
 * @param bytes - Byte count; negative or non-finite values indicate an unknown size.
 * @param unknownLabel - Fallback for an unknown size. Defaults to `Unknown size`.
 * @returns The formatted size or the supplied unknown-size label.
 */
export function formatBytes(
  bytes: number,
  unknownLabel = 'Unknown size',
): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return unknownLabel
  }

  if (bytes < STORAGE_UNITS.KB) {
    return `${bytes} B`
  }

  // Keep large downloads in MB so their sizes remain comparable.
  if (bytes >= STORAGE_UNITS.GB) {
    return `${convertFromBytes(bytes, 'MB').toFixed(1)} MB`
  }

  return formatByteSize(bytes, { digits: 1, omitTrailingZeros: false })
}
