<p align="center">
  <img src="./assets/images/toolkit.svg" width="80" height="80" alt="X Toolkit icon" />
</p>

<h1 align="center">X Toolkit</h1>

<p align="center">
  English | <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep"><img src="https://img.shields.io/chrome-web-store/v/jpialchpmmppdegagfhibhmpfaocjiep?label=Chrome%20Web%20Store" alt="Chrome Web Store version" /></a>
  <a href="https://github.com/ntnyq/x-toolkit/releases"><img src="https://img.shields.io/github/v/release/ntnyq/x-toolkit" alt="GitHub Release" /></a>
  <a href="https://github.com/ntnyq/x-toolkit/actions/workflows/ci.yml"><img src="https://github.com/ntnyq/x-toolkit/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/ntnyq/x-toolkit" alt="MIT license" /></a>
</p>

<p align="center">
  Save original images, videos, GIFs, and live replays from X / Twitter. Choose video quality, download in batches, and manage your queue.
</p>

## 📦 Install

[**Install from the Chrome Web Store**][chrome-store] · Chrome, Edge, and other Chromium browsers (111+)

After installing or updating, **reload any open X pages**.

Version updates open the bundled changelog in a new tab. You can also open it from **Settings → Changelog → View changelog**. Release notes follow your browser language and are available offline.

## ✨ Features

- **Download where you browse** — use the button on a post, the floating panel, or the toolbar popup. Press `Alt + O` to toggle the page panel.
- **Save original images** — download photos, article covers and inline images. Use **Download cover** to save a video poster separately.
- **Inspect media** — preview thumbnails, video duration and the original author. The panel merges media from posts and X cards, and links to the source post when available.
- **Save live replays** — use **Download replay** on a broadcast page or timeline card to save a supported replay as MP4.
- **Choose your quality** — compare MP4 and HLS by resolution and bitrate in one menu. Choose the highest quality, prefer 1080p or 720p, save space, or select a version manually. Save animations as GIF or MP4.
- **Download in batches** — mix up to 100 images, MP4 videos, HLS videos and GIFs across posts.
- **Manage your queue** — run 1–6 transfers at once (default 3). Track progress, cancel or retry tasks, and pause or resume direct MP4 downloads.
- **Find past downloads** — search by filename, post ID, or author, filter by author, and get a reminder before downloading completed videos again.
- **Make it yours** — customize filename templates, save-location prompts, appearance, and the floating button's position. The interface follows your browser's language and supports English, Simplified Chinese, Traditional Chinese, Japanese, and Korean.

## Profile archives

1. Open a profile, its Media tab or its Replies tab on X. Once posts load, click the archive icon in the floating panel or popup. Verify the account, then choose post types, dates, media and folders. Defaults include photos, videos and GIFs from original posts. Select text, covers and replays separately.
2. Start **Page capture** and use **Return to collection tab** to scroll the original tab manually. The extension collects identifiable posts already loaded and continues as you browse. Coverage depends on what X shows in that tab. Closing the source or switching profiles pauses collection. Open the archive from the same profile to resume. Latest N is resolved after collection, and date ranges include the entire last day in your chosen time zone.
3. Use the square icon to finish collection. Review thumbnails in grid or list view. **Select page** applies to the current filtered page. The download icon shows the selected count across all pages. Click it to start saving, or opt into saving during collection. Online archives share the normal queue in batches of up to 50, with up to 100 outstanding archive items. Keep the relevant post or replay visible for HLS verification and grant access when prompted.
4. Hover over an icon or focus it with Tab to see its action. Retrying one item immediately submits only that item. Under **My archives**, check progress, revisit expired sources and verify files before confirming another download. **Since last archive** reuses filters and skips confirmed matching files for the same account by default. Clearing regular download history preserves the archive index. Removing a task or clearing account history keeps your downloaded files.

**Optional sources and export**

