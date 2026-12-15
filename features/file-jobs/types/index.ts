export type { GifEncoderRequest } from './messages'

/**
 * Conversion phase or frame counts once GIF encoding begins.
 */
export type FileJobProgress =
  | 'fetching'
  | 'saving'
  | 'waiting'
  | { completed: number; total: number }

/**
 * Reports cumulative byte counts after each accepted chunk.
 *
 * @param received - Bytes buffered so far.
 * @param total - Declared bytes, or -1 for a missing or inconsistent length.
 */
export type ByteProgress = (received: number, total: number) => void
