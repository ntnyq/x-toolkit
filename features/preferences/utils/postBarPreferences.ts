import { storage } from '#imports'
import { normalizePostBarPreferences } from '~/schemas/preference/postBar'
import type { PostBarPreferences } from '../types'

/**
 * Preserve the original key so existing layouts require no storage migration.
 */
export const postBarSetting = storage.defineItem<PostBarPreferences>(
  'local:postBar',
  {
    fallback: normalizePostBarPreferences({}),
  },
)
