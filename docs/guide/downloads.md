# Downloads and history

## Post action bar {#post-actions}

The X Toolkit icon marks the start of the bar below X’s own actions. Open **⋯** or **Settings → Post action bar** to show, hide or reorder downloads, [Reader mode](./reading.md) and [Share card](./reading.md#post-card). If all actions are hidden, restore them in settings.

The preview in Settings updates as you change the order, labels, button size or divider. It illustrates a sample post with all optional tools available.

If X’s native action row is missing, the bar switches to a single toolbox icon, preferably to the left of the post’s **⋯**. If Grok appears next to **⋯**, the toolbox sits to the left of Grok. The bar returns when the row reappears. Turn on **Toolbox icon only** to always use this menu. Click the icon to access available actions in your saved order and customize the bar. The toolbox button in the post header stays at 32 × 32 px regardless of the compact button setting.

Use the up and down arrows to reorder actions and the icons to set their visibility. Choose **Post bar**, **More menu only** or **Hidden** for each action. Menu-only actions stay in **⋯** in your chosen order even when there is space.

- [Copy link](./reading.md#share-links) copies a clean link by default. Use the arrow to choose another format once, or customize the bar to make Markdown, FXTwitter or VXTwitter the default.
- With the assistant enabled, [AI translation](./ai.md) and **AI summary** open the corresponding preview. Nothing is sent until you request generation.
- **Read / unread** is hidden by default. Enable read tracking and show this action to toggle the post’s status on supported pages.

Buttons default to 36 px. Turn off compact buttons for 44 px. The divider is on by default. When reply sorting is available, a second divider separates the post bar from the sort menu. Choose **Auto** (default), **Icons and text** or **Icons only**. Auto hides labels from the end as space runs out. Hover over an icon or focus a button with the keyboard for its label. Actions that do not fit move into **⋯**, above **Customize post actions**.

The main button saves all available media in the post at your preferred quality. Use the arrow to pick items or quality. A single photo has no arrow. With **Separate download icon** enabled, click the icon to open the panel or double-click for the highest quality.

## Photos and covers

Save original photos from posts, article covers and inline images. For a video poster, choose **Download cover** in the panel.

Allow access to `pbs.twimg.com` when prompted. Photos and covers then download in the background. If the original is unavailable, the extension tries `4096x4096`, `large`, `medium`, then `small`. **Downloads** shows the size used. Each image is limited to 32 MiB.

## Video quality and GIFs

Compare MP4 and HLS by resolution and bitrate. Choose the highest quality, prefer 1080p or 720p, save space, or select a version manually. Save animations as GIF or MP4.

![Default video quality menu and filename preview](/screenshots/en/downloads.webp)

Manual quality choices apply to both individual and batch downloads. Portrait resolution is measured by the shorter edge. Live replays use a dedicated download tab with its own quality selector.

Choose **Download replay** on a broadcast page or timeline card to save a [supported replay](./troubleshooting.md#replay) as MP4.

## Batch selection

Use **Select media** to mix up to 100 images, MP4 videos, HLS videos and GIFs across posts.

**Page media** shares selections across the page, post, and individual media checkboxes. Opening the panel from a post limits selection to that post until you choose **Show all**. Reduce selections above 100 before downloading.

![Selecting original photos from two posts](/screenshots/en/batch.webp)

## Queue and progress

Run 1–6 transfers at once (default 3). Track progress, cancel or retry tasks, and pause or resume direct MP4 downloads.

Waiting tasks survive background restarts. Paused transfers release a queue slot. Resuming waits for an available slot. Closing the panel does not stop downloads, and lowering concurrency leaves existing transfers running.

While a panel is open, progress is polled once per second. When the total size is unknown, the interface shows downloaded bytes without a percentage.

## History and duplicates

**Downloads** is available from the popup on any tab. Filter by video (MP4 and HLS), image (including covers), or GIF, then narrow the results by author or search text. GIF conversion and HLS processing each use a task tab. Keep those tabs open until saving finishes.

When the download history is empty, choose **View page media** to return to the media tab.

Search by filename, post ID or author. The extension asks before downloading a completed video again.

Photos and covers are matched separately by their original URLs. Converted GIFs and videos are matched separately by media ID, falling back to post ID and position. Confirming a repeat resubmits only the duplicates. Concurrent clicks reuse active or queued tasks.

**Clear finished** removes matching finished records and their duplicate reminders. Saved files, browser history and unfinished tasks are kept. You can also remove individual finished records.

## Filenames and save locations

Filename templates support `{author}`, `{date}`, `{postId}`, `{index}`, and `{quality}`, with instant previews and validation.

`{date}` uses the post's UTC date. Missing authors and dates become `unknown` and `undated`. Use `{sourceAuthor}` and `{sourcePostId}` for the original creator and post ID, falling back to the current post. The file extension follows the saved format, and duplicate filenames receive a numeric suffix from the browser.

For example, `{author}_{postId}_{index}` keeps the post ID in each filename and distinguishes attachments from the same post.

Change the default download folder in your browser's settings. If save-location prompts are enabled, dialogs open one at a time. Cancelling one does not prevent subsequent downloads. Updates preserve saved preferences.
