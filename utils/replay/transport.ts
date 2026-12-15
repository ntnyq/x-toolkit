import { ReplayFormatError } from './errors'

/**
 * Byte length of a standard MPEG-TS packet.
 */
const TS_PACKET_BYTES = 188

/**
 * Rejects incomplete or misaligned transport packets before staging the segment.
 * @param bytes - Downloaded MPEG-TS segment.
 * @throws {ReplayFormatError} When no complete transport packet sequence is present.
 */
export function validateReplayTransportSegment(bytes: Uint8Array) {
  if (bytes.length === 0 || bytes.length % TS_PACKET_BYTES !== 0) {
    throw new ReplayFormatError()
  }

  for (let offset = 0; offset < bytes.length; offset += TS_PACKET_BYTES) {
    if (bytes[offset] !== 0x47) {
      throw new ReplayFormatError()
    }
  }
}
