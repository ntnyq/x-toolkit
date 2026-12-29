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
4. Open **Quality / progress**, the floating **Download media** button, or the toolbar popup to choose quality and manage downloads.

Hover over a button or focus it with the keyboard to see what it does. Batch actions show the number of selected items.

Press `Alt + O` to open or close the floating panel. It combines media from posts and X cards, shows thumbnails, duration and the original author, and links back to the source post when available.

Files go to your browser's download folder by default. Enable **Choose a save location for each download** in extension settings to choose a folder each time.

## Command palette {#command-palette}

Press `Alt + K` on X to search the command palette. Change or disable the shortcut in Settings → Keyboard shortcuts. Press Alt with a letter, or Alt + Shift with a letter or digit. Alt + D, E, F, O and Alt + digits are reserved.

The palette shows up to 12 commands by default. Search to see all matches. Post and page actions come first. Quick access fills any remaining slots with history, downloads, bookmarks and settings when available. The footer counts all commands available on this page, including those shown only in search.

Use `Tab` to focus a timeline post or one of its buttons, then press `Alt + K`. Check the handle or post ID in the group heading. You can open the original post or search for “author” to open the author’s profile. The palette skips embedded quotes and never selects a post based on its position on screen.

On a post detail page, copy the main post’s text or link. Search for “copy” to choose Markdown, FXTwitter or VXTwitter. Depending on the post and your settings, you can open reader mode, create a share card, translate the post or summarize the conversation with AI, download the post’s media, mark it read or unread, and show or collapse filtered replies. You can also open download history and pause or resume interface cleanup and browsing history recording.

On a post detail page, search for “post ID” to copy the main post’s numeric ID. On a profile or when the main author is known, search for “author” or type their @handle to copy the handle or profile link, search their posts on X, or filter your browsing history, downloads and local bookmarks by author. Browsing history must be enabled for the current account. Private windows omit history and bookmark commands.

Enable player enhancements and focus a video before opening the palette. It also selects the only visible video or the only one playing. Toggle picture-in-picture, save a frame, download the video or cover, or cycle to the next speed for this video. A main post containing just one video has one download command.

Hover over a post photo or focus its link to save it as a meme outside private windows. With AI configured and one public reply editor available, open the AI reply assistant. Generation starts only on request. Search for “project” to open the website, visit GitHub or report an issue.

With read tracking enabled, mark all posts loaded on the current page as read or temporarily show all posts and restore your display rules. When ad hiding is active, show ads for five minutes, restore hiding early or view ad statistics. Signed-in users can open their following list and activity log.

Search for “appearance” to use light, dark, system or X colors. By default the extension matches X on the site and the system on standalone pages. This local preference affects only extension surfaces.

Turn on frequency sorting in Keyboard shortcuts to put frequently used commands first within each group. Frequency sorting is off by default. When enabled, the extension stores only command IDs and usage counts locally for ranking, shared across X accounts in this browser profile. Private windows skip ranking and counting. Search relevance takes priority. Turning it off stops counting and restores the default order while retaining existing counts.

Open a profile to check visibility, edit a private note when signed in, or start an archive. Captured media and browsing history appear when available. History requires enabling it for the current account. Search for settings to jump to a section, or open bookmarks, help or the changelog.

Use ↑ and ↓ to select, Enter to run and Esc to close. The shortcut skips text fields and IME composition. Chinese interfaces also accept full or abbreviated pinyin.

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

## Interface preview

![Welcome page with downloads, browsing history and profile archives](/screenshots/en/welcome.webp)

## Support the project {#support}

Choose Support the project in the toolbar popup or open Settings → About. Support is optional. All local features remain free.

The settings header and current release notes also link to About. In the command palette, search for “Patreon”. If the popup is too narrow for “Sponsor”, use Settings → About.

![Support the project](/support/en.png)

On Patreon, choose a one-time digital purchase or a monthly membership that renews automatically. Shop items are sold separately. Check your total before paying. Cancel on Patreon, even if you remove the extension.

[chrome-store]: https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep
[firefox-store]: https://addons.mozilla.org/firefox/addon/x-toolkit-ntnyq/
