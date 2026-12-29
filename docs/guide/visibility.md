# Account visibility

Open an X profile and choose **Account visibility** in the floating panel or extension popup. The popup shows this button only on X profiles, including the Replies and Media tabs. Refresh after more posts load. The tool samples up to 100 distinct posts by this account, excluding reposts. Each count covers only posts with a known flag. Missing fields appear as unknown. Graduated access is inferred from `has_graduated_access`.

Expand **How checks work and their limits** to review the sampling rules. Automatic checks and open-tab checks use the same summary. Each segment represents one sampled post, with up to 20 per row. Blue segments count matches in the loaded Latest results. Gray segments count samples still missing from those results. The reply summary excludes replies whose visibility is still unknown.

Once you open a report, the extension saves matching reply pages and scroll progress in the same window before you read the results. After a reload, refresh the same X conversation tab to load more replies. For the same identified viewer, the other sort stays available. When the reported total is unchanged, the longer saved list remains visible while X reloads earlier pages. The new list replaces it when it catches up, reaches the end or shows a restriction.

Reopen the report from the same profile tab in the same window after reloading the extension. In normal windows the extension temporarily saves profile flags, viewer and account names and IDs, sample and reply IDs, positions, list sources and diagnostics for up to 12 recent observations per mode. Recovery expires 15 minutes after the last update or when the profile tab closes. Reply excerpts and API data are excluded.

Use **Profile & checks** for current signals and **Monthly report** to import and compare reports. If refreshing changes the sampled posts or their parent posts, local and API results are cleared. Run each check again as needed. Refreshing never starts an API query.

## Search and reply visibility

### Check automatically

On an X profile, select **Background check** in the floating panel, set the sample sizes and select **Check automatically**. View results in the panel. Close and reopen the panel to check progress. Leaving or reloading the profile stops the check and clears the results.

Choose 1–500 posts (default 100) and 1–50 replies (default 5) independently. Only the latest reply to each distinct parent is sampled. The report shows actual and requested counts. Larger samples may take longer. Starting a check saves both counts on this device.

If you start from the report, choose **Check automatically** and keep the report open. You can use other tabs while the extension opens muted background tabs one at a time. X receives requests for the profile, Replies, Latest search, username suggestions and the sampled parent conversations. The check compares distinct recent posts and advances Latest until all samples match, the list ends or a limit is reached. For each parent it checks Relevant and Recent, attempts to expand probable spam and reports observed positions and sources.

Each list is limited to 500 results. Each step waits up to 30 seconds, or 8 seconds for suggestions. Pagination stops after 5 seconds without new results or downward scroll progress. If the menu does not load Recent within 5 seconds, the check retries once using the direct Recent link in the same tab. Missing samples are explained by step and parent ID. This uses your current X session without the official API. Finishing, cancelling or closing the report closes the temporary tab. Selecting that tab stops the check and leaves it open. Results stay in the panel or report that started the check.

If the post sample is short, the Replies feed keeps loading after the reply target is reached. Only exact account matches count as suggestions. The Go to shortcut is excluded.

### Read open tabs

Each open X tab keeps up to 12 observations of search suggestions, Latest results and direct replies in memory. This check reads matching data from the last 15 minutes in the current window without network requests. Clearing the results clears the display. Close the source tabs to discard the observations.

Choose **Read open tabs**. The tool groups results by viewer. If a sample is missing, keep the relevant X tabs open and use manual checks below.

### Manual checks

1. **Open Latest search** · Load the Latest results, then type the full handle in the X search box without submitting. Wait for suggestions and return here. Up to 20 profile posts are compared. The match count covers only the sample. If any posts are missing, scroll in Latest and read the results again.
2. **Reply visibility and order** · Load Replies on the profile and refresh the profile signals to select up to five conversations. Open a parent post. Load replies by relevance, then by latest. Scroll to the end of each list. Return here to compare positions among loaded direct replies. Both checks show observed positions even when pagination is incomplete. Positions are marked as partial unless both lists contain the same replies and each reaches the end or matches the reported reply count.
3. **Read results** · Keep this page open. Switch accounts in X and repeat the same check to compare viewers. The report shows the last 12 checks. Missing results or rank differences alone do not establish a restriction.

Open **Reply diagnostics** in either check to compare direct replies with the parent count, pagination, collapsed subthreads and replies unique to each sort. A dash means the count is unknown. Scrolling to the bottom can leave a cursor open. Both lists can reach the bottom and still contain different direct replies. In that case, ranks cover only loaded replies.

The combined count includes direct replies from both sorts, including expanded sections, and counts each ID once. The report shows a difference only when both sorts report the same parent count. X can mark the end while retaining a cursor. A difference alone does not identify any missing replies or explain why they are absent.

Load both sorts for the same post with two accounts in the same window. The newer report compares loaded IDs with the previous viewer by sort and across both sorts. Expand the differences to open individual replies. Changes in rank alone do not add IDs. A count difference appears for the combined lists only when all four observations report the same parent count.

For each sort, shared replies show each viewer’s rank and section. The rank gap is the absolute difference between positions in the loaded lists. Confirmed main-list versus probable-spam differences appear first, including ties. Expand the other replies to compare ranks, largest gaps first. Missing replies and unknown sources never establish a fold difference. Select an ID to open the reply on X.

Search shared replies by partial ID or author username, with or without @ and in any letter case. Combine inclusive minimum and maximum rank gaps with the fold status. Filters apply separately to each sort and preserve the original ranks and totals. Authors and excerpts stay in memory. After reloading the extension, reread the X page to search by author.

Each list shows replies found only in that sort among the loaded results. Select a reply ID to open it on X in a new tab. The number beside it is its original rank in that sort. The author and excerpt are kept in memory. The probable spam label refers to the section expanded on X. Unconfirmed sources appear as unknown.

Each sort breaks down its unique replies by source. The second comparison removes only replies confirmed in the probable spam section of each list and reports shared and unique replies. It retains unknown sources. Rankings and coverage still use the original lists.

Public checks are unavailable for protected accounts. Manual checks open normal X pages. X receives the searches and page requests. Clear results in the tool and close the check tabs to discard them.

### Enable X API checks

X API checks are off by default. After confirmation, the extension sends your developer Bearer Token, handle and any sampled parent IDs directly to api.x.com over HTTPS. The token is used for one run and never saved. Closing the panel cancels the run and clears API results. The optional browser permission is shared with profile archives.

One request checks recent posts. A second checks direct replies to up to five parent posts when samples are available. Each request reads only the first 20 results from the last seven days and may incur charges. The API does not reproduce website suggestions or reply ranking.

## Under the Hood

Open [Under the Hood](https://x.com/i/jf/under_the_hood) if available for your account. Download the monthly JSON and select it in the tool (up to 2 MiB). Expand a label for the original description and effect. Account labels count days, post labels count posts. One post may have several labels. Use the same local alias for one account. Changes in parentheses compare with the latest earlier saved month. Saving again replaces that month.

Reports are parsed locally without uploads. Saving keeps the alias, period, counts and label descriptions in extension storage until you select a saved summary and delete it. The original file and post IDs are excluded.
