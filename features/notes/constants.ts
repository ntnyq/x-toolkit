/**
 * Shared limits for form controls and stored values.
 */
export const NOTE_LIMITS = { group: 32, groups: 12, identity: 80, reason: 2000 }

/**
 * Shared note message identifiers for senders and receivers.
 */
export const NOTE_MESSAGES = {
  /**
   * Claim a note editor frame.
   */
  claimNoteFrame: 'claim-note-frame',
  /**
   * Close a note editor frame.
   */
  closeNoteFrame: 'close-note-frame',
  /**
   * Identify the target of a note.
   */
  getNoteTarget: 'get-note-target',
  /**
   * Open a note for an account.
   */
  openProfileNote: 'open-profile-note',
} as const
