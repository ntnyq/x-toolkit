# Account visibility

Open an X profile and choose **Account visibility** in the floating panel or extension popup. The popup shows this button only on X profiles, including the Replies and Media tabs. Refresh after more posts load. The tool samples up to 100 distinct posts by this account, excluding reposts. Each count covers only posts with a known flag. Missing fields appear as unknown. Graduated access is inferred from `has_graduated_access`.

Use **Profile & checks** for current signals and **Monthly report** to import and compare reports. If refreshing changes the sampled posts or their parent posts, local and API results are cleared. Run each check again as needed. Refreshing never starts an API query.

## Search and reply visibility

### Run local check

Each open X tab keeps up to 12 observations of search suggestions, Latest results and direct replies in memory. The default check reads matching data from the last 15 minutes in the current window without network requests. Clearing the results clears the display. Close the source tabs to discard the observations.

Choose **Run local check**. The tool groups results by viewer. If a sample is missing, keep the relevant X tabs open and use manual checks below.

### Manual checks

1. **Open Latest search** · Load the Latest results, then type the full handle in the X search box without submitting. Wait for suggestions and return here. Up to 20 profile posts are compared. The match count covers only the sample. If any posts are missing, scroll in Latest and read the results again.
2. **Reply visibility and order** · Load Replies on the profile and refresh the profile signals to select up to five conversations. Open a parent post. Load replies by relevance, then by latest. Scroll to the end of each list. Return here to compare positions among loaded direct replies. Both checks show observed positions even when pagination is incomplete. Positions are marked as partial unless both lists contain the same replies and each reaches the end or matches the reported reply count.
3. **Read results** · Keep this page open. Switch accounts in X and repeat the same check to compare viewers. Only this session keeps the last 12 checks. Missing results or rank differences alone do not establish a restriction.

Open **Reply diagnostics** in either check to compare direct replies with the parent count, pagination, collapsed subthreads and replies unique to each sort. A dash means the count is unknown. Scrolling to the bottom can leave a cursor open. Both lists can reach the bottom and still contain different direct replies. In that case, ranks cover only loaded replies.

Each list shows replies found only in that sort among the loaded results. Select a reply ID to open it on X in a new tab. The number beside it is its original rank in that sort. The author, excerpt and list source are kept in memory. The probable spam label refers to the section expanded on X. Unconfirmed sources appear as unknown.

Each sort breaks down its unique replies by source. The second comparison removes only replies confirmed in the probable spam section of each list and reports shared and unique replies. It retains unknown sources. Rankings and coverage still use the original lists.

Public checks are unavailable for protected accounts. Manual checks open normal X pages. X receives the searches and page requests. Viewer handles and IDs, post IDs and positions stay in memory. Clear results in the tool and close the check tabs to discard them.

### Enable X API checks

X API checks are off by default. After confirmation, the extension sends your developer Bearer Token, handle and any sampled parent IDs directly to api.x.com over HTTPS. The token is used for one run and never saved. Closing the panel cancels the run and clears API results. The optional browser permission is shared with profile archives.

One request checks recent posts. A second checks direct replies to up to five parent posts when samples are available. Each request reads only the first 20 results from the last seven days and may incur charges. The API does not reproduce website suggestions or reply ranking.

## Under the Hood

Open [Under the Hood](https://x.com/i/jf/under_the_hood) if available for your account. Download the monthly JSON and select it in the tool (up to 2 MiB). Expand a label for the original description and effect. Account labels count days, post labels count posts. One post may have several labels. Use the same local alias for one account. Changes in parentheses compare with the latest earlier saved month. Saving again replaces that month.

Profile flags stay in memory. Reports are parsed locally without uploads. Saving keeps the alias, period, counts and label descriptions in extension storage until you select a saved summary and delete it. The original file and post IDs are excluded.
