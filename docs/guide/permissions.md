# Permissions

Regular downloads, page capture and local imports require no API key, backend or third-party extraction service. Preferences and extension download records stay in local storage. Direct downloads accept only HTTPS MP4 URLs from `video.twimg.com`. HLS video and replay tasks request optional access to their media host, fetch the playlist and segments, and package them locally.

Read the [privacy policy](../privacy-policy.md) for details.

## Browser and site access

| Permission / Site scope                            | Purpose                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `downloads`                                        | Save selected media files with the browser's download manager                              |
| `storage`                                          | Save preferences, filename templates, and extension download records                       |
| `offscreen` (Chrome only)                          | Create temporary Blob URLs for background image saves                                      |
| `alarms`                                           | Clean up expired visits, read marks, duplicate fingerprints, reader and playback positions |
| `activeTab`                                        | Identify the current tab for the popup or keyboard shortcut                                |
| `https://api.x.com/*` (optional)                   | Query timelines, search archives or check recent visibility when selected                  |
| `https://pbs.twimg.com/*` (optional)               | Fetch photos, covers and interaction circle avatars                                        |
| `https://video.twimg.com/*` (optional)             | Fetch playlists and segments hosted on the X media CDN                                     |
| `https://prod-fastly-p.video.pscp.tv/*` (optional) | Fetch playlists and segments hosted on the Periscope replay CDN                            |
| `https://*.x.com/*`, `https://*.twitter.com/*`     | Detect media and add download controls on X / Twitter                                      |

## Media detection

The extension extracts images and video variants from fetch and XHR responses requested by X and from public post data embedded in post and profile pages as they load. It does not call X's private APIs or read or forward page login tokens. Direct MP4 URLs exposed by the page's video player can also be used.

The isolated content script validates captured records and mounts the Vue interface inside a Shadow DOM. The background script validates the sender, post ID, and download URL again before using the browser's downloads API.

## Local records

Detected media stays in the current page's memory, limited to 250 posts. Local storage retains preferences, the floating button's position, the newest 200 finished download records, and up to 1,000 queued, paused, or active tasks. Records include video URLs, filenames, and post metadata to restore progress and support retries. Downloads from other sources are neither read nor displayed.

Browsing history is off by default. Enable it for a confirmed X account under Settings → Browsing history. The clock button opens your local timeline. You can search up to 10,000 entries per account, choose a 7, 30 or 90 day retention period, and clear visits separately from downloads. Excerpts and manual playback markers are optional. The extension does not request the browser history permission.

## [AI reply assistant](./ai.md)

Off by default. Explicit requests send selected text, writing preferences and configured authentication directly to your provider. Remote endpoints require HTTPS. HTTP is allowed only on loopback. Extension storage keeps preferences, recent language choices and aggregate usage locally. Session keys expire when the browser session ends. Persistent keys are readable on this device. Delete a provider and save to clear its credentials. Drafts and results stay in editor memory. Provider retention and pricing depend on your agreement. You can require confirmation before each generation, disable local usage tracking by model, and clear usage and recent languages.

## [Post links](./reading.md#share-links)

X Toolkit builds links locally and writes only the selected format to the clipboard. Copying does not contact FXTwitter or VXTwitter. Opening a third-party link or pasting it into an app that fetches previews can send the post address to that service.

## Private notes

[Private notes](./notes.md)

The extension stores both account IDs and handles, your notes, groups, revision IDs and update times in local IndexedDB until you delete the notes or uninstall the extension. Numeric IDs keep notes separate across accounts and username changes. Only the extension editor displays your notes. The extension never sends them to X, includes them in following exports or syncs them through the browser. Clearing a following list preserves notes. Anyone using this browser profile can read them.

## GitHub

GitHub sync sends the token to api.github.com. The private repository stores encrypted settings, allowlist IDs and edit records including removals. Git retains older versions. The browser keeps an encrypted merge baseline. Only enabling automatic sync saves the token and recovery key in the local extension database. Anyone with access to this browser profile may read them. Turn off automatic sync to delete saved credentials.

## WebDAV

WebDAV sends the username and password only to the selected HTTPS server. It stores the same encrypted data and may retain versions. With automatic sync enabled, the extension saves the directory, username, password and recovery key in the local browser profile.

[Backup and sync](./backup.md)
