import { ReplayFormatError } from './errors'

/**
 * Byte length of a standard MPEG-TS packet.
 */
const TS_PACKET_BYTES = 188

/**
 * Rejects incomplete or misaligned transport packets before staging the segment.
 *
 * @param bytes - Downloaded MPEG-TS segment.
 * @throws {ReplayFormatError} When the segment is empty, truncated, or missing a packet sync byte.
 */
export function validateReplayTransportSegment(bytes: Uint8Array) {
  if (bytes.length === 0 || bytes.length % TS_PACKET_BYTES !== 0) {
    throw new ReplayFormatError()
  }

  for (let offset = 0; offset < bytes.length; offset += TS_PACKET_BYTES) {
    // Every MPEG-TS packet starts with the sync byte 0x47.
    if (bytes[offset] !== 0x47) {
      throw new ReplayFormatError()
    }
  }
}