- **X API** uses your own [OAuth 2.0 app-only Bearer Token](https://docs.x.com/fundamentals/authentication/guides/v2-authentication-mapping) and optional access to `api.x.com`. Explicitly select a timeline or full-history search and a request budget to enable automatic pagination. The timeline covers up to 3,200 recent posts. Full-history search uses time windows and requires eligible access. X may bill your developer account per resource read. A request limit does not cap charges. Resume after the displayed rate reset or provide credentials again after a background restart. Clearing access stops API collection, clears in-memory credentials and removes the optional permission. Revoke tokens in the X developer console.
- **Your X data archive** accepts a ZIP or extracted folder containing `data/account.js`, `data/tweets.js` and `data/tweets_media/`. Keep the page open during import and saving. Select the same package again to resume. Import reads posts, matching long notes and linked attachments only. Limits are 64 MiB per post data file, 256 MiB total metadata, 512 MiB per attachment, 32 GiB of eligible entries and 150,000 files inspected. Attachments retain their format. Missing files are listed separately.
- **Export manifest and offline index** creates `archive.json`, `posts.jsonl`, `media.csv`, `failed.csv` and `index.html` under `X-Toolkit/account/manifests/task-id/`. Post text is opt-in. Keep the folder structure to browse offline by date or type. Changing names or save locations may break relative links. Opening an existing manifest provides a read-only view without scheduling downloads.

## 🚀 Quick Start

1. Open a post and wait for its images or video to load.
2. Click **Download original** for a photo or **Download** for a video.
3. For a batch, open **Select media**, check the items, and choose **Download selected**.
4. Open **Quality / progress**, the floating **Download media** button, or the toolbar popup to choose quality and manage downloads.

Allow access to `pbs.twimg.com` when prompted. Photos and covers then download in the background. If the original is unavailable, the extension tries `4096x4096`, `large`, `medium`, then `small`. **Downloads** shows the size used. Each image is limited to 32 MiB.

Files go to your browser's download folder by default. Enable **Choose a save location for each download** in extension settings to choose a folder each time.

<details>
<summary>Selection, queue, and history</summary>

- **Page media** shares selections across the page, post, and individual media checkboxes. Opening the panel from a post limits selection to that post until you choose **Show all**. Reduce selections above 100 before downloading.
- Manual quality choices apply to both individual and batch downloads. Portrait resolution is measured by the shorter edge. Live replays use a dedicated download tab with its own quality selector.
- Waiting tasks survive background restarts. Paused transfers release a queue slot; resuming waits for an available slot. Closing the panel does not stop downloads, and lowering concurrency leaves existing transfers running.
- **Downloads** is available from the popup on any tab. Filter by video (MP4 and HLS), image (including covers), or GIF, then narrow the results by author or search text. GIF conversion and HLS processing each use a task tab. Keep those tabs open until saving finishes.
- **Clear finished** removes matching finished records and their duplicate reminders. Saved files, browser history and unfinished tasks are kept. You can also remove individual finished records.
- Photos and covers are matched separately by their original URLs. Converted GIFs and videos are matched separately by media ID, falling back to post ID and position. Confirming a repeat resubmits only the duplicates. Concurrent clicks reuse active or queued tasks.

</details>

<details>
<summary>Filenames and save locations</summary>

Filename templates support `{author}`, `{date}`, `{postId}`, `{index}`, and `{quality}`, with instant previews and validation.

`{date}` uses the post's UTC date. Missing authors and dates become `unknown` and `undated`. Use `{sourceAuthor}` and `{sourcePostId}` for the original creator and post ID, falling back to the current post. The file extension follows the saved format, and duplicate filenames receive a numeric suffix from the browser.

Change the default download folder in your browser's settings. If save-location prompts are enabled, dialogs open one at a time; cancelling one does not prevent subsequent downloads. Updates preserve saved preferences.

</details>

## 📸 Preview

<details>
<summary>View the download panel and settings</summary>

These screenshots use mocked pages and browser APIs; they illustrate the interface rather than verify real X downloads or Firefox runtime behavior.

![Download panel on a mocked X page](docs/screenshots/shadcn-shadow-panel.png)

![Settings at a narrow width in dark mode](docs/screenshots/shadcn-settings-narrow-dark.png)

</details>

## 🔒 Privacy and Permissions

Regular downloads, page capture and local imports require no API key, backend or third-party extraction service. Preferences and extension download records stay in local storage. Direct downloads accept only HTTPS MP4 URLs from `video.twimg.com`. HLS video and replay tasks request optional access to their media host, fetch the playlist and segments, and package them locally.

Read the [privacy policy](docs/PRIVACY.md) for details.

<details>
<summary>Permissions and how video detection works</summary>

| Permission / Site scope                            | Purpose                                                              |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| `downloads`                                        | Save selected media files with the browser's download manager        |
| `storage`                                          | Save preferences, filename templates, and extension download records |
| `offscreen` (Chrome only)                          | Create temporary Blob URLs for background image saves                |
| `activeTab`                                        | Identify the current tab for the popup or keyboard shortcut          |
| `https://api.x.com/*` (optional)                   | Query timelines or search history when explicitly selected           |
| `https://pbs.twimg.com/*` (optional)               | Fetch images and video covers for local saving                       |
| `https://video.twimg.com/*` (optional)             | Fetch playlists and segments hosted on the X media CDN               |
| `https://prod-fastly-p.video.pscp.tv/*` (optional) | Fetch playlists and segments hosted on the Periscope replay CDN      |
| `https://*.x.com/*`, `https://*.twitter.com/*`     | Detect media and add download controls on X / Twitter                |

The extension extracts images and video variants from fetch and XHR responses requested by X and from public post data embedded in post and profile pages as they load. It does not call X's private APIs or read or forward page login tokens. Direct MP4 URLs exposed by the page's video player can also be used.

The isolated content script validates captured records and mounts the Vue interface inside a Shadow DOM. The background script validates the sender, post ID, and download URL again before using the browser's downloads API.

Detected media stays in the current page's memory, limited to 250 posts. Local storage retains preferences, the floating button's position, the newest 200 finished download records, and up to 1,000 queued, paused, or active tasks. Records include video URLs, filenames, and post metadata to restore progress and support retries. Downloads from other sources are neither read nor displayed.

While a panel is open, progress is polled once per second. When the total size is unknown, the interface shows downloaded bytes without a percentage.

</details>

## 💡 Troubleshooting

**No videos found?** Play the video and choose **Scan again**. If it still does not appear, reload X: requests completed before installation cannot be captured.

**HLS video in a post?** The highest quality setting compares pixel count, then bitrate, and prefers MP4 on a tie. If the playlist cannot be inspected, the menu offers automatic HLS selection and defaults to MP4 when available.

Keep the original post visible until each HLS task starts. Allow access to `video.twimg.com` in the task tab when prompted and leave it open until the MP4 is saved. HLS videos and live replays share one workspace and run one at a time. Post videos require a completed, unencrypted H.264 playlist on `video.twimg.com` with fMP4 or MPEG-TS segments and optional AAC audio.

**Live replay?** On the X broadcast page, wait for the player to load, then open the download panel or popup and choose **Download replay**. If the replay is missing, reload the X page and try starting playback. Support covers completed, unencrypted H.264/AAC replays in fMP4 or MPEG-TS on `video.twimg.com` or `prod-fastly-p.video.pscp.tv`. The extension budgets temporary files using the storage quota reported by your browser. Keep the replay task tab open until the browser saves the MP4.

<details>
<summary>More limitations and recovery tips</summary>

- A `blob:` URL belongs to the player and is not a complete video download URL. The extension looks for the original MP4 in page responses.
- Restricted posts must already be accessible in your signed-in session. The extension does not bypass access restrictions.
- X may change response formats or page structure, requiring parser or selector updates.
- Direct MP4 retries reuse the original URL. Images can be retried in the same browser session. Reopen the original post to retry an image after a browser restart, a closed GIF conversion or an HLS video.
- A task marked **Paused** can be resumed or cancelled from the panel.
- If the background stops during an uncertain native download handoff, the task fails with `START_INTERRUPTED`. Check the browser's download list before retrying to avoid a duplicate transfer.
- See the [HLS feasibility notes](docs/hls-feasibility.md) for the original format and browser compatibility assessment.

</details>

## 🛠️ Development

Built with **WXT + Vue 3 + TypeScript + Tailwind CSS + shadcn-vue**.

<details>
<summary>Build from source · Chrome / Edge and Firefox</summary>

Use Node.js LTS and the pnpm version pinned in `package.json`.

```sh
pnpm install
pnpm build
```

For **Chrome / Edge**, enable **Developer mode** on the browser's extensions page, select **Load unpacked**, and choose `dist/chrome-mv3`.

For **Firefox 140+**, run `pnpm build:firefox`, then load `dist/firefox-mv3/manifest.json` at `about:debugging#/runtime/this-firefox`. This is a temporary installation and is removed when Firefox restarts; permanent installation requires Mozilla signing.

After changing the source, rebuild, reload the extension, and refresh X. Disable older copies if duplicate download buttons appear.

Use `pnpm zip` or `pnpm zip:firefox` to create distributable archives in `dist/`.

</details>

<details>
<summary>Development commands and checks</summary>

Use Node.js LTS and the pnpm version pinned in `package.json`.

```sh
pnpm install
pnpm dev
pnpm dev:firefox
```

Before submitting changes, run:

```sh
pnpm test
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm build:firefox
```

Tests run with Vitest and are grouped by feature under `tests/`. Coverage includes video capture and parsing, URL and message validation, queue recovery, concurrency, batching, duplicate reminders, history cleanup, filename safety, localization, and download lifecycle behavior.

For UI changes, check popup and content interactions at narrow widths. Distinguish mocked browser checks from real signed-in X downloads and Firefox runtime verification.

</details>

<details>
<summary>Translations and shared assets</summary>

Translations live in `locales/`: `en`, `zh_CN`, `zh_TW`, `ja`, and `ko`. The extension uses the browser's language and falls back to English. After changing the browser's interface language, reopen extension pages and reload X.

To add a language, copy `locales/en.yaml`, keeping all keys and placeholders such as `$1`. Do not translate filename template variables. Tests check translation keys, placeholders, document language declarations, and error message completeness. Browser error codes are preserved for troubleshooting.

`assets/images/toolkit.svg` is the icon source; WXT generates the required PNG sizes. General utilities use `@ntnyq/utils`, while domain-specific functions handle video source and download request validation.

</details>

<details>
<summary>Maintaining release notes</summary>

AI-assisted commits use the project-local [prepare-changelog skill](.agents/skills/prepare-changelog/SKILL.md), as required by `AGENTS.md`. User-facing changes accumulate in `docs/changelog/unreleased.yaml` with five translations and source evidence. Internal-only changes do not need an entry. This workflow is followed by the AI agent; a manual `git commit` does not invoke an AI service.

You can also invoke `$prepare-changelog` explicitly to prepare notes from the current changes, a commit range, or a release tag. For example: “Use $prepare-changelog to generate release notes from v0.0.2 to v0.0.3.” Historical backfills preserve other releases; pending notes receive a version only during release preparation.

Locale messages use nested YAML namespaces, for example `theme.title`, `filename.template`, and `download.state.queued`. Keep the same structure and placeholders in all five locale files, and access messages with `i18n.t('theme.title')`. WXT generates typed dotted keys and flattens them with underscores for browser messages; manifest references therefore use forms such as `__MSG_extension_name__`.

To release, first review and commit the pending notes and their five translations, then run from a clean working tree:

```sh
pnpm release
# Or choose a version explicitly:
pnpm release --release 0.0.6
```

The `preversion` check rejects empty notes, missing or blank translations, duplicate IDs, and an outdated `baseTag` before changing the version. `bump.config.ts` then promotes all pending items into a new entry in `constants/changelog.ts`, adds the corresponding messages to all five locale files, and clears the incorporated pending notes. The release date uses UTC. Existing releases and translations are preserved.

The version bump, history, five locale files, and cleared draft are included in the same release commit. `pnpm release:check` must pass before bumpp creates the commit, tag, or push. It checks that the latest entry matches `package.json`, each release references its own messages, and all five translations have matching keys and placeholders. The tag-triggered Release workflow repeats these checks and verifies the tag matches the package version before creating a GitHub Release.

For a manually bumped version, `pnpm release:prepare` performs the same promotion without committing, tagging, or pushing. Review the generated changes and run `pnpm release:check`. If a check fails after generation, the files remain available for correction and review; no release commit or tag is created.

The changelog is packaged with the extension and makes no release-note network requests. First installation opens the welcome page; version updates open `changelog.html`. WXT development updates, same-version reloads and browser-only updates do not open the changelog.

</details>

## 📄 License

[MIT](./LICENSE) License © 2026 to PRESENT [ntnyq](https://github.com/ntnyq)

[chrome-store]: https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep
