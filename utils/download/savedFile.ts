import * as v from 'valibot'
import { RelativePathSchema } from '~/schemas/archive/model'

/**
 * Retains only the browser's basename and a verified archive-relative path.
 * A save dialog can change either the directory or the file extension.
 */
export function resolveSavedFileInfo(suggested: string, actual?: string) {
  const normalized = actual?.replaceAll('\\', '/')
  const name = normalized?.split('/').at(-1)
  const filename =
    name && name.length <= 256 && /^[^./\\:\p{Cc}][^/\\:\p{Cc}]*$/u.test(name)
      ? name
      : undefined
  const directory = suggested.slice(0, suggested.lastIndexOf('/') + 1)
  const path = filename && directory + filename
  const savedPath =
    path
    && directory
    && (normalized === path || normalized?.endsWith(`/${path}`))
    && filename.split('.').at(-1)?.toLowerCase()
      === suggested.split('.').at(-1)?.toLowerCase()
    && v.is(RelativePathSchema, path)
      ? path
      : undefined

  return {
    filename,
    savedPath,
  }
}
