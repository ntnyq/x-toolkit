import { getSource } from '~/features/browsing-history/utils/viewer'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import { isQuotedContent } from './articleMedia'
import { readShareLinks } from './shareMenu'

/**
 * Retain only the explicitly focused public row while the dialog owns focus.
 * @param target - Page focus before the palette search field mounts.
 * @param isHidden - Whether the active cleanup rules hide the row.
 * @returns A reader that expires when the page or the original post changes.
 */
export function captureFocusedPost(
  target: Element | null,
  isHidden: (row: Element) => boolean,
) {
  const url = location.href
  const source = getSource(url)

  if (
    !target
    || !source
    || source === 'detail'
    || (source === 'other'
      && !/^\/i\/(?:lists\/\d+|bookmarks(?:\/all)?|history)\/?$/.test(
        location.pathname,
      ))
    || target.closest(
      '[hidden], [inert], [aria-hidden="true"], [role="dialog"], [data-testid="DMDrawer"], [data-composer]',
    )
    // X also marks ordinary permalink anchors as links inside the outer post.
    || isQuotedContent(
      target.matches('a[role="link"]') ? target.parentElement : target,
    )
  ) {
    return
  }

  const article =
    target.closest('article')
    ?? (target.matches('[role="link"][data-href]')
      ? target.querySelector(':scope > article:only-of-type')
      : null)

  if (
    !article
    || article.parentElement?.closest('article')
    || isHidden(article)
  ) {
    return
  }

  const original = readShareLinks(article)
  const id = extractPostIdFromUrl(original?.clean)

  if (!original || !id) {
    return
  }

  // X recycles timeline nodes. Never transfer an action to the replacement.
  return () => {
    if (
      location.href !== url
      || !article.isConnected
      || article.closest(
        '[hidden], [role="dialog"], [data-testid="DMDrawer"], [data-composer]',
      )
      || article.parentElement?.closest('article')
      || isQuotedContent(article)
      || isHidden(article)
      || readShareLinks(article)?.clean !== original.clean
    ) {
      return
    }

    return {
      article,
      id,
      links: original,
    }
  }
}
