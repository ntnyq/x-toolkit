# Bookmark library

In a regular window, open **Bookmark library** from the popup or floating panel. Select **Collect from X**, check the signed-in account and confirm. Keep the new X tab in front for automatic scrolling.

If a command targets a missing local library, the page keeps that account selected. Choose another account explicitly or restore the requested library.

Switch back to the library to pause or stop. While paused, the extension stops scrolling and holds newly returned pages until you resume. Return to the original X tab to continue. Collection pauses automatically after 60 seconds without new entries. Closing the source tab or navigating away interrupts the scan. Closing the library also stops collection.

Saved pages survive stops and interruptions. Each new scan starts at the top, updates existing snapshots by post ID and keeps their groups. Posts you later remove from X bookmarks stay in the local library.

If account verification fails, check that the X home page loads in the same browser profile and that you are signed in. On some accounts, X opens **History**. Stay on the **Bookmarks** tab. The extension skips **Likes** and keeps your local snapshots even if the bookmark list on X is empty.

Search saved text, authors, domains or groups. Combine words with spaces or enter an exact `@handle`, post ID or link. Filter by group, media, local calendar date or save status. Select the current page of up to 50 posts, then all results if needed. Each post supports 12 groups with names up to 32 characters. Removing a group keeps its posts.

Choose two days in the calendar to filter by an inclusive range. For a one-sided filter, choose one day and select **Start date** or **End date**. **Clear filters** inside the calendar removes only the date limits.

Selecting several groups in **Filters** shows posts in any of those groups. Select **Require all selected groups** to see only posts in every selected group. Sidebar counts always cover the whole account.

Changing the search or filters clears the selection. **Remove from groups** keeps the bookmarks. **Remove locally** deletes the selected snapshots. If another tab changes a group, the open deletion prompt closes so you can review the group again.

**Backup and restore** exports all bookmarks or filtered results. **Batch save** exports the selection. JSON is selected by default. Select every volume together when restoring. Review differences and confirm the account. Existing full text takes priority unless you choose the backup for a conflict. Restoration works offline and never starts downloads.

Clearing local account data automatically updates open library tabs. Restoring a JSON backup rebuilds bookmarks, groups and media lists. Scan history, download tasks and temporary media URLs are excluded from the backup.

Select **Download media** to save original photos, MP4 videos and GIF or MP4 animations. Confirm up to 100 files per batch. Allow access to `pbs.twimg.com` when prompted for the first image download. Open library tabs update as downloads progress. Completed files are skipped unless you select **Download saved files again**.

Media URLs expire after one hour. The batch panel updates the number of files that need a refresh. Bookmarks restored from JSON also need fresh URLs. Sign in to the same account, open a bookmark’s details and select **Refresh media from post**. The extension opens the original post in a background tab and verifies the account and media before updating the URLs. Handle HLS and live replays on X.

Only user-started scans store snapshots in local IndexedDB, separated by numeric account ID. They include post text, authors, links, dates, groups, media metadata and local task associations. Media candidates expire after one hour. Anyone using this browser profile can read the library. There is no browser sync, AI upload or change to X bookmarks. Clear an account in **Settings → Bookmarks and backups** or uninstall the extension. Plaintext JSON contains personal bookmarks. Copy media separately. Clearing local records leaves exported and downloaded files intact.

The extension schedules deletion when URLs expire. If the browser is closed, cleanup resumes at startup.
