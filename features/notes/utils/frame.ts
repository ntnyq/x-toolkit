import * as v from 'valibot'
import { NOTE_MESSAGES } from '../constants'
import { NoteTargetSchema } from './model'

/**
 * A short-lived capability minted in the isolated world after a trusted click.
 */
export const NoteFrameRequestSchema = v.strictObject({
  type: v.picklist([
    NOTE_MESSAGES.claimNoteFrame,
    NOTE_MESSAGES.closeNoteFrame,
  ]),
  token: v.pipe(v.string(), v.uuid()),
})

/**
 * Only the requesting extension frame receives the public account pair.
 */
export const NoteFrameSessionSchema = v.strictObject({
  target: NoteTargetSchema,
  theme: v.picklist(['light', 'dim', 'dark']),
})
