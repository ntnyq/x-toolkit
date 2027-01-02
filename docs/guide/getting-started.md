# Getting started

## Install the extension

- [**Install from the Chrome Web Store**][chrome-store] · Chrome, Edge, and other Chromium browsers (111+)
- [**Install from Firefox Add-ons**][firefox-store] · Firefox 140+ on desktop, 142+ on Android

After installing or updating, **reload any open X pages**.

For an unpacked installation, follow the [build instructions](../development/local.md#build).

## Save your first file

[Post action bar](./downloads.md#post-actions)

1. Open a post and wait for its images or video to load.
2. Click **Download original** for a photo or **Download video** for a video.
3. For a batch, open **Select media**, check the items, and choose **Download selected**.
4. Open **Quality / progress**, the floating **X Toolkit** button, or the toolbar popup to choose quality and manage downloads.

Hover over a button or focus it with the keyboard to see what it does. Batch actions show the number of selected items.

Press `Alt + O` to open or close the floating panel. It combines media from posts and X cards, shows thumbnails, duration and the original author, and links back to the source post when available.

Files go to your browser's download folder by default. Enable **Choose a save location for each download** in extension settings to choose a folder each time.

## Command palette {#command-palette}

Press `Alt + K` on X to search the command palette. Change or disable the shortcut in Settings → Keyboard shortcuts. Press Alt with a letter, or Alt + Shift with a letter or digit. Alt + D, E, F, O and Alt + digits are reserved.

Assign individual commands in Settings → Keyboard shortcuts → Command shortcuts to run them directly on X. Commands start unassigned. Search for a command or select **Assigned**, then focus its field and press a combination. For example, assign `Alt + B` to open the bookmark library. Press Backspace or Delete, or click × to clear it. Reserved keys, the palette trigger and other assignments cannot be reused. Shortcuts skip text fields, IME composition, an open palette and unavailable actions. Disabling the palette also disables command shortcuts while keeping their assignments.

Select a category or type @Authors, >Settings or #Media to narrow results. When a category has focus, use the left and right arrow keys to move and Space to select or clear it. The palette shows matching keywords, pinyin in Chinese interfaces and spelling suggestions. Add a space before your search terms, as in `@Authors copy`. Select the same category again to remove the filter and keep your terms. When no regular results match, English words and Chinese pinyin queries of 4–48 letters allow one missing, extra or incorrect letter or a swap of adjacent letters. For example, `downlaod` matches `download`.

Select a command and press `F2` or click its keyboard icon. Press a combination to save, Backspace or Delete to clear, or Esc to cancel and return to your search. If the combination is taken, use **Go to binding** to inspect its owner. The original assignment stays in place. In Shortcuts, filter by posts, media, authors, page, tools or settings and search within a category. Pinned commands keep their manual order.

Right-click a command or press `Shift + F10` to pin, hide or edit shortcuts and search aliases. Press Ctrl or Cmd with Enter to keep the palette open after copying, marking posts as read or toggling settings. You can also open the menu with ⋯. Use the arrow keys to move, Enter to select and Esc to return. Enter up to five comma-separated aliases per command, each up to 32 characters. Avoid category prefixes at the start. Both directions of a toggle share aliases. Save an empty field to clear them. The footer identifies commands that can keep the palette open.

In Keyboard shortcuts, export a JSON backup of the command palette and review changes and conflicts before restoring it. The backup includes the palette switch, shortcuts, pin order, hidden commands and aliases. Usage counts and recent history stay unchanged. Fix duplicate or reserved keys before importing. Review any reassignments and select **Confirm replacement**. If another tab edits your settings after the preview, import the file again. Changes from open tabs are saved in sequence. Screen readers can identify the active command and pin changes. High contrast mode outlines the current selection.

Search explains why commands are unavailable. If nothing matches, try a suggestion, browse all available commands or manage hidden commands.

Paired actions such as pause and resume share a pin, usage count and shortcut. If you previously assigned two shortcuts, each keeps its direction. Clear one to use the other for both. The palette shows the running command and blocks duplicate execution. If it fails, follow the guidance and select Retry to check the target again before running the command.

Recent commands is off by default. When enabled, it stores only the last five distinct successful command IDs locally, shared by X accounts in this browser profile. Private windows skip this list. Turning it off stops recording and hides the list. Clear it separately from usage counts.

In Keyboard shortcuts, expand Command usage to view totals or reset both global and context counts. Pins and shortcuts stay intact. Recent commands appear below pins without duplicates or unavailable actions. Search keeps its usual ranking. The palette shows the current and next playback speeds, history recording status and interface cleanup status.

Click the pin at the end of a row or press `Shift + Enter` to pin or unpin a command. Search shows matching and available command counts. Pinned actions identify the target post or account.

In Settings → Shortcuts → Command shortcuts, use the pin and eye icons in All. In Pinned, drag the handle or focus it and press ↑ or ↓. Reset order puts the newest pins first. Hidden commands disappear from the palette, search and counts. Their shortcuts and pin positions are preserved. Use Hidden to show them again.

Pinning or unpinning keeps the same command selected while it remains visible. Moving the pointer out of the panel also preserves the selection. A brief confirmation appears after copying, marking posts as read or changing appearance.

Clear the search to see all available pins, newest first, even if you pin more than 12. Post and page actions fill the list up to 12 rows. Search keeps the original groups and puts pins first within a group when relevance is equal. Quick access fills any remaining slots with history, downloads, bookmarks and settings when available. The footer counts all commands available on this page, including those shown only in search.

Use `Tab` to focus a timeline post or one of its buttons, then press `Alt + K`. Check the handle or post ID in the group heading. You can open the original post or search for “author” to open the author’s profile. The palette skips embedded quotes and never selects a post based on its position on screen.

On a post detail page, copy the main post’s text or link. Search for “copy” to choose Markdown, FXTwitter or VXTwitter. Depending on the post and your settings, you can open reader mode, create a share card, translate the post or summarize the conversation with AI, download the post’s media, mark it read or unread, and show or collapse filtered replies. You can also open download history and pause or resume interface cleanup and browsing history recording.

On a post detail page, search for “post ID” to copy the main post’s numeric ID. On a profile or when the main author is known, search for “author” or type their @handle to copy the handle or profile link, search their posts on X, or filter your browsing history, downloads and local bookmarks by author. Browsing history must be enabled for the current account. Private windows omit history and bookmark commands.

Enable player enhancements and focus a video before opening the palette. It also selects the only visible video or the only one playing. Toggle picture-in-picture, save a frame, download the video or cover, or cycle to the next speed for this video. A main post containing just one video has one download command.

With AI configured and one public reply editor available, open the AI reply assistant. Generation starts only on request. Search for “project” to open the website, visit GitHub or report an issue.

With read tracking enabled, mark all posts loaded on the current page as read or temporarily show all posts and restore your display rules. When ad hiding is active, show ads for five minutes, restore hiding early or view ad statistics. Signed-in users can open their following list and activity log.

Search for “appearance” to use light, dark, system or X colors. By default the extension matches X on the site and the system on standalone pages. This local preference affects only extension surfaces.

Enable frequency sorting in Keyboard shortcuts to rank commands within each group by usage in the current context. Overall usage breaks ties. Frequency sorting is off by default. When enabled, the extension stores command IDs, fixed context categories (player, focused post, post detail, profile or other) and usage counts locally for ranking. These counts exclude URLs, usernames and search terms. Counts are shared across X accounts in this browser profile. Private windows skip ranking and counting. Search relevance takes priority. Turning it off stops counting and restores the default order while retaining existing counts.

Open a profile to check visibility, edit a private note when signed in, or start an archive. Captured media and browsing history appear when available. History requires enabling it for the current account. Search for settings to jump to a section, or open bookmarks, help or the changelog.

Use ↑ and ↓ to select, Enter to run and Esc to close. The shortcut skips text fields and IME composition. Chinese interfaces also accept full or abbreviated pinyin.

Search by alias such as “hotkey” or combine keywords with spaces. On a profile, combine `downloads` with the current @handle to find that author’s downloads. In Chinese, try `账号kjx` or `xianliu` for account visibility.

## Interaction Circle {#interaction-circle}

In the toolbar popup, open **Interaction Circle** and select your signed-in X account. **Update interactions** reads replies, mentions, posts, reposts and notifications in a background tab. Notifications may be marked as read. Stop at any time to keep completed batches. Expand source coverage to review dates and stop reasons. X may return partial results. Likes are excluded.

Each scan uses one background tab for all five sources and up to five profiles with missing avatars. If you switch to that tab, the extension keeps the batches already read, stops reading the current page and opens a new background tab only for remaining tasks. Reloading or navigating away also stops the extension from using that tab. Close unneeded tabs manually.

During a scan, the page shows progress for each source. The ranking and preview appear when the scan finishes or stops.

If progress updates stop, select **Refresh accounts** to reconnect. **Stop** remains available for the last confirmed scan. Preset dates roll over at local midnight.

The default is the last 7 local calendar days including today. Choose today, 30 days or custom dates, then filter by direction and type. The center is your account. Higher counts appear closer to it. Select a portrait or ranking entry to exclude a member. The image shows up to 200 peers by default (50–1,000). **Load avatars** requests optional image access. Missing portraits use initials or a question mark. Download a white (default), dark or transparent PNG at 1024, 2048 (default) or 4096 px. Account, dates and totals are optional.

On request, a background tab reads X activity and may mark notifications as read. Interaction IDs, post IDs, times, direction, type, public handles, avatar URLs and scan progress stay in local IndexedDB per account for 90 days. Clear records under source coverage. With optional access, the page fetches avatars from pbs.twimg.com without credentials or redirects. PNG files are generated locally. Each scan may visit up to five X profiles to find missing avatar URLs.

## Find a post you've viewed {#browsing-history}

Browsing history is off by default. In **Settings → Browsing history**, enable it for the X account you want to use. New visits are stored in this browser, separately for each account.

Click the clock icon to find a post by author or date and reopen it on X. You can also [choose how long to keep your history](./permissions.md#local-records).

![Browsing history with author, date and media filters](/screenshots/en/history.webp)

## Next steps

- [Choose video quality, save covers or download a batch](./downloads.md).
- [Archive posts from a profile](./archives.md) and browse them offline.
- [Private notes](./notes.md) — Record who people are, why you follow them and their groups.
- [Read long posts and threads, mark read posts, filter timeline duplicates and filter replies by keyword](./reading.md).
- [Post links](./reading.md#share-links).
- [Share card](./reading.md#post-card).
- [See player shortcuts](./player.md#shortcuts).
- [Customize the layout](./cleanup.md).
- [Change the color theme](../themes.md) or move the floating button by dragging it.
- [Troubleshoot missing media and interrupted downloads](./troubleshooting.md).

## Language and updates

Open **Settings → Appearance → Interface language** to choose English, Simplified Chinese, Traditional Chinese, Japanese or Korean. **Automatic** follows your browser language.

![Interface language menu in dark mode](/screenshots/en/language.webp)

Version updates open the bundled changelog in a new tab. You can also open it from **Settings → About → View changelog**. Release notes follow the extension language and are available offline.

If Settings stops loading, select **Reload page** to reopen the current section. If the saved language takes longer to load, Settings briefly uses the browser language.

## Interface preview

![Welcome page with downloads, browsing history and profile archives](/screenshots/en/welcome.webp)

## Support the project {#support}

Select the heart icon in the toolbar popup or open Settings → About. Support is optional. All local features remain free. Support links are on by default. Turn off “Show support links elsewhere in the extension” at the bottom of the support card in Settings → About to keep only the card.

The settings header and current release notes also link to About. In the command palette, search for “Patreon”.

![Support the project](/support/en.png)

On Patreon, choose a one-time digital purchase or a monthly membership that renews automatically. Shop items are sold separately. Check your total before paying. Cancel on Patreon, even if you remove the extension.

[chrome-store]: https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep
[firefox-store]: https://addons.mozilla.org/firefox/addon/x-toolkit-ntnyq/
