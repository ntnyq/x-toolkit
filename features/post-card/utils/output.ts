import { saveAsAsync } from 'tinysaver'
import { buildFilename, createArchive } from './export'
import { drawCard } from './render'
import type { CardLayout, Images, Settings } from '../types'

/**
 * Preview data needed by a single export operation.
 */
interface CardOutput {
  /**
   * Encoded active page.
   */
  png: Blob
  /**
   * Zero-based page position.
   */
  current: number
  /**
   * Total number of exportable pages.
   */
  count: number
  /**
   * Layout used to render the preview.
   */
  plan: CardLayout
  /**
   * Current drawing settings.
   */
  options: Settings
  /**
   * Decoded images owned by the active dialog.
   */
  images: Images
  /**
   * Invalidated on preview changes or disposal.
   */
  signal: AbortSignal
}

/**
 * Deliver the current preview or draw all pages from the same layout revision.
 * @param action - Output selected in the dialog.
 * @param output - Snapshot of the preview and abort signal for this export.
 */
export async function writeCardOutput(
  action: 'copy' | 'save' | 'zip',
  output: CardOutput,
) {
  const { png, current, count, plan, options, images, signal } = output

  if (action === 'copy') {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
  } else if (action === 'save') {
    await saveAsAsync(png, buildFilename(current, count))
  } else {
    const archive = await createArchive(
      count,
      (target, index) => drawCard(target, plan, index, options, images),
      signal,
    )

    signal.throwIfAborted()
    await saveAsAsync(archive, 'post-cards.zip')
  }
}
