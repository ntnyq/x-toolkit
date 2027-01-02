import { getCommandAuthor } from './commands'
import type { CommandContext, PaletteResult } from '../types'

/**
 * Find the first visible match without copying or flattening grouped results.
 * @param palette - Current scoped search results.
 * @param id - Stable identifier of the activated row.
 * @returns The matching command, if still available.
 */
export function findVisibleCommand(palette: PaletteResult, id: string) {
  for (const group of palette.groups) {
    const item = group.items.find(command => command.id === id)

    if (item) {
      return item
    }
  }
}

/**
 * Revalidate identities captured when the palette opened before applying an action.
 * @param id - Command whose target is being checked.
 * @param previous - Context presented to the user.
 * @param current - Fresh context read at activation.
 * @returns Whether the palette must close without executing.
 */
export function hasCommandTargetChanged(
  id: string,
  previous: CommandContext,
  current: CommandContext,
) {
  return (
    previous.historyViewer !== current.historyViewer
    || (!!previous.post?.focused
      && previous.post.links.clean !== current.post?.links.clean)
    || ((id.startsWith('author') || id === 'openAuthor')
      && (getCommandAuthor(previous) !== getCommandAuthor(current)
        || previous.bookmarkViewer !== current.bookmarkViewer))
  )
}
