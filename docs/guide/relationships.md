# Follow relationships

The three switches in **Settings → Follow relationships → Display on X** are on by default. Look for badges on Home, post details and replies, profiles, search results and follower and following lists. Your avatar and accounts with unknown or no relationships have no badge.

When X provides the author and avatar, quoted posts and hover cards show their own badges. The two follow directions and follower count each expire 24 hours after their last update. When you return to a tab, a change to the same account’s native Follow button can correct your outgoing status locally. Changes on another device depend on X updating the page.

Use **Following** to sync and filter accounts. **Activity** shows relationship changes and unfollow attempts. Choose **Export** in either tab for CSV or JSON.

## Show relationship badges

Show a badge at the bottom right of each avatar.

- 🟢 ⇄ Mutual follows
- 🟠 → Not following you back
- 🔵 ← Follows you

## Show follower counts

Hide counts automatically when space is limited. Hover over the count after the timestamp or beside a username to see the full number. Profile headers keep X’s own count. Successful follows and unfollows update other tabs in the same browser.

## Filter by follow relationship

Filter Following, Followers, Verified Followers and People search results by your relationship with each account.

On narrow lists, open the filter menu to see each relationship and its count. Counts cover only users currently loaded in the list.

Use the filter above the list to show mutual follows, accounts you follow that do not follow you back, or accounts that follow you only. The filter always uses the signed-in account, even on someone else’s list. All also includes accounts with no known relationship. Counts change as X adds or removes rows while you scroll. Switching lists or accounts resets the filter to All.

When any option is on, the extension reads existing X responses and caches account and target IDs, target handles, follow directions, follower counts and timestamps locally. The cache holds up to 1,500 records across accounts. Records expire after 24 hours and are pruned on writes, at startup and daily. Private windows use tab memory only.

## Sync your following list

In Settings → Follow relationships, select **Sync full list**. The X sync tab opens in the background by default. You can switch sections or close Settings. Keep the X sync tab open. In the popup or Settings, select **Pause sync** to save your progress and stop the timer. You can resume or cancel from either view. Sync pauses after a browser or extension worker restart. Closing the sync tab after collecting accounts also preserves progress. If progress stalls, choose **View sync tab** to let X load in the foreground. Turn off **Background sync** in **Sync settings** to open X in front and scroll only while it is visible.

Select **Resume sync** in the popup or Settings. The extension checks the signed-in account, following count and first page. It then substitutes the saved cursor in the next native pagination request on the dedicated X tab, skipping intermediate pages already collected. If the list changes or the cursor expires, the last complete list stays intact. Start a new full sync. **Cancel sync** discards progress.

It checks your profile count and scrolls through Following. Closing the tab, a broken cursor chain, a missing end signal or a count mismatch leaves the previous result intact.

**Sync settings** saves changes locally for the next manual or automatic sync. The default interval is 200 ms (100–1,000 ms) and each scroll moves two screen heights (0.5–5). Adaptive scrolling is on by default. It processes queued pages together and waits for more data at the bottom. Disable it for fixed intervals.

The page load timeout defaults to 15 seconds (5–60). After the first page, the inactivity timeout defaults to 30 seconds (10–120) without a new account. A load timeout, inactivity timeout or lost connection pauses the scan. Once connected, select **Resume sync** in the popup or Settings. Saved pages survive repeated interruptions and the last complete list stays intact. Progress shows distinct accounts, elapsed time, average speed and estimated time left. The dedicated tab closes by default when sync ends. Turn off automatic closing to keep it open.

## Manage following

In Settings → Follow relationships, select **Sync full list** again after upgrading to load names, avatars, verification badges and follower counts where available. The default view shows accounts that don’t follow you back, excluding allowlisted accounts. All following, Mutual follows and Unknown include allowlisted accounts.

Search by name or handle. Sort by X’s following list order, follower count or handle. The arrow reverses the order. Missing follower counts stay last. Select individual accounts or all matches across pages to add or remove allowlist entries. Changing the search or view clears the selection. This never changes who you follow on X.

[Private notes](./notes.md) — Record who people are, why you follow them and their groups.

### Follow-back history

In **Not following you back**, filter by **Previously mutual**, **Never followed back during tracking** or **Unknown**. A past mutual follow takes priority. Otherwise two consecutive full syncs must show no follow-back. A single observation or missing evidence is unknown. Changes between scans may go unnoticed. Leaving the list and reappearing starts a new history. Switching filters clears selections. CSV and JSON include the category in `followBackHistory`.

## Changes and export

Your first complete sync establishes a baseline. Later complete syncs compare IDs to detect new and missing accounts, follow-backs and lost follow-backs. An account can disappear if it becomes unavailable. Unknown relationships do not trigger follow-back events. Times indicate when a change was detected. Changes between syncs can go unnoticed.

