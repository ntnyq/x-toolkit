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

In Settings → Follow relationships, select **Sync full list**. Keep Settings open and the new X tab in front. It checks your profile count and scrolls through Following. Closing the tab, a broken cursor chain, a missing end signal or a count mismatch leaves the previous result intact.

During pagination, a minute without any new accounts stops the sync and keeps the last complete list.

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

## Batch unfollow

If you select more than 10 accounts, **Select first 10** keeps the first 10 selected accounts in the current sort order. Review them before confirming.

In **Not following you back**, select up to 10 accounts and choose **Batch unfollow**. Check the signed-in account, count and handles before confirming. Keep Settings open. The extension rechecks the allowlist and relationship before using the native X controls in a separate tab for each account.

Pause, resume or stop between accounts. Submitted actions cannot be recalled. An error, rate limit or uncertain result stops the batch. Check **Unfollow history** and sync again if needed. Retry failed or rate-limited accounts individually after confirming again. A completed batch with successful actions starts a full sync.

Confirmed batches use X’s own unfollow controls. Local IndexedDB keeps the last 1,000 attempts per account, including target ID, handle, time, attempt ID and result. Clearing account data also deletes these records.
