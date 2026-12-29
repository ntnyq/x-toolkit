import * as v from 'valibot'
import { READER_CHOICES } from '../constants'

/**
 * Validate stored preferences independently to retain compatible settings.
 */
export const ReaderSettingsSchema = v.object({
  theme: v.fallback(v.picklist(READER_CHOICES.theme), 'auto'),
  font: v.fallback(v.picklist(READER_CHOICES.font), 'system'),
  size: v.fallback(v.picklist(READER_CHOICES.size), 18),
  height: v.fallback(v.picklist(READER_CHOICES.height), 1.8),
  width: v.fallback(v.picklist(READER_CHOICES.width), 720),
  gap: v.fallback(v.picklist(READER_CHOICES.gap), 1),
  /**
   * Restore the wide outline without opening the narrow drawer.
   */
  sidebarOpen: v.fallback(v.boolean(), true),
  dividers: v.fallback(v.boolean(), true),
  media: v.fallback(v.boolean(), true),
  time: v.fallback(v.boolean(), true),
  quotes: v.fallback(v.boolean(), true),
  remember: v.fallback(v.boolean(), true),
})