CSV and JSON export all matches in the current view and sort order, including rows beyond the display limit. Use JSON to preserve long numeric IDs when importing into other tools.

Manual sync stores IDs, handles, names, avatar URLs, verification flags, follower counts, relationships, follow-back history, sync times, allowlist entries and up to 1,000 recent changes per account in local IndexedDB. Clear account data removes these records. Private windows do not support sync. Displaying avatars requests images from X. Exported files are managed separately.

During sync, local IndexedDB also stores partial list pages, pagination cursors, the account, sync settings and progress for manual recovery. Completion, cancellation, failed validation or clearing the corresponding account removes these temporary records.

## Batch unfollow

Sort in the fixed header and export below the scrolling table. Open **Account actions** beside sync to clear local data for the selected account. Remove unwanted profile cards before confirming.

Use **Batch unfollow settings** to set accounts per batch (1–500, default 50), delay between accounts (1–60 s, default 2), page load timeout (5–60 s, default 10) and confirmation timeout (3–60 s, default 5). Changes save locally. Above the limit, keep the first accounts in the current sort order.

In **Not following you back**, select accounts and choose **Batch unfollow**. Check the signed-in account, count and handles before confirming. After confirmation, the batch continues in the background even if you close Settings. Open the extension popup or return to Settings to check progress, pause, resume or cancel. After a browser or worker restart, the batch stays paused. Select **Resume** in the popup or Settings to review unconfirmed accounts and process the remaining profiles. Cancelling discards the queue. The extension rechecks the allowlist and relationship before using the native X controls in a separate tab for each account.

Pause, resume or stop between accounts. Submitted actions cannot be recalled. A profile or confirmation timeout or a lost connection pauses remaining work and saves progress. When connected, choose **Resume** in the popup or Settings. The extension rechecks a profile interrupted before submission. Requests sent without confirmation are marked unconfirmed. Resume rechecks unconfirmed accounts. It skips accounts you no longer follow and unfollows those still eligible. Only definite failures advance automatically by default. Rate limits pause the batch. Switching accounts stops it. Check **Unfollow history**. Automatic sync after a completed batch with successful actions is on by default. Both continuation and sync can be disabled.

When you resume, the extension waits for any remaining delay before opening the next profile. Switching to a temporary unfollow tab stops the batch and leaves the tab open. The extension still records the result of a request it has already submitted. Closing the temporary tab also stops the batch. If a submitted request loses its response, its result is recorded as unconfirmed.

In **Unfollow history**, select **Retry** beside a failed, unconfirmed, rate-limited or skipped attempt to check the relationship immediately. Accounts you no longer follow are skipped. Those still eligible are unfollowed. **Retry failed accounts**, **Retry unconfirmed accounts**, **Retry rate-limited accounts** and **Retry skipped accounts** each process up to one batch of displayed records of that type, newest first. The buttons show the counts. Only the latest attempt per account qualifies. If the original batch is paused, select **Resume** to recheck its unconfirmed accounts. Wait for the rate limit to lift and the original batch to finish or be cancelled before retrying. Another rate limit pauses the remaining work.

Check accounts in the history table and choose **Retry selected**. Only the latest eligible record per account can be checked. Search by part of a username (case-insensitive, with or without @) and select one or more results. Records matching any selected result appear. Each result button counts records matching the username search, including repeated attempts for the same account. It also shows how many matching accounts can be retried, counting each account only once under its latest result. Turn on **Show only accounts eligible for retry** to see one row per account whose latest attempt is eligible. You can still search usernames and select multiple results. Choose **All results** to keep your search and remove the result filter. Changing either filter clears the selection. **Select all**, **Invert selection** and **Retry matches** apply only to matching eligible accounts, including older rows. The button shows the unique account count. Larger selections run in successive batches. Each relationship is checked before unfollowing.

**Retry all** combines failed, unconfirmed, rate-limited and skipped attempts across the selected account’s entire history, including older rows. Only the latest attempt per account counts. The button shows the number of eligible accounts. The queue runs in successive batches using your saved size and interval. New results never rejoin the same queue.

Confirmed batches use X’s own unfollow controls. Local IndexedDB keeps the last 1,000 attempts per account, including target ID, handle, time, attempt ID and result. Clearing account data also deletes these records.

Local IndexedDB stores the signed-in account, list sync time, target IDs and handles, settings and progress for an unfinished batch. Finishing or cancelling the batch or clearing account data deletes this checkpoint.

## Backup and sync

[Backup and sync](./backup.md) · Export JSON or sync settings and allowlists via GitHub or WebDAV.
