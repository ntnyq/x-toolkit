# Backup and sync

In Settings → Backup and sync, select saved download options (quality, GIF format, media priority and button layout), playback speed, looping, offscreen pause, tools button, theme or language. Choose each allowlist by numeric X account ID. Defaults that were never saved do not overwrite another device.

## JSON

Export JSON creates a plaintext file that can reveal account relationships. To restore, import the file, check the categories and account IDs, review the changes and confirm. Imported preferences replace matching fields. Lists are combined, including IDs awaiting a future scan. This never follows or unfollows anyone.

## GitHub

`x-toolkit/v1/config.json` · AES-256-GCM · ≤ 512 KiB

Initialize a dedicated private repository with a README. Create a fine-grained token limited to that repository with Contents read and write access. Enter owner/repository and token. Generate a recovery key once, save it outside GitHub and use the same key on every device. Losing the key prevents recovery.

Connect and preview on each device. Select the scope, then confirm file creation or sync.

## WebDAV

WebDAV is off by default. Choose an existing HTTPS directory and enter your username and password (prefer an app password). The server must support Basic authentication, strong ETags and conditional PUT. Redirects are blocked. Save the recovery key separately and enter it on each device. Connect, review and confirm. After each write, the extension reads back the encrypted file to verify it.

`x-toolkit.config.json` · AES-256-GCM · ≤ 512 KiB

## Automatic sync

GitHub and WebDAV use the same triggers and conflict rules. Each browser profile has one automatic destination. Confirming a new automatic destination replaces the old one. A manual sync with another service keeps the existing plan, which can upload imported changes.

All three options are off by default. Choose any combination of browser startup, one minute after the last selected preference or allowlist edit, and a check every 15 minutes. Allow local credential storage and confirm sync. These triggers run two-way sync for the confirmed scope. The browser may delay timers while asleep.

Independent changes merge automatically. Removing a previously shared ID also removes protection on other devices. If one device removes an ID while another adds it back, or both edit the same setting differently, automatic sync pauses. Connect and preview, choose which value or protection to keep, then confirm. Clearing local account data detaches that viewer from automatic sync.

GitHub sync sends the token to api.github.com. The private repository stores encrypted settings, allowlist IDs and edit records including removals. Git retains older versions. The browser keeps an encrypted merge baseline. Only enabling automatic sync saves the token and recovery key in the local extension database. Anyone with access to this browser profile may read them. Turn off automatic sync to delete saved credentials. WebDAV sends the username and password only to the selected HTTPS server. It stores the same encrypted data and may retain versions. With automatic sync enabled, the extension saves the directory, username, password and recovery key in the local browser profile.
