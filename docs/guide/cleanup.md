# Interface cleanup

Open **Settings → Interface cleanup**. By default, X Toolkit leaves all items visible. The simulated preview lets you compare the recommended layout with **Original** before changing X.

The preview appears below the categories. Under **Promoted content**, use the statistics card to show ads temporarily or open **Counts and diagnostics**. The card shows the countdown and **Resume hiding** during review.

Each tab lists nonzero counts in descending all-time order. Search the current list or page through the results. Under **API structure**, select an operation and **Field paths**. Hover over a path or focus it to see the full path. Select it to copy it without the JSON type.

![Preview of the recommended layout](/screenshots/en/cleanup.webp)

## Choose what to hide

- Select **Quick cleanup** to hide recommendations and shortcuts to Premium, Grok, Creator Studio, Business and Ads while keeping your existing selections.
- To hide individual items, open a category and turn on its switches. The first selection activates cleanup. Changes are saved automatically and apply across open X tabs.

Each category preview updates as you change its switches. Compare **Original** and **Your selection** to see changes to recommendations, account badges and post actions. On narrow screens, the right sidebar preview shows the sidebar alone. Hiding the entire sidebar reveals the timeline.

For example, to keep the search box, leave the right sidebar visible and hide individual modules such as trends. Hiding the entire sidebar also hides search. When you show the sidebar again, it uses your previous module settings.

### Promoted content

Choose Home, search and replies, or promoted trends, accounts and sidebar ads separately. All three switches are off by default and excluded from Quick cleanup. Only clearly marked items in supported layouts are hidden. The post you open stays visible. Ad resources may still load and video pre-rolls still play.

Open **Ad types** to compare this browser session with all-time counts across X tabs. **Show ads for 5 minutes** outlines matching ads in orange without counting them. Use **Resume hiding** to stop early. Other filters stay active. In the card’s **More actions** menu, **Clear counts** resets both totals without changing your filters.

Counters and the review deadline stay on this device. Counts are grouped by placement and detection method. Session counts reset when the browser session ends. All-time counts remain until cleared. Post IDs used for deduplication stay in page memory. Reloading the page can count an ad again. No ad content or account names are stored in these statistics.

Compare API and page detections under **Detection**. When a post filter is on, X Toolkit matches promotion markers in existing X responses to outer post IDs in the same feed. This adds no requests. IDs stay in page memory. Diagnostics store counts, validated entry types, sanitized nested field paths and JSON types locally. Unknown path segments appear as *. Field values, URLs, search terms and request bodies are excluded. A response with no parsed posts may be empty or use a different layout. Unmatched ads include preloaded posts. Each hidden post counts once per page even when both methods detect it.

Open **API structure** to compare responses by feed, post and module counts, missing IDs and possible new markers. Repeated entries and empty fields count each time. Candidate fields alone never hide posts.

Observation mode keeps selected ads visible across X tabs and counts them separately until you turn it off. Other cleanup rules stay active. API structure shows other entry types, nested fields and whether a request allows promoted content. Missing parameters and disabled parameters appear separately. Eligibility checks do not indicate delivery.

Choose an operation under **API structure** to compare request flags and response counts. Earlier counts remain in All operations. TimelineUser entries are counted separately. The quick_promote_eligibility field describes promotion eligibility and never triggers hiding. Compatible extension copies share one collector and keep separate subscriptions.

### Left navigation and More menu

- **Left navigation and floating controls** lets you hide Explore, Notifications, Follow, Chat, Calls, History, Articles, Grok, Premium, Profile, Post and the floating Grok button individually. You can keep Grok on posts.
- **More menu** lets you hide Lists, Communities, Creator Studio, Business, Ads and Create your Space. The Communities switch also applies to the left navigation. Hiding Ads removes the menu shortcut only.

Home, More and Settings and privacy remain available. Hiding a shortcut leaves its destination accessible by URL.

## Restore hidden items {#restore}

Choose **Pause** to see the full layout temporarily. You can edit your selections while paused. Choose **Resume** to apply the latest selections.

Use **Show all** within a category to clear its selections. **Restore defaults** asks for confirmation, then clears all cleanup selections and disables cleanup. Your other extension settings stay unchanged.
