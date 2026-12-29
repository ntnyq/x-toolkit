# Browsing and reading

Turn on **Mark read posts** in **Settings → Browsing and reading**. This feature is off by default. It starts with Home and Lists. You can also select Search, Profiles, Bookmarks and Post details individually.

Use the four switches at the top to enable features independently. Read markers, duplicate filtering and reader mode show their settings when enabled. You can edit reply keyword rules at any time.

If you enable the reader or a filter after X loads the page, reload the page to make previously loaded post details available.

![Read markers, dwell time and page selection](/screenshots/en/reading.webp)

## When a post counts as read

Keep the tab visible and focused with at least half the post in view. For posts taller than the window, half the viewport height is enough. The default dwell time is 1.5 continuous seconds. You can choose 1, 3 or 5 seconds instead. Scrolling past or switching windows interrupts the timer.

The post stays unchanged until it leaves the viewport and returns. Choose a **✓ Read** label, dim the post to 60% opacity until hovered or focused, or collapse it with an **Expand** button.

## Manage records

- [Post action bar](./downloads.md#post-actions) · **Read / unread** is hidden by default. Enable read tracking and show this action to toggle the post’s status on supported pages.
- Use the post menu to mark a post as read or unread. In the floating panel, mark loaded posts as read, temporarily show all posts or clear this account's read marks.
- View counts and clear records per account in settings. Each account keeps up to 50,000 marks for 30 days by default. You can choose 7 or 90 days.
- On first use for each account, existing visits within the retention period seed read marks if browsing history is enabled and running. Clearing marks prevents a second import.
- Only account IDs, post IDs and timestamps are stored locally. [Browsing history](./getting-started.md#browsing-history) is optional. When clearing all visits, you can also remove read marks.

## Filter timeline duplicates

Turn on **Filter timeline duplicates** separately in **Settings → Browsing and reading**. It is off by default. On Home and Lists, the first matching post stays visible. Later matches show a reason and an **Expand** button. Collapsed posts do not count toward read time or browsing history.

- **Same post** and **Repost of the same post** are on by default. If an entry might be a remount of the first post, it stays visible.
- Optionally compare videos, photos or identical text. The complete set of media IDs must match, regardless of order or resolution. Enable both media rules for mixed sets. Reuploads with new IDs are distinct.
- Text must exceed 30 characters after Unicode and whitespace normalization. Quotes are excluded from text and media matching.

**Current timeline** keeps separate records in memory for For You, Following and each list until reload. It keeps up to 10,000 fingerprints for each of the 12 most recently visited timelines. **Browser session** compares across tabs for the same account. Choose **24 hours**, **7 days** or **30 days** to keep fingerprints locally across browser restarts. The filter does not store post text on disk.

## Filter replies by keyword

Turn on **Filter replies by keyword** in **Settings → Browsing and reading**. It is off by default. Filtering applies to verified direct and nested replies loaded on a post detail page. It skips the selected post, your replies, allowed accounts and quoted content. Replies by the selected post’s author are exempt by default. Enter allowed handles separated by spaces.

1. Type or paste one keyword per line. Choose a mode and field, then press Enter or click **Add rules**. You can also select text with the mouse in an eligible reply and confirm the rule in the floating editor.
2. The default checks whether reply text contains the keyword. Other fields include display name, handle (without @) and bio. **Whole word** matches `free` in `free!` but skips `freedom`. Phrases also work, so `free trial` skips `free trials`. **Exact match** compares the entire field.
3. Comparisons normalize Unicode compatibility characters and remove zero-width spaces. They merge consecutive whitespace and ignore case by default. Case sensitivity is configurable per rule. The original text stays intact.

Expand a single reply from its label or use the floating panel to show or collapse all loaded matches. Collapsed replies do not count toward read marks or browsing history.

Disable or remove individual rules, or clear all rules. Local settings are shared across accounts and support 500 rules of up to 128 characters each and 500 allowed accounts. Confirming an import of an exported JSON file replaces rules, allowed accounts and matching options while keeping the current filter switch.

## Reader mode for long posts and threads

Turn on **Reader mode** in **Settings → Browsing and reading**. It is off by default. Look for the book icon in the post action bar of a long-form note, a post over 500 characters, a detected preview or a thread of consecutive replies by one author. You can also open the reader from the post menu. [Post action bar](./downloads.md#post-actions)

- Open any post in a thread to follow direct replies by the same author in both directions. Use Contents to jump to a post or toggle the list. On wide screens, Contents starts open and remembers your last choice on this device. On narrow screens, it always starts closed. Select Other branch to switch paths. Quotes appear separately.
- The reader shows only what X has loaded. Follow the incomplete text link to the original post. When the detail page has a recognized reply expansion button, Load more activates it once. You can also expand replies on X and reopen the reader. New posts also appear while the reader is open, or you can select Scan again. Each post number links to its original.
- Select **Aa** to change the layout. Defaults follow X’s theme and use the system font, 18px text, 1.8 line height, a 720px column and 1em paragraph spacing. Hide dividers, media, timestamps and quotes individually. Open the original post for media without direct playback.
- Copy text copies the active path. Esc dismisses the narrow-screen drawer or settings panel. If neither is open, Esc closes the reader. Read marks and browsing history pause for the underlying timeline. The reader pauses videos in underlying posts, except videos the browser identifies as playing in picture-in-picture mode.

Positions are remembered by default. Reopen the same entry post to restore the loaded branch and scroll percentage. Clear positions per account in settings. Up to 2,000 entries per account are kept locally for 90 days. Private windows and unverified accounts use temporary positions on the current page. Post bodies stay in page memory.

## Post links {#share-links}

[Post action bar](./downloads.md#post-actions) · **Copy link** copies a clean link by default. Use the arrow to choose another format once, or customize the bar to make Markdown, FXTwitter or VXTwitter the default.

Open **More (⋯) → Copy post link as…** on a post, including a text-only post. You can also use the link icon on a media card in the popup or floating panel, or the More menu in browsing history. Choose a row to copy the text shown. If clipboard access fails, copy the selected text manually.

- **Clean link** removes query parameters, fragments and media indexes. For example, `https://x.com/user/status/123/photo/2?s=20` becomes `https://x.com/user/status/123`.
- **Markdown** copies `[@user](https://x.com/user/status/123)`. If the handle is unavailable, the label uses the post ID and the link uses `/i/status/123`.
- **FXTwitter** and **VXTwitter** use `fxtwitter.com` and `vxtwitter.com` respectively. Choose the service each time you want a third-party preview.

X Toolkit builds links locally and writes only the selected format to the clipboard. Copying does not contact FXTwitter or VXTwitter. Opening a third-party link or pasting it into an app that fetches previews can send the post address to that service.

## Share card {#post-card}

Choose **Share card** in the [post action bar](./downloads.md#post-actions) or **More → Share card** in the post menu. This works for text-only posts too. The extension lays out the content locally. The default is one full image with a sea breeze background, 1200 px wide. **Style presets** opens by default with 12 styles. Opening another section collapses the previous one and keeps your settings. Choose a style, adjust the layout or hide author details. Check the text and media for identifying information before sharing. Videos and GIFs use still previews. Unavailable images have placeholders.

For threads, open the post and expand replies. When the reader has loaded consecutive replies from the same author, select a branch and range. You can include one level of quotes. Incomplete posts require confirmation to export the visible portion and carry a label.

Choose **Excerpt** or **Auto split** to limit the aspect ratio. Oversized images require splitting or reducing the width. Copy and PNG download use the displayed page. For multiple pages, use the arrow beside **Download PNG** to save a ZIP. Closing the dialog discards the draft.
