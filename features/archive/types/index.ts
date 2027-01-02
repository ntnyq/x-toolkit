import type { InferOutput } from 'valibot'
import type { createDownloadManager } from '~/entrypoints/background/downloadManager'
import type { ArchiveManifestSchema } from '../utils/archiveExport'
import type { projectPost } from '../utils/archiveFilter'
import type { readLocalArchive } from '../utils/sources/localArchive'

export type { ArchiveDatabase, ArchiveDatabaseSchema } from './database'

/**
 * Validated read-only archive manifest loaded from disk.
 */
export type ArchiveManifest = InferOutput<typeof ArchiveManifestSchema>

/**
 * In-memory package retained by the tab for local previews and saves.
 */
export type LocalArchiveData = Awaited<ReturnType<typeof readLocalArchive>>

/**
 * Save receipts for one interrupted export, scoped to a task revision.
 */
export interface ArchiveExportFailure {
  cancelled: boolean
  failed: string
  /**
   * Includes the interrupted file and all files not yet attempted.
   */
  remaining: number
  /**
   * Suggested basenames mapped to the names reported by the browser.
   */
  saved: Record<string, string>
  updated: number
}

/**
 * Media rows selected from one post before session or database storage.
 */
export type ArchiveOutputs = Awaited<ReturnType<typeof projectPost>>['outputs']

/**
 * Download manager operations used to reconcile and control archive submissions.
 */
export type ArchiveQueue = Pick<
  ReturnType<typeof createDownloadManager>,
  | 'acknowledgeArchiveSubmissions'
  | 'controlArchive'
  | 'enqueueArchive'
  | 'getArchiveSnapshot'
>
