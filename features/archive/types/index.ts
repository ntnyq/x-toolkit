import type { InferOutput } from 'valibot'
import type { ArchiveManifestSchema } from '../utils/archiveExport'
import type { readLocalArchive } from '../utils/sources/localArchive'

export type { ArchiveDB, Database } from './database'

/**
 * Validated read-only archive manifest loaded from disk.
 */
export type Manifest = InferOutput<typeof ArchiveManifestSchema>

/**
 * In-memory package retained by the tab for local previews and saves.
 */
export type LocalData = Awaited<ReturnType<typeof readLocalArchive>>
