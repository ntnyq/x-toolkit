# Profile archives

## Choose an account and scope

Open a profile, its Media tab or its Replies tab on X. Once posts load, click the archive icon in the floating panel or popup. Verify the account, then choose post types, dates, media and folders. Defaults include photos, videos and GIFs from original posts. Select text, covers and replays separately.

![Profile archive scope, media types and save options](/screenshots/en/archives.webp)

## Collect posts on the page

Start **Page capture** and use **Return to collection tab** to scroll the original tab manually. The extension collects identifiable posts already loaded and continues as you browse. Coverage depends on what X shows in that tab. Closing the source or switching profiles pauses collection. Open the archive from the same profile to resume. Latest N is resolved after collection, and date ranges include the entire last day in your chosen time zone.

## Review and download

Use the square icon to finish collection. Review thumbnails in grid or list view. **Select page** applies to the current filtered page. The download icon shows the selected count across all pages. Click it to start saving, or opt into saving during collection. Online archives share the normal queue in batches of up to 50, with up to 100 outstanding archive items. Keep the relevant post or replay visible for HLS verification and grant access when prompted.

## Resume or update an archive

Hover over an icon or focus it with Tab to see its action. Retrying one item immediately submits only that item. Under **My archives**, check progress, revisit expired sources and verify files before confirming another download. **Since last archive** reuses filters and skips confirmed matching files for the same account by default. Clearing regular download history preserves the archive index. Removing a task or clearing account history keeps your downloaded files.

## Optional sources

**X API** uses your own [OAuth 2.0 app-only Bearer Token](https://docs.x.com/fundamentals/authentication/guides/v2-authentication-mapping) and optional access to `api.x.com`. Explicitly select a timeline or full-history search and a request budget to enable automatic pagination. The timeline covers up to 3,200 recent posts. Full-history search uses time windows and requires eligible access. X may bill your developer account per resource read. A request limit does not cap charges. Resume after the displayed rate reset or provide credentials again after a background restart. Clearing access stops API collection, clears in-memory credentials and removes the optional permission. Revoke tokens in the X developer console.

Under **Your X data archive → Import from this device**, choose your X ZIP or the extracted folder containing `data/account.js`, `data/tweets.js` and `data/tweets_media/`. Keep the page open during import and saving. Select the same package again to resume. Import reads posts, matching long notes and linked attachments only. Limits are 64 MiB per post data file, 256 MiB total metadata, 512 MiB per attachment, 32 GiB of eligible entries and 150,000 files inspected. Attachments retain their format. Missing files are listed separately.

If the archive contains multiple versions of a video, the extension applies your quality preference to the files in the archive. The manifest and the `{quality}` filename token use the selected file’s resolution when available.

## Browse offline

**Export manifest and offline index** creates `archive.json`, `posts.jsonl`, `media.csv`, `failed.csv` and `index.html` under `X-Toolkit/account/manifests/task-id/`. Post text is opt-in. Keep the folder structure to browse offline by date or type. Changing names or save locations may break relative links. Opening an existing manifest provides a read-only view without scheduling downloads.
