import { isXUrl } from '../video/identity'

/**
 * Allow only the normal settings entry and the AI privacy shortcut across hash navigation.
 * @param url - Browser-supplied sender URL.
 * @param optionsUrl - Canonical settings page for this extension.
 * @returns Whether the URL belongs to an authorized settings entry.
 */
export function isOptionsUrl(url: string | undefined, optionsUrl: string) {
  const page = url?.split('#')[0]

  return page === optionsUrl || page === `${optionsUrl}?privacy=1`
}

/**
 * Accepts messages only from this extension's popup or an X/Twitter content script.
 *
 * @param sender - Browser-supplied identity and page information for the message sender.
 * @param sender.id - Extension identifier supplied by the browser.
 * @param sender.url - URL of the sending popup or content-script page.
 * @param sender.tab - Optional metadata for the tab associated with the sender.
 * @param extensionId - Identifier of the running extension.
 * @param popupUrl - Exact extension popup URL allowed to send requests.
 * @returns Whether the sender matches both the extension and an allowed surface.
 */
export function isAllowedSender(
  sender: {
    /**
     * Extension identifier reported by the browser for the message sender.
     */
    id?: string
    /**
     * URL of the sending popup or content-script page.
     */
    url?: string
    /**
     * Browser tab metadata supplied for the sender.
     */
    tab?: unknown
  },
  extensionId: string,
  popupUrl: string,
): boolean {
  return (
    sender.id === extensionId
    && (sender.url === popupUrl || (Boolean(sender.tab) && isXUrl(sender.url)))
  )
}
