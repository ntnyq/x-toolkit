# Privacy Policy / 隐私政策

X Toolkit / X 工具箱

Last updated / 最后更新：2027-01-01

## English

### Backup and sync

GitHub sync sends the token to api.github.com. The private repository stores encrypted settings, allowlist IDs and edit records including removals. Git retains older versions. The browser keeps an encrypted merge baseline. Only enabling automatic sync saves the token and recovery key in the local extension database. Anyone with access to this browser profile may read them. Turn off automatic sync to delete saved credentials. WebDAV sends the username and password only to the selected HTTPS server. It stores the same encrypted data and may retain versions. With automatic sync enabled, the extension saves the directory, username, password and recovery key in the local browser profile.

Export JSON creates a plaintext file that can reveal account relationships. To restore, import the file, check the categories and account IDs, review the changes and confirm. Imported preferences replace matching fields. Lists are combined, including IDs awaiting a future scan. This never follows or unfollows anyone.

### Command palette

Command palette JSON backups include the palette switch, shortcuts, pin order, hidden commands and aliases. They exclude usage counts and recent history. Files are processed locally.

Custom search aliases and their command IDs are stored locally and shared across X accounts in this browser profile. Saving an empty field removes the entry.

Command shortcuts store only command IDs and assigned key combinations locally, shared across X accounts in this browser profile. Clearing a shortcut removes its entry.

Pinning stores only an ordered list of command IDs locally, shared across X accounts in this browser profile. Unpinning removes the ID. Pins work independently of frequency sorting.

Frequency sorting is off by default. When enabled, the extension stores command IDs, fixed context categories (player, focused post, post detail, profile or other) and usage counts locally for ranking. These counts exclude URLs, usernames and search terms. Counts are shared across X accounts in this browser profile. Private windows skip ranking and counting. Search relevance takes priority. Turning it off stops counting and restores the default order while retaining existing counts.

Recent commands is off by default. When enabled, it stores only the last five distinct successful command IDs locally, shared by X accounts in this browser profile. Private windows skip this list. Turning it off stops recording and hides the list. Clear it separately from usage counts.

### Bookmark library

Only user-started scans store snapshots in local IndexedDB, separated by numeric account ID. They include post text, authors, links, dates, groups, media metadata and local task associations. Media candidates expire after one hour. Anyone using this browser profile can read the library. There is no browser sync, AI upload or change to X bookmarks. Clear an account in **Settings → Bookmarks and backups** or uninstall the extension. Plaintext JSON contains personal bookmarks. Copy media separately. Clearing local records leaves exported and downloaded files intact.

### Private notes

The extension stores both account IDs and handles, your notes, groups, revision IDs and update times in local IndexedDB until you delete the notes or uninstall the extension. Numeric IDs keep notes separate across accounts and username changes. Only the extension editor displays your notes. The extension never sends them to X, includes them in following exports or syncs them through the browser. Clearing a following list preserves notes. Anyone using this browser profile can read them.

### Post links

X Toolkit builds links locally and writes only the selected format to the clipboard. Copying does not contact FXTwitter or VXTwitter. Opening a third-party link or pasting it into an app that fetches previews can send the post address to that service.

### AI reply assistant

Off by default. Explicit requests send selected text, writing preferences and configured authentication directly to your provider. Remote endpoints require HTTPS. HTTP is allowed only on loopback. Extension storage keeps preferences, recent language choices and aggregate usage locally. Session keys expire when the browser session ends. Persistent keys are readable on this device. Delete a provider and save to clear its credentials. Drafts and results stay in editor memory. Provider retention and pricing depend on your agreement. You can require confirmation before each generation, disable local usage tracking by model, and clear usage and recent languages.

### Account visibility

Once you open a report, the extension saves matching reply pages and scroll progress in the same window before you read the results. After a reload, refresh the same X conversation tab to load more replies. For the same identified viewer, the other sort stays available. When the reported total is unchanged, the longer saved list remains visible while X reloads earlier pages. The new list replaces it when it catches up, reaches the end or shows a restriction.

Reopen the report from the same profile tab in the same window after reloading the extension. In normal windows the extension temporarily saves profile flags, viewer and account names and IDs, sample and reply IDs, positions, list sources and diagnostics for up to 12 recent observations per mode. Recovery expires 15 minutes after the last update or when the profile tab closes. Reply excerpts and API data are excluded.

Reports are parsed locally without uploads. Saving keeps the alias, period, counts and label descriptions in extension storage until you select a saved summary and delete it. The original file and post IDs are excluded.

Automatic visibility checks use your current X session to request profiles, search results, suggestions and conversations in temporary background tabs. The extension saves the requested post and reply counts on this device. Results stay in the panel or report where you started the check.

Each open X tab keeps up to 12 observations of search suggestions, Latest results and direct replies in memory. The Read open tabs option uses matching data from the last 15 minutes in the current window without network requests. Clearing the results clears the display. Close the source tabs to discard the observations.

Manual checks open normal X pages. X receives the searches and page requests. Clear results in the tool and close the check tabs to discard them.

X API checks are off by default. After confirmation, the extension sends your developer Bearer Token, handle and any sampled parent IDs directly to api.x.com over HTTPS. The token is used for one run and never saved. Closing the panel cancels the run and clears API results. The optional browser permission is shared with profile archives.

### What the extension does

X Toolkit is an independent browser extension maintained by ntnyq. It helps you save images, videos, GIFs, and supported live replays from X / Twitter. It does not bypass login or access restrictions.

### Information processed on your device

The extension processes information from the current X / Twitter page to find media and provide download controls. This includes the page or post URL, post ID, post text, the author's username, the post's creation date when available, media identifiers, original post IDs and authors, image URLs, descriptions, availability, durations, MP4 URLs, resolutions, bitrates, and HLS playlist URLs. Author usernames may identify individuals. The extension does not use them to identify or profile the person who installed the extension.

A script observes eligible responses to requests that the X page already makes. It does not make its own requests to X's private API. It extracts media-related post data and excludes direct-message API paths. Home and List responses also supply public post IDs, author handles, repost and quote metadata, and media IDs for timeline matching. The extension also reads public post data embedded in post and profile pages as they load. A direct MP4 URL exposed by a page video player may also be used. Replay detection reads the broadcast ID, media identifier, and HLS playlist URL exposed by the page. The extension does not extract or store passwords, authentication cookies, or login tokens.

Detected posts are held in page memory, with a cache of up to 250 posts. The extension does not create a general history of websites you visit.

### Information stored locally

The extension uses local extension storage for your preferred quality, concurrency limit, save-location prompt preference, filename template, appearance setting, and floating button position. It also stores records of downloads it initiated: queue identifiers, task creation times, queue states, byte counts, browser download IDs, requested filenames, direct MP4 URLs, post IDs, media IDs and indexes, and author/date metadata when available. These records reflect download actions you requested and allow history search, duplicate reminders, queue restoration, pause/resume, cancellation, and retry after the background service worker restarts.

Queue records for HLS videos, images and GIFs include media and post identifiers, format, task progress and relevant tab IDs. HLS records also include the quality preference or selected resolution and bitrate. Playlist and segment URLs are excluded from queue storage.

Image and GIF sources are kept in extension session storage. Image sources are removed after a successful save or when their record is removed. Failed and cancelled images can be retried during the session. GIF sources are removed when the conversion tab closes. Local records store the saved image size and a SHA-256 digest of the original image URL or GIF identifier for duplicate reminders. Earlier versions kept up to 250 entries per format with the image URL or GIF identifier, native download ID and local Blob URL. The extension checks these entries for compatibility and removes matching entries after a successful save.

The extension queries the browser for the state, filename, and byte counts of its recorded download IDs. It verifies the download's extension ID and original URL before using the result. Settings and records are not synchronized through the extension's storage.sync API.

### Follow relationships

When any option is on, the extension reads existing X responses and caches account and target IDs, target handles, follow directions, follower counts and timestamps locally. The cache holds up to 1,500 records across accounts. Records expire after 24 hours and are pruned on writes, at startup and daily. Private windows use tab memory only.

Manual sync stores IDs, handles, names, avatar URLs, verification flags, follower counts, relationships, follow-back history, sync times, allowlist entries and up to 1,000 recent changes per account in local IndexedDB. Clear account data removes these records. Private windows do not support sync. Displaying avatars requests images from X. Exported files are managed separately.

During sync, local IndexedDB also stores partial list pages, pagination cursors, the account, sync settings and progress for manual recovery. Completion, cancellation, failed validation or clearing the corresponding account removes these temporary records.

Confirmed batches use X’s own unfollow controls. Local IndexedDB keeps the last 1,000 attempts per account, including target ID, handle, time, attempt ID and result. Clearing account data also deletes these records.

Local IndexedDB stores the signed-in account, list sync time, target IDs and handles, settings and progress for an unfinished batch. Finishing or cancelling the batch or clearing account data deletes this checkpoint.

### Reader mode

Reader mode is off by default. Post bodies, author details, formatting and reply relationships stay in tab memory. The reader displays media and avatars from X and copies text only when you choose Copy text. Reading preferences are local. With position saving enabled, IndexedDB stores the account ID, entry and branch post IDs, scroll fraction and update time for up to 90 days and 2,000 entries per account. Clear positions in Browsing and reading. Private windows and unverified accounts use only temporary positions.

### Reply keywords

The extension reads reply relationships, public handles, names and bios from detail responses already loaded by X. These fields are cached in tab memory. Filtering is off by default. Rules and allowed handles are saved in local extension storage and included in manual JSON exports. Matching runs locally.

### Hidden ad statistics

When a post filter is on, X Toolkit matches promotion markers in existing X responses to outer post IDs in the same feed. This adds no requests. IDs stay in page memory. Diagnostics store counts, validated entry types, sanitized nested field paths and JSON types locally. Unknown path segments appear as *. Field values, URLs, search terms and request bodies are excluded.

Counters and the review deadline stay on this device. Counts are grouped by placement and detection method. Session counts reset when the browser session ends. All-time counts remain until cleared. Post IDs used for deduplication stay in page memory. Reloading the page can count an ad again. No ad content or account names are stored in these statistics.

### Timeline duplicates

Filtering is off by default. Current timeline comparisons use tab memory. Browser session comparisons use extension session storage per account. The 24-hour, 7-day and 30-day options store account IDs, occurrence and matching digests, repost flags and timestamps in local IndexedDB. Expired entries are ignored and removed at startup and daily. This filter does not save post text or send fingerprints to a server.

### Read marks and playback positions

Both options are off by default and independent of browsing history. When enabled, they use local IndexedDB per X account. On first use, read marks include recent visits from active browsing history. Read marks store account and post IDs and read times for 7, 30 (default) or 90 days, up to 50,000 posts. Playback records store account, post and media identifiers, position, duration and update time for 90 days, up to 2,000 videos. Clear them in Browsing and reading or Video player settings. Startup and daily cleanup remove expired records even when tracking is off.

### Interaction Circle

On request, background tabs read X activity and may mark notifications as read. Interaction IDs, post IDs, times, direction, type, public handles, avatar URLs and scan progress stay in local IndexedDB per account for 90 days. Clear records under source coverage. With optional access, the page fetches avatars from pbs.twimg.com without credentials or redirects. PNG files are generated locally. Each scan may open up to five X profiles in background tabs to find missing avatar URLs.

### Optional X browsing history

History is off by default for each X account. The extension matches the account ID and handle already provided by X against the signed-in navigation. It uses no login credentials for this check. Recording stops when the account cannot be confirmed. It excludes private windows, direct messages and promoted posts. The extension does not request access to your browser's history.

When enabled, history records a post after at least half of the shorter of the post and viewport heights is visible for 1.5 continuous seconds in the focused tab. Opening the main post on a detail page counts immediately when visible. Optional manual playback markers require three seconds of playback or the end of a shorter video. Autoplay is excluded.

Extension-local IndexedDB stores per-account preferences, daily visits, reading positions and links to eligible downloads. Visits include the account ID, post ID, author when available, times, page category and media metadata. You may save a text excerpt of up to 280 characters. History excludes search terms, media URLs and playlists. Anyone with access to the same browser profile can select stored accounts and view their records. Selecting media reopens the original post on X to check availability.

In Settings → Browsing history, turn off recording, clear excerpts or play markers, or delete visits by date or account. You can also pause recording and remove individual posts on the history page. History keeps up to 10,000 daily entries per account for 7, 30 (default) or 90 calendar days. The extension checks for expired visits at browser startup and schedules a daily check at local midnight, including while recording is paused or off. Deleting visits preserves downloads, archives, saved files and browser history. Removing a download record removes its status from linked visits.

### Profile archives

When you start a task, the extension stores its target account ID and name, settings, post IDs and relationships, dates, media fingerprints, collection checkpoints, file paths relative to the downloads folder, status, size and available download IDs in extension-local IndexedDB. Post text is optional. Session storage holds temporary media sources for pending work and retries, subject to capacity limits. Delete a task or clear an account under My archives to remove records. The extension retains archive data until deletion or uninstall and retains file indexes referenced by other tasks. Clearing ordinary download history leaves the archive intact. Exported files and browser history are managed separately.

Page collection observes public profile responses as you browse. Online previews load images from pbs.twimg.com using temporary session URLs. Local import reads selected X archive files on your device, excludes direct messages and saves matched attachments locally. Neither method needs API credentials. Offline indexes make no network requests. Manifest files can contain account names, post links, file information and any selected text. Review them before sharing.

If you explicitly enable X API collection, the extension sends your developer application's Bearer Token, the target ID or author query, time range and pagination parameters directly to api.x.com over HTTPS. X may charge your developer account. The token stays in memory for the active operation. Clearing API access stops collection and removes the optional host permission. Revoke credentials with X. Follow the [X Developer Policy](https://docs.x.com/developer-terms/policy) when retaining API content, including updating or deleting affected local records and exports when source content changes or is removed.

### Network requests and sharing

The extension has no developer-operated data collection server and contains no advertising or analytics tracking. It does not upload post information, local preferences, or download records to the developer or to third-party parsing/download services. The developer does not sell this data or use it for advertising, profiling, or credit decisions.

The panel loads thumbnails from pbs.twimg.com. With optional host access, the image task fetches photos and covers from that HTTPS host without credentials or redirects, then saves the bytes locally.

Opening the media panel or using quick download can fetch a captured HLS playlist from video.twimg.com over HTTPS to compare resolutions and bitrates. Segment requests begin only when a download starts.

When you request a direct download, the browser connects to video.twimg.com over HTTPS. For HLS videos in posts, it fetches playlists and segments over HTTPS from video.twimg.com. For a live replay, it retrieves the requested playlist and segments over HTTPS from video.twimg.com or prod-fastly-p.video.pscp.tv. As with a normal connection, the destination receives the requested URL and network information such as your IP address, along with any request metadata the browser sends. X handles those requests under its own policies. Opening X or a post link from the extension also navigates to X. The extension does not add authentication credentials extracted from the page to download requests.

An HLS video or replay task uses temporary files in the extension’s origin-private file system and removes them after the save, cancellation, or a failed attempt. Interrupted browser sessions can leave files that are cleared when the next HLS download starts. Playlist URLs stay in memory and are excluded from extension download records.

Downloaded files are stored in the location selected by you or your browser. Normal browser download history is managed by the browser separately from the extension's local records.

### Retention and deletion

In-memory detected-post data is discarded when the page is reloaded or closed. Local preferences and download records can remain across browser sessions. The extension retains the newest 200 finished records alongside up to 1,000 queued, active, or paused tasks; older finished records are automatically removed. This is a count-based cleanup mechanism, not a fixed time-based expiration.

You can search and clear finished records under Downloads. Clearing records removes their duplicate reminders and retains saved files and browser history. Clearing all finished records without filters also clears reminders from earlier versions. You can change preferences in Settings. Removing the extension removes its local extension storage through the browser. Removing the extension does not delete downloaded video files, erase the browser's own download history, or necessarily stop a download already handled by the browser. Manage those separately using your file manager and browser download controls. Clearing browser download history is not a substitute for clearing extension storage.

### Limited use and security

The extension uses the information described above only to provide its media detection, saving, customization, optional X browsing history, and download management features. Its use of information received from Google APIs follows the Chrome Web Store User Data Policy, including the Limited Use requirements. It does not sell or transfer user data for unrelated purposes or use it to determine creditworthiness or eligibility for lending.

Direct download requests accept HTTPS MP4 URLs on video.twimg.com. HLS tasks restrict every playlist and segment to the captured HTTPS media host. Post videos use video.twimg.com. Live replays also support prod-fastly-p.video.pscp.tv. They fetch without credentials or redirects. Local data is stored using browser extension storage; the extension does not add its own encryption layer to that storage. Access to your browser profile and downloaded files depends on your device and browser security.

### Changes and contact

This policy may be updated when the extension's behavior changes. The revision date appears above. For questions about privacy or data handling, contact the developer through the Support section of this extension's Chrome Web Store listing. Do not post passwords, authentication tokens, or private post contents in public support messages.

## 简体中文

### 备份与同步

GitHub 同步向 api.github.com 发送令牌，私有仓库保存加密的偏好、白名单 ID 和包含移出操作的变更记录。Git 历史保留旧版本。本机保留加密的合并基线。仅在启用自动同步后，扩展才会将令牌和恢复密钥保存到本机扩展数据库。可访问此浏览器配置的人可能读取凭据。关闭自动同步会删除已保存的凭据。 WebDAV 仅向指定的 HTTPS 服务器发送用户名和密码。服务器保存同样的加密数据，可能保留历史版本。启用 WebDAV 自动同步后，扩展会在本机浏览器配置中保存目录地址、用户名、密码和恢复密钥。

导出的 JSON 为明文，可能暴露账号关联。导入文件后勾选范围，核对账号和差异，再确认导入。同名偏好采用文件中的值，白名单取并集，未匹配的 ID 会保留到后续扫描。导入不会发起关注或取关。

### 命令面板

命令面板 JSON 备份包含面板开关、快捷键、置顶顺序、隐藏命令及别名。使用次数和最近记录不会导出。文件仅在本机处理。

自定义搜索别名及对应的命令 ID 保存在本机，同一浏览器配置中的 X 账号共用。留空保存可移除对应记录。

命令快捷键仅在本机保存命令标识和用户指定的组合键，同一浏览器配置中的 X 账号共用。清除绑定会移除对应记录。

置顶操作只在本机保存有序的命令标识，同一浏览器配置中的 X 账号共用。取消置顶会移除对应标识。置顶与使用频率排序相互独立。

按使用频率排序默认关闭。开启后，排序仅在本机保存命令标识、固定场景类别（播放器、已聚焦的帖子、帖子详情、个人主页或其他）和使用次数，不记录网址、用户名或搜索词，同一浏览器配置中的 X 账号共用。隐私窗口跳过计数和排序。搜索时优先考虑匹配度。关闭后停止计数，恢复默认顺序，保留已有次数。

「最近使用」默认关闭。开启后仅在本机按顺序保存最近成功执行的 5 条不同命令的标识，同一浏览器配置中的 X 账号共用，隐私窗口跳过记录和展示。关闭后停止记录并隐藏列表，已有记录可单独清空。

### 书签库

仅在用户主动收集后，扩展按账号数字 ID 将帖子正文、作者、链接、时间、分组、媒体清单和本地任务关联保存在本机 IndexedDB。媒体候选地址一小时后失效。同一浏览器配置的使用者可查看书签库。扩展不进行浏览器同步，不发送给 AI，也不修改 X 书签。在**设置 → 书签与备份**中按账号清除，或卸载扩展。JSON 为明文，包含个人收藏，媒体文件需另行复制。清除记录后仍保留已导出和下载的文件。

### 私人备注

扩展将双方的账号 ID 和用户名、备注、分组、版本标识及更新时间保存在本机 IndexedDB 中，直至删除备注或卸载扩展。备注按双方的数字 ID 关联，更改用户名后仍归属原账号。备注正文仅在扩展的独立界面中显示，不会发送给 X、写入关注名单导出文件或通过浏览器同步。清除关注名单会保留备注。能使用同一浏览器配置文件的人都可以查看备注。

### 分享帖子链接

扩展在本地生成链接，只将所选格式写入剪贴板。复制时不会访问 FXTwitter 或 VXTwitter。打开第三方链接或将链接粘贴到会自动生成预览的应用时，对应服务可能收到帖子地址。

### AI 回复助手

功能默认关闭。主动请求时，扩展将所选文本、表达偏好和配置的认证信息直接发送至所选服务商。远程接口使用 HTTPS，仅回环地址允许 HTTP。扩展在本地保存偏好、最近使用的语言和用量汇总。会话密钥在浏览器会话结束后失效，本地保存的密钥可在本机读取。删除服务商并保存可清除对应凭据。草稿和结果仅保留在编辑器内存中。服务商的数据保留和收费规则以服务协议为准。可开启每次生成前确认，关闭按模型统计本地用量，或清除用量和最近使用的语言。

### 账号可见性

打开报告后，扩展会自动保存同一窗口内匹配原帖的回复分页结果和滚动状态，无需先读取结果。重载后，刷新原会话标签页即可重新加载回复。确认是同一观察账号后，扩展会保留另一种排序的结果。原帖回复总数未变时，重新加载前几页期间保留已保存的较长列表。新列表达到原有条数、加载到底或遇到访问限制时，以新结果为准。

重载扩展后，在同一窗口从原个人主页标签页重新打开报告。普通窗口会在本机暂存主页标记、观察账号和目标账号的用户名与 ID、样本和回复 ID、排名、列表来源及诊断信息，每种检测方式最多恢复最近 12 组记录。记录在最后更新 15 分钟后过期，关闭原个人主页标签页时删除。回复摘要和 API 数据不写入恢复记录。

报告在本机解析，无需上传。主动保存后，扩展在本地保留别名、报告周期、统计数和标签说明，直至你选中已保存的摘要并删除。原始文件和帖子 ID 不会保存。

自动检测使用当前 X 会话，通过临时后台标签页向 X 请求个人主页、搜索结果、搜索建议和对话数据。扩展在本机保存设定的帖子数和回复数。结果仅在启动检测的面板或报告页中显示。

每个 X 标签页在内存中保留最多 12 组搜索建议、最新搜索结果和直接回复记录。读取已打开的标签页时仅读取当前窗口近 15 分钟的匹配数据，不发起网络请求。清空结果会清除当前显示，关闭来源标签页可释放对应记录。

手动补充检测会打开普通 X 页面，搜索和页面请求由 X 接收。清空检查结果并关闭检查标签页即可释放这些数据。

官方 API 增强检测默认关闭。确认查询后，扩展通过 HTTPS 将你提供的开发者 Bearer Token、目标用户名和样本原帖 ID 直接发送至 api.x.com。令牌仅用于本次查询，不保存。关闭增强检测会中止查询并清空 API 结果。可选主机权限与主页归档共用。

### 扩展用途

X 工具箱是由 ntnyq 维护的独立浏览器扩展，用于保存你有权访问的 X / Twitter 图片、视频、动图和受支持的直播回放，不绕过登录或访问限制。

### 在设备上处理的信息

扩展读取当前 X / Twitter 页面中的媒体相关信息，以检测媒体并提供下载入口，包括页面或帖子链接、帖子 ID、帖子文字、作者用户名、可用的发帖日期、媒体 ID、原帖 ID 和原作者、图片地址、描述、可用状态、时长、MP4 地址、分辨率、码率和 HLS 播放列表地址。作者用户名可能识别个人；扩展不会据此识别安装者或建立安装者画像。

捕获脚本观察 X 页面本身已发起请求的符合条件的响应，不自行请求 X 私有 API，提取媒体相关帖子信息，并排除直接消息 API 路径。首页和列表响应还提供用于去重的公开帖子 ID、作者用户名、转帖和引用信息及媒体 ID。加载帖子和个人主页时，扩展也会读取页面内嵌的公开帖子数据。页面播放器提供的 MP4 直链也可作为补充来源。回放检测读取页面已经获取的直播 ID、媒体标识和 HLS 播放列表地址。扩展不提取或保存密码、认证 Cookie 或登录令牌。

已检测帖子保存在当前页面内存中，最多缓存 250 条，不建立全站浏览历史。

### 本地保存的信息

扩展在本地扩展存储中保存画质偏好、并发数量、是否每次选择保存位置、文件名模板、外观设置和悬浮球位置。还会保存本扩展发起的下载记录，包括队列标识、任务创建时间、队列状态、字节数、浏览器下载 ID、请求的文件名、MP4 直链、帖子 ID、媒体 ID 和序号以及可用的作者和日期信息。这些记录反映你发起的下载操作，用于搜索记录、重复下载提醒、后台服务重启后恢复队列及进度、暂停、继续、取消和重试。

HLS 视频、图片和 GIF 的队列记录包含媒体和帖子标识、格式、任务进度及相关标签页 ID。HLS 记录还包含画质偏好或所选分辨率与码率。队列不保存播放列表和分片地址。

图片和 GIF 来源地址保存在扩展会话存储中。图片保存成功或移除记录后会清理对应的来源地址。失败或取消的图片可在本次会话中重试。GIF 来源地址在关闭转换页时清理。扩展在本地记录图片实际保存的尺寸档位，并保存原图地址或 GIF 标识的 SHA-256 摘要用于查重。旧版扩展为每种格式分别保留最多 250 条记录，包含图片地址或 GIF 标识、浏览器下载 ID 和本地 Blob 地址。扩展兼容读取这些记录，文件保存成功后清理匹配的旧记录。

扩展按自身记录的下载 ID 向浏览器查询状态、文件名和字节数，并核对下载所属的扩展 ID 和原始地址后才使用查询结果。设置和任务记录不会通过扩展的 storage.sync API 同步。

### 阅读模式

阅读模式默认关闭。正文、作者信息、排版和回复关系仅缓存在标签页内存中。阅读器显示来自 X 的媒体和头像，点击「复制全文」时才将文字写入剪贴板。阅读偏好保存在本机。开启「记住阅读位置」后，本机 IndexedDB 保存账号 ID、入口和分支帖子 ID、滚动比例及更新时间，每个账号最多 2,000 条，保留 90 天。可在「浏览与阅读」清除。隐私窗口和无法确认账号的页面仅临时记忆阅读位置。

### 关注关系

任一开关开启时，扩展从 X 已加载的响应中读取数据，在本地按账号缓存登录账号和目标用户的 ID、目标用户名、关注方向、粉丝数及时间戳。所有账号合计最多缓存 1,500 条，24 小时后过期，写入时、浏览器启动时和每天清理过期记录。隐私窗口仅使用标签页内存。

手动同步会按账号在本地 IndexedDB 保存用户 ID、用户名、昵称、头像网址、认证标记、粉丝数、关注状态、回关历史、同步时间、白名单和最近 1,000 条变化记录。选择「清除此账号的数据」可删除这些记录。隐私窗口不提供同步功能。显示头像时会向 X 请求图片。已导出的文件需单独管理。

同步期间，扩展还会在本地 IndexedDB 暂存已读取的名单分页、分页游标、账号、同步设置和进度，供中断后手动继续。同步完成、取消、校验失败或清除对应账号数据时会删除这些临时数据。

确认后，扩展通过 X 原生按钮取关。本地 IndexedDB 按账号保留最近 1,000 条取关记录，包括目标用户 ID、用户名、时间、操作 ID 和结果。清除账号数据时一并删除。

未完成批次的登录账号、名单同步时间、目标 ID 和用户名、执行设置及进度会保存在本地 IndexedDB。批次结束、取消或清除账号数据时删除这份进度。

### 评论区关键词过滤

扩展从 X 已加载的帖子详情响应读取回复关系、公开用户名、显示名称和简介，在标签页内存中缓存。过滤默认关闭。关键词规则和白名单保存在扩展本地存储中，手动导出的 JSON 文件包含这些设置。匹配在本机完成。

### 广告隐藏统计

开启推广帖过滤后，工具箱会将 X 已加载的接口响应中的推广标记与同一时间线的外层帖子 ID 匹配。此过程无需额外请求。诊断在本机保存计数、校验后的条目类型、脱敏的嵌套字段路径和 JSON 类型。未知路径片段显示为星号。不会保存字段值、请求地址、搜索词或请求正文。

本机保存按广告类型和识别依据汇总的计数，以及临时显示的截止时间。本次浏览计数在浏览器会话结束时清零，累计计数保留至手动清空。去重用的帖子 ID 只在页面内存中使用，刷新后同一广告可能再次计数。统计不保存广告内容或账号名称。

### 时间线重复内容过滤

过滤默认关闭。当前时间线使用标签页内存，本次浏览会话按账号使用扩展会话存储。选择 24 小时、7 天或 30 天时，本机 IndexedDB 保存账号 ID、条目标识和匹配内容的摘要、转帖标记及时间。过期记录不参与比较，在启动和每日清理时删除。过滤功能不保存帖子正文，不向服务器发送摘要。

### 已读记录和播放进度

两项功能默认关闭，独立于浏览历史。启用后按 X 账号在本机 IndexedDB 中存储。首次使用时会导入正在记录的浏览历史中保留期内的已读帖子。已读记录包含账号 ID、帖子 ID 和阅读时间，最多 50,000 条，保留 7、30（默认）或 90 天。播放进度包含账号、帖子和媒体标识、播放位置、时长和更新时间，最多 2,000 条，保留 90 天。可分别在「浏览与阅读」和「视频播放器」中清除。关闭功能后仍会在启动和每日清理时删除过期记录。

### 互动圈

按需打开后台标签页读取 X 互动，通知可能标为已读。账号和帖子 ID、互动时间、方向、类型、公开用户名、头像地址与采集进度按账号保存在本机 IndexedDB，保留 90 天。可在来源覆盖中清除记录。获得可选权限后，页面从 pbs.twimg.com 加载头像，请求不携带凭据、不跟随重定向。PNG 在本机生成。 每次采集最多在后台打开 5 个 X 个人资料页，补充缺失的头像地址。

### 可选的 X 浏览历史

每个 X 账号的浏览历史默认关闭。扩展使用 X 页面已有的账号 ID 和用户名核对登录账号的导航信息，核对过程无需登录凭据。账号无法确认时停止记录。记录范围排除隐私窗口、私信和推广内容。扩展不申请浏览器历史记录权限。

开启后，在前台标签页中，帖子可见高度连续 1.5 秒达到帖子高度和视口高度中较小值的一半时，扩展记录该帖。详情页主帖在前台显示时直接记录。可选的视频播放标记仅记录手动播放满 3 秒或播放至结束的短视频，排除自动播放。

扩展在本机 IndexedDB 中按账号保存偏好、每日浏览记录、阅读位置和可核对的下载关联。记录包含账号 ID、帖子 ID、可用的作者信息、时间、页面类别和媒体元数据，可选保存最多 280 个字符的正文摘要。浏览历史不保存搜索词、媒体地址或播放列表。能使用同一浏览器配置文件的人可以选择已保存的账号并查看记录。选择媒体时会打开 X 原帖，重新检查媒体是否可用。

在“设置 → 浏览历史”中可以关闭记录、单独清除摘要或播放标记、按日期或账号清理记录。浏览历史页支持暂停记录和移除单帖。每个账号最多保留 10,000 条按日合并的记录，保留期限可选 7、30 或 90 个日历日，默认 30 天。扩展在浏览器启动时检查到期记录，并安排在每天本地时间零点清理。暂停或关闭记录后仍会执行清理。清理浏览历史保留下载记录、归档、已保存文件和浏览器历史。移除下载记录会同步移除对应的下载状态。

### 主页归档

主动启动任务后，扩展在本地 IndexedDB 中保存目标账号 ID 和用户名、设置、帖子 ID 与关联关系、日期、媒体摘要、检查点、文件相对路径、状态、大小和可用的下载 ID。正文按选择保存。会话存储在容量限制内保留待下载和重试所需的临时媒体来源。记录保留至你在“归档记录”中删除任务、清理账号或卸载扩展。其他任务引用的文件索引会保留。清理普通下载记录会保留归档。导出文件和浏览器历史由你单独管理。

页面收集读取手动浏览时加载的主页响应。在线预览使用当前会话的临时地址从 pbs.twimg.com 加载图片。本地导入在设备上解析所选 X 数据包中的帖子与关联附件，排除私信。两种方式都无需 API 凭据。离线索引不发起网络请求。清单可能包含用户名、原帖链接、文件信息和勾选保存的正文，分享前请检查内容。

主动选择 X 官方接口后，扩展通过 HTTPS 将你提供的应用 Bearer Token、目标 ID 或作者查询条件、时间范围和分页参数直接发往 api.x.com。X 可能向开发者账号收费。令牌仅在任务运行期间保存在内存中。清除接口授权可停止接口收集并移除可选主机权限，令牌可在 X 开发者控制台撤销。保留接口数据时请遵守 [X 开发者政策](https://docs.x.com/developer-terms/policy)，包括在原内容变更或移除时及时更新或删除受影响的本地记录和导出文件。

### 网络请求与信息共享

扩展没有开发者运营的数据收集服务器，不包含广告或分析追踪。不将帖子信息、偏好或下载记录上传给开发者或第三方解析、下载服务；开发者不出售这些数据，也不将其用于广告、画像或信贷决策。

面板从 pbs.twimg.com 加载缩略图。获得该主机的可选权限后，图片任务通过 HTTPS 获取照片和封面，请求不携带凭据、不跟随重定向，文件在本地保存。

打开媒体面板或使用快捷下载时，扩展可能通过 HTTPS 从 video.twimg.com 读取页面已捕获的 HLS 播放列表，用于比较分辨率和码率。下载开始后才请求媒体分片。

下载直链时，浏览器通过 HTTPS 连接 video.twimg.com。下载普通 HLS 视频时，浏览器通过 HTTPS 从 video.twimg.com 获取播放列表和分片。下载直播回放时，浏览器通过 HTTPS 从 video.twimg.com 或 prod-fastly-p.video.pscp.tv 获取所请求的播放列表和媒体分片。与普通网络连接相同，目标服务器会接收请求 URL、IP 地址等网络信息以及浏览器发送的请求元数据。X 根据其自身政策处理这些请求。从扩展打开 X 或帖子链接也会导航到 X。扩展不会从页面提取认证凭据并添加到下载请求中。

HLS 视频和直播回放任务在扩展的源私有文件系统中使用临时文件，并在保存、取消或失败后清理。浏览器会话中断时，遗留的文件会在下次启动 HLS 下载时清理。播放列表地址仅保存在内存中，不写入扩展下载记录。

媒体文件保存到你或浏览器选择的位置。浏览器自身的下载历史由浏览器独立管理，不等同于扩展的本地任务记录。

### 保存期限与删除

刷新或关闭页面后，页面内存中的帖子缓存会被释放。本地设置和下载记录可能跨浏览器会话保留。扩展保留最新 200 条已结束记录及最多 1,000 个等待、下载中或暂停的任务，较早的已结束记录会自动清理。这是按数量触发的清理，不是按固定天数到期。

你可以在“下载记录”中搜索和清理已结束的记录。清理记录时会移除对应的重复下载提醒，保留已保存文件和浏览器下载历史。未设置筛选条件时，批量清理也会移除旧版扩展保留的提醒。你可以在设置页修改偏好。卸载扩展会通过浏览器移除该扩展的本地存储，但不会删除已下载视频、清除浏览器自身的下载历史，也不一定会终止已经交给浏览器执行的下载。请分别使用文件管理器及浏览器下载管理功能处理这些内容。清除浏览器下载历史不等于清除扩展存储。

### 有限使用与安全

上述信息仅用于媒体检测、保存、设置定制、可选的 X 浏览历史和下载管理。扩展对从 Google API 获得信息的使用遵循 Chrome Web Store 用户数据政策及有限使用要求，不为无关用途出售或转让数据，不用于判断信用状况或贷款资格。

直链下载请求只接受 video.twimg.com 的 HTTPS MP4 地址。HLS 任务逐一校验播放列表及分片是否来自捕获的同一 HTTPS 主机，获取时不使用凭据或重定向。普通视频仅支持 video.twimg.com，直播回放还支持 prod-fastly-p.video.pscp.tv。本地数据使用浏览器扩展存储保存，扩展未额外实现存储加密。浏览器配置及下载文件的访问保护依赖你的设备和浏览器安全措施。

### 更新与联系

当扩展行为发生变化时，本政策可能更新，修订日期见文首。如有隐私或数据处理问题，请通过本扩展 Chrome Web Store 页面中的支持入口联系开发者。请勿在公开支持信息中发布密码、认证令牌或私人帖子内容。

## 繁體中文

### 備份與同步

GitHub 同步向 api.github.com 傳送權杖，私人儲存庫保存加密的偏好、白名單 ID 和包含移除操作的變更記錄。Git 歷史保留舊版本。本機保留加密的合併基準。僅啟用自動同步後，擴充功能才會將權杖與復原金鑰儲存到本機擴充功能資料庫。可存取此瀏覽器設定檔的人可能讀取憑證。關閉自動同步會刪除已儲存的憑證。 WebDAV 僅向指定的 HTTPS 伺服器傳送使用者名稱與密碼。伺服器儲存相同的加密資料，可能保留歷史版本。啟用 WebDAV 自動同步後，擴充功能會在本機瀏覽器設定檔儲存目錄網址、使用者名稱、密碼與復原金鑰。

匯出的 JSON 為明文，可能揭露帳號關聯。匯入後勾選範圍，核對帳號與差異後確認。同名偏好採用檔案中的值。白名單取聯集，保留未符合的 ID 供後續掃描。匯入不會追蹤或取消追蹤。

### 命令面板

命令面板 JSON 備份包含面板開關、快捷鍵、置頂順序、隱藏命令及別名。使用次數與最近紀錄不會匯出。檔案僅在本機處理。

自訂搜尋別名及對應命令 ID 儲存在本機，同一瀏覽器設定檔中的 X 帳號共用。留空儲存可移除對應記錄。

命令快速鍵僅在本機儲存命令識別碼和指定的組合鍵，同一瀏覽器設定檔中的 X 帳號共用。清除綁定會刪除對應紀錄。

置頂只在本機儲存依序排列的命令識別碼，同一瀏覽器設定檔中的 X 帳號共用。取消置頂會移除對應的識別碼。置頂與使用頻率排序彼此獨立。

依使用頻率排序預設關閉。開啟後，排序僅在本機儲存命令識別碼、固定情境類別（播放器、已聚焦的貼文、貼文詳情、個人檔案或其他）及使用次數，不記錄網址、使用者名稱或搜尋字詞，同一瀏覽器設定檔中的 X 帳號共用。隱私視窗略過計數與排序。搜尋時優先考慮符合程度。關閉後停止計數，恢復預設順序，保留已有次數。

「最近使用」預設關閉。開啟後僅在本機依序儲存最近成功執行的 5 個不同命令的識別碼，同一瀏覽器設定檔的 X 帳號共用，隱私視窗不記錄也不顯示。關閉後會停止記錄並隱藏清單，既有紀錄可單獨清空。

### 書籤庫

僅在使用者主動收集後，擴充功能依帳號數字 ID 將貼文內文、作者、連結、時間、群組、媒體清單及本機工作關聯儲存於本機 IndexedDB。媒體來源網址一小時後失效。同一瀏覽器設定檔的使用者可檢視書籤庫。擴充功能不會透過瀏覽器同步、傳送至 AI 或修改 X 書籤。可在**設定 → 書籤與備份**依帳號清除，或解除安裝擴充功能。JSON 為明文且包含個人收藏，媒體檔案需另外複製。清除紀錄會保留匯出與下載的檔案。

### 私人備註

擴充功能將雙方的帳號 ID 和使用者名稱、備註、群組、版本識別碼與更新時間儲存在本機 IndexedDB，直到刪除備註或解除安裝。備註依雙方的數字 ID 區分，變更使用者名稱後仍屬於原帳號。備註內容只在擴充功能的獨立介面中顯示，不會傳送給 X、匯出至追蹤名單或透過瀏覽器同步。清除追蹤名單會保留備註。使用同一瀏覽器設定檔的人都可查看。

### 分享貼文連結

擴充功能在本機產生連結，只將所選格式寫入剪貼簿。複製時不會連線至 FXTwitter 或 VXTwitter。開啟第三方連結或將連結貼到會自動產生預覽的應用程式時，該服務可能收到貼文網址。

### AI 回覆助手

功能預設關閉。主動請求時，擴充功能將所選文字、表達偏好與設定的驗證資訊直接傳送至所選服務商。遠端介面使用 HTTPS，僅回送位址允許 HTTP。本機儲存偏好、最近使用的語言與用量統計。工作階段金鑰在瀏覽器工作階段結束後失效，本機儲存的金鑰可在本機讀取。刪除服務商並儲存可清除對應憑證。草稿與結果僅保留在編輯器記憶體中。服務商的資料保留與收費規則依服務協議而定。可開啟每次產生前確認、關閉依模型統計本機用量，或清除用量與最近使用的語言。

### 帳號可見性

個人檔案標記僅保留在記憶體。報告在本機解析，無需上傳。主動儲存後，擴充功能會在本機保留別名、報告期間、統計數和標籤說明，直到你選取已儲存的摘要並刪除。原始檔案和貼文 ID 不會儲存。

自動檢查會使用目前的 X 工作階段，透過暫時的背景分頁向 X 請求個人檔案、搜尋結果、搜尋建議和對話資料。擴充功能會在本機儲存設定的貼文和回覆數量。結果只會顯示在啟動檢查的面板或報告頁。

每個 X 分頁在記憶體中保留最多 12 組搜尋建議、最新搜尋結果和直接回覆紀錄。讀取已開啟的分頁時僅讀取目前視窗近 15 分鐘內符合的資料，不發送網路請求。清除結果會清除目前顯示，關閉來源分頁可釋放對應紀錄。

手動補充檢查會開啟一般 X 頁面，搜尋和頁面請求由 X 接收。工具僅在記憶體中保留檢視帳號的名稱和 ID、貼文 ID 和排序位置。清除結果並關閉檢查分頁即可釋放這些資料。

官方 API 加強檢查預設關閉。確認查詢後，擴充功能透過 HTTPS 將你提供的開發者 Bearer Token、目標使用者名稱和樣本原貼文 ID 直接傳送至 api.x.com。權杖僅用於本次查詢，不儲存。關閉加強檢查會停止查詢並清除 API 結果。選用的主機權限與個人檔案封存共用。

### 擴充功能用途

X 工具箱是由 ntnyq 維護的獨立瀏覽器擴充功能，用於儲存你有權存取的 X / Twitter 圖片、影片、動態圖片和受支援的直播回放，不繞過登入或存取限制。

### 在裝置上處理的資訊

擴充功能讀取目前 X / Twitter 頁面中的媒體相關資訊，以檢測媒體並提供下載入口，包括頁面或貼文連結、貼文 ID、貼文文字、作者使用者名稱、可用的發帖日期、媒體 ID、原貼文 ID 和原作者、圖片地址、描述、可用狀態、時長、MP4 地址、解析度、位元速率和 HLS 播放列表地址。作者使用者名稱可能識別個人；擴充功能不會據此識別安裝者或建立安裝者畫像。

捕獲指令碼觀察 X 頁面本身已發起請求的符合條件的響應，不自行請求 X 私有 API，提取媒體相關貼文資訊，並排除直接訊息 API 路徑。首頁和列表響應還提供用於去重的公開貼文 ID、作者使用者名稱、轉帖和引用資訊及媒體 ID。載入貼文和個人個人檔案時，擴充功能也會讀取頁面內嵌的公開貼文資料。頁面播放器提供的 MP4 直鏈也可作為補充來源。回放檢測讀取頁面已經取得的直播 ID、媒體識別碼和 HLS 播放列表地址。擴充功能不提取或儲存密碼、認證 Cookie 或登入令牌。

已檢測貼文儲存在目前頁面記憶體中，最多快取 250 條，不建立全站瀏覽紀錄。

### 本機儲存的資訊

擴充功能在本地擴充功能儲存中儲存畫質偏好、併發數量、是否每次選擇儲存位置、檔名範本、外觀設定和浮動球位置。還會儲存本擴充功能發起的下載紀錄，包括佇列識別碼、任務建立時間、佇列狀態、位元組數、瀏覽器下載 ID、請求的檔名、MP4 直鏈、貼文 ID、媒體 ID 和序號以及可用的作者和日期資訊。這些記錄反映你發起的下載操作，用於搜尋記錄、重複下載提醒、背景服務重啟後恢復佇列及進度、暫停、繼續、取消和重試。

HLS 影片、圖片和 GIF 的佇列記錄包含媒體和貼文識別碼、格式、任務進度及相關分頁 ID。HLS 記錄還包含畫質偏好或所選解析度與位元速率。佇列不儲存播放列表和分片地址。

圖片和 GIF 來源地址儲存在擴充功能會話儲存中。圖片儲存成功或移除記錄後會清理對應的來源地址。失敗或取消的圖片可在本次會話中重試。GIF 來源地址在關閉轉換頁時清理。擴充功能在本地記錄圖片實際儲存的尺寸檔位，並儲存原圖地址或 GIF 識別碼的 SHA-256 摘要用於查重。舊版擴充功能為每種格式分別保留最多 250 條記錄，包含圖片地址或 GIF 識別碼、瀏覽器下載 ID 和本地 Blob 地址。擴充功能相容讀取這些記錄，檔案儲存成功後清理匹配的舊記錄。

擴充功能按自身記錄的下載 ID 向瀏覽器查詢狀態、檔名和位元組數，並核對下載所屬的擴充功能 ID 和原始地址後才使用查詢結果。設定和任務記錄不會通過擴充功能的 storage.sync API 同步。

### 閱讀模式

閱讀模式預設關閉。內文、作者資訊、排版和回覆關係僅快取在分頁記憶體中。閱讀器顯示來自 X 的媒體和頭像，按一下「複製全文」時才將文字寫入剪貼簿。閱讀偏好儲存在本機。開啟「記住閱讀位置」後，本機 IndexedDB 儲存帳號 ID、入口和分支貼文 ID、捲動比例及更新時間，每個帳號最多 2,000 條，保留 90 天。可在「瀏覽與閱讀」清除。隱私視窗和無法確認帳號的頁面僅臨時記憶閱讀位置。

### 留言關鍵字過濾

擴充功能從 X 已載入的貼文詳情響應讀取回復關係、公開使用者名稱、顯示名稱和簡介，在分頁記憶體中快取。過濾預設關閉。關鍵詞規則和白名單儲存在擴充功能本機儲存中，手動匯出的 JSON 檔案包含這些設定。匹配在本機完成。

### 追蹤關係

任一選項開啟時，擴充功能從 X 已載入的回應讀取資料，在本機依帳號快取登入帳號和目標使用者的 ID、目標使用者名稱、追蹤方向、跟隨者人數與時間戳記。所有帳號合計最多 1,500 筆，24 小時後過期，寫入時、瀏覽器啟動時和每天清理過期記錄。私密視窗僅使用分頁記憶體。

手動同步會依帳號在本機 IndexedDB 儲存使用者 ID、使用者名稱、暱稱、頭像網址、認證標記、跟隨者人數、追蹤狀態、回追歷史、同步時間、白名單與最近 1,000 筆變更記錄。選擇「清除此帳號的資料」可刪除這些記錄。私密視窗無法同步。顯示頭像時會向 X 請求圖片。匯出的檔案需另行管理。

同步期間，擴充功能也會在本機 IndexedDB 暫存已讀取的名單分頁、分頁游標、帳號、同步設定和進度，供中斷後手動繼續。同步完成、取消、驗證失敗或清除對應帳號資料時會刪除這些暫存資料。

確認後，擴充功能透過 X 原生按鈕取消追蹤。本機 IndexedDB 依帳號保留最近 1,000 筆取消追蹤記錄，包含使用者 ID、使用者名稱、時間、操作 ID 及結果。清除帳號資料時一併刪除。

未完成批次的登入帳號、名單同步時間、目標 ID 和使用者名稱、執行設定及進度會儲存在本機 IndexedDB。批次結束、取消或清除帳號資料時會刪除這份進度。

### 廣告隱藏統計

啟用推廣貼文篩選後，工具箱會比對 X 已載入的 API 回應中的推廣標記與同一時間軸的外層貼文 ID。無須額外請求。診斷在本機儲存計數、驗證後的項目類型、去識別化的巢狀欄位路徑和 JSON 類型。未知路徑片段顯示為星號。不儲存欄位值、請求網址、搜尋字詞或請求內容。

本機儲存依廣告類型與辨識依據彙總的次數，以及暫時顯示的截止時間。瀏覽器工作階段結束時清除本次計數，累計次數保留至手動清除。用於排除重複項目的貼文 ID 僅留在頁面記憶體中，重新載入後可能再次計數。統計不儲存廣告內容或帳號名稱。

### 時間軸重複內容過濾

過濾預設關閉。目前時間軸使用分頁記憶體，本次瀏覽會話按帳號使用擴充功能會話儲存。選擇 24 小時、7 天或 30 天時，本機 IndexedDB 儲存帳號 ID、條目識別碼和匹配內容的摘要、轉帖標記及時間。過期記錄不參與比較，在啟動和每日清理時刪除。過濾功能不儲存貼文內文，不向伺服器傳送摘要。

### 已讀記錄和播放進度

兩項功能預設關閉，獨立於瀏覽紀錄。啟用後按 X 帳號在本機 IndexedDB 中儲存。首次使用時會匯入正在記錄的瀏覽紀錄中保留期內的已讀貼文。已讀記錄包含帳號 ID、貼文 ID 和閱讀時間，最多 50,000 條，保留 7、30（預設）或 90 天。播放進度包含帳號、貼文和媒體識別碼、播放位置、時長和更新時間，最多 2,000 條，保留 90 天。可分別在「瀏覽與閱讀」和「影片播放器」中清除。關閉功能後仍會在啟動和每日清理時刪除過期記錄。

### 互動圈

依要求開啟背景分頁讀取 X 互動，通知可能標為已讀。帳號和貼文 ID、互動時間、方向、類型、公開使用者名稱、頭像網址及擷取進度依帳號保存在本機 IndexedDB，保留 90 天。可在來源範圍清除紀錄。取得選用權限後，頁面從 pbs.twimg.com 載入頭像，請求不含憑證、不跟隨重新導向。PNG 在本機產生。 每次擷取最多在背景開啟 5 個 X 個人檔案頁面，補上缺少的頭像網址。

### 可選的 X 瀏覽紀錄

每個 X 帳號的瀏覽紀錄預設關閉。擴充功能使用 X 頁面已有的帳號 ID 和使用者名稱核對登入帳號的導覽資訊，核對過程無需登入憑據。帳號無法確認時停止記錄。記錄範圍排除隱私視窗、私信和推廣內容。擴充功能不申請瀏覽器歷程記錄權限。

開啟後，在前景分頁中，貼文可見高度連續 1.5 秒達到貼文高度和視口高度中較小值的一半時，擴充功能記錄該帖。詳情頁主帖在前景顯示時直接記錄。可選的影片播放標記僅記錄手動播放滿 3 秒或播放至結束的短影片，排除自動播放。

擴充功能在本機 IndexedDB 中按帳號儲存偏好、每日瀏覽紀錄、閱讀位置和可核對的下載關聯。記錄包含帳號 ID、貼文 ID、可用的作者資訊、時間、頁面類別和媒體中繼資料，可選儲存最多 280 個字元的內文摘要。瀏覽紀錄不儲存搜尋詞、媒體地址或播放列表。能使用同一瀏覽器配置檔案的人可以選擇已儲存的帳號並檢視記錄。選擇媒體時會開啟 X 原貼文，重新檢查媒體是否可用。

在「設定 → 瀏覽紀錄」中可以關閉記錄、單獨清除摘要或播放標記、按日期或帳號清理記錄。瀏覽紀錄頁支援暫停記錄和移除單帖。每個帳號最多保留 10,000 條按日合併的記錄，保留期限可選 7、30 或 90 個日曆日，預設 30 天。擴充功能在瀏覽器啟動時檢查到期記錄，並安排在每天本地時間零點清理。暫停或關閉記錄後仍會執行清理。清理瀏覽紀錄保留下載紀錄、封存、已儲存檔案和瀏覽器歷史。移除下載紀錄會同步移除對應的下載狀態。

### 個人檔案封存

主動啟動任務後，擴充功能在本地 IndexedDB 中儲存目標帳號 ID 和使用者名稱、設定、貼文 ID 與關聯關係、日期、媒體摘要、檢查點、檔案相對路徑、狀態、大小和可用的下載 ID。內文按選擇儲存。會話儲存在容量限制內保留待下載和重試所需的臨時媒體來源。記錄保留至你在「封存記錄」中刪除任務、清理帳號或解除安裝擴充功能。其他任務引用的檔案索引會保留。清理普通下載紀錄會保留封存。匯出檔案和瀏覽器歷史由你單獨管理。

頁面收集讀取手動瀏覽時載入的個人檔案響應。線上預覽使用目前會話的臨時地址從 pbs.twimg.com 載入圖片。本地匯入在裝置上解析所選 X 資料包中的貼文與關聯附件，排除私信。兩種方式都無需 API 憑據。離線索引不發起網路請求。清單可能包含使用者名稱、原貼文連結、檔案資訊和勾選儲存的內文，分享前請檢查內容。

主動選擇 X 官方介面後，擴充功能通過 HTTPS 將你提供的應用 Bearer Token、目標 ID 或作者查詢條件、時間範圍和分頁引數直接發往 api.x.com。X 可能向開發者帳號收費。令牌僅在任務執行期間儲存在記憶體中。清除介面授權可停止介面收集並移除可選主機權限，令牌可在 X 開發者控制台撤銷。保留介面資料時請遵守 [X 開發者政策](https://docs.x.com/developer-terms/policy)，包括在原內容變更或移除時及時更新或刪除受影響的本地記錄和匯出檔案。

### 網路請求與資訊共享

擴充功能沒有開發者運營的資料收集伺服器，不包含廣告或分析追蹤。不將貼文資訊、偏好或下載紀錄上傳給開發者或第三方解析、下載服務；開發者不出售這些資料，也不將其用於廣告、畫像或信貸決策。

面板從 pbs.twimg.com 載入縮圖。獲得該主機的可選權限後，圖片任務通過 HTTPS 取得照片和封面，請求不攜帶憑據、不跟隨重定向，檔案在本機儲存。

開啟媒體面板或使用快捷下載時，擴充功能可能通過 HTTPS 從 video.twimg.com 讀取頁面已捕獲的 HLS 播放列表，用於比較解析度和位元速率。下載開始後才請求媒體分片。

下載直鏈時，瀏覽器通過 HTTPS 連線 video.twimg.com。下載普通 HLS 影片時，瀏覽器通過 HTTPS 從 video.twimg.com 取得播放列表和分片。下載直播回放時，瀏覽器通過 HTTPS 從 video.twimg.com 或 prod-fastly-p.video.pscp.tv 取得所請求的播放列表和媒體分片。與普通網路連線相同，目標伺服器會接收請求 URL、IP 地址等網路資訊以及瀏覽器傳送的請求中繼資料。X 根據其自身政策處理這些請求。從擴充功能開啟 X 或貼文連結也會導覽到 X。擴充功能不會從頁面提取認證憑據並新增到下載請求中。

HLS 影片和直播回放任務在擴充功能的源私有檔案系統中使用臨時檔案，並在儲存、取消或失敗後清理。瀏覽器會話中斷時，遺留的檔案會在下次啟動 HLS 下載時清理。播放列表地址僅儲存在記憶體中，不寫入擴充功能下載紀錄。

媒體檔案儲存到你或瀏覽器選擇的位置。瀏覽器自身的下載歷史由瀏覽器獨立管理，不等同於擴充功能的本地任務記錄。

### 儲存期限與刪除

重新整理或關閉頁面後，頁面記憶體中的貼文快取會被釋放。本地設定和下載紀錄可能跨瀏覽器會話保留。擴充功能保留最新 200 條已結束記錄及最多 1,000 個等待、下載中或暫停的任務，較早的已結束記錄會自動清理。這是按數量觸發的清理，不是按固定天數到期。

你可以在「下載紀錄」中搜索和清理已結束的記錄。清理記錄時會移除對應的重複下載提醒，保留已儲存檔案和瀏覽器下載歷史。未設定篩選條件時，批次清理也會移除舊版擴充功能保留的提醒。你可以在設定頁修改偏好。解除安裝擴充功能會通過瀏覽器移除該擴充功能的本機儲存，但不會刪除已下載影片、清除瀏覽器自身的下載歷史，也不一定會終止已經交給瀏覽器執行的下載。請分別使用檔案管理器及瀏覽器下載管理功能處理這些內容。清除瀏覽器下載歷史不等於清除擴充功能儲存。

### 有限使用與安全

上述資訊僅用於媒體檢測、儲存、設定定製、可選的 X 瀏覽紀錄和下載管理。擴充功能對從 Google API 獲得資訊的使用遵循 Chrome Web Store 使用者資料政策及有限使用要求，不為無關用途出售或轉讓資料，不用於判斷信用狀況或貸款資格。

直鏈下載請求只接受 video.twimg.com 的 HTTPS MP4 地址。HLS 任務逐一驗證播放列表及分片是否來自捕獲的同一 HTTPS 主機，取得時不使用憑據或重定向。普通影片僅支援 video.twimg.com，直播回放還支援 prod-fastly-p.video.pscp.tv。本地資料使用瀏覽器擴充功能儲存儲存，擴充功能未額外實現儲存加密。瀏覽器配置及下載檔案的存取保護取決於你的裝置和瀏覽器安全措施。

### 更新與聯絡

當擴充功能行為發生變化時，本政策可能更新，修訂日期見文首。如有隱私或資料處理問題，請通過本擴充功能 Chrome Web Store 頁面中的支援入口聯絡開發者。請勿在公開支援資訊中發布密碼、認證令牌或私人貼文內容。

## 日本語

### バックアップと同期

GitHub 同期ではトークンを api.github.com に送り、設定、許可リスト ID、削除を含む変更記録を暗号化して非公開リポジトリに保存します。Git 履歴に旧版が残り、端末には暗号化した統合用の基準データが残ります。自動同期を有効にした場合のみ、トークンと復旧キーを端末の拡張機能データベースに保存します。プロファイルを使える人は閲覧できる場合があります。自動同期をオフにすると認証情報を削除します。 WebDAV は指定した HTTPS サーバーにのみユーザー名とパスワードを送ります。同じ暗号化データが保存され、旧版が残る場合があります。WebDAV の自動同期を有効にすると、ディレクトリ URL、ユーザー名、パスワード、復旧キーが端末のブラウザープロファイルに保存されます。

JSON は平文でアカウントの関係が分かる場合があります。読み込み後に対象と ID、差分を確認して確定します。同じ設定はファイルの値で更新し、リストは統合します。未照合 ID は次回以降のスキャン用に保持し、フォロー状態は変更しません。

### コマンドパレット

コマンドパレットの JSON バックアップには有効状態、ショートカット、ピン留め順、非表示のコマンド、別名が含まれます。使用回数や最近の履歴は含みません。ファイルは端末内で処理されます。

入力した検索用の別名とコマンド ID はブラウザーのプロファイル内に保存され、同じプロファイルの X アカウントで共有されます。空欄で保存すると削除されます。

コマンド ID と割り当てたキーの組み合わせのみが端末に保存され、同じブラウザプロファイルの X アカウント間で共有されます。割り当てを解除すると該当する記録が削除されます。

固定するとコマンド ID のみが順番に端末に保存され、同じブラウザプロファイルの X アカウント間で共有されます。固定を解除すると該当する ID が削除されます。使用頻度順がオフでも固定できます。

使用頻度順は既定でオフです。有効にすると並べ替え用にコマンド ID、状況の分類（プレーヤー、フォーカス中のポスト、ポスト詳細、プロフィール、その他）、使用回数を端末に保存します。URL、ユーザー名、検索語は記録せず、同じブラウザプロファイルの X アカウント間で共有します。プライベートウィンドウでは集計も並べ替えもしません。検索時は一致度を優先します。オフにすると既存の回数を保持したまま集計を停止し、既定の順序に戻ります。

「最近使用したコマンド」は既定でオフです。有効にすると、実行に成功した異なるコマンドの ID のみを新しい順に最大 5 件端末に保存し、同じブラウザープロファイルの X アカウント間で共有します。プライベートウィンドウでは記録も表示もしません。オフにすると記録と表示を停止します。履歴は使用回数とは別に消去できます。

### ブックマーク管理

利用者が収集を開始した場合のみ、投稿本文、投稿者、リンク、日時、グループ、メディア情報とタスクの関連をアカウントの数値 ID ごとにローカルの IndexedDB に保存します。メディア URL の有効期間は 1 時間です。同じブラウザープロファイルの利用者は閲覧できます。ブラウザー同期、AI への送信、X の書き換えは行いません。**設定 → ブックマークとバックアップ**でアカウントごとに消去するか、拡張機能を削除してください。JSON は個人のブックマークを含む平文です。メディアは別にコピーしてください。出力済みのファイルは残ります。

### 個人メモ

双方の ID とユーザー名、メモ、グループ、リビジョン ID、更新日時はメモの削除または拡張機能のアンインストールまで端末の IndexedDB に保存されます。数字の ID で区別するため、ユーザー名を変えても同じアカウントに紐づきます。メモの内容は拡張機能の専用画面だけに表示され、X への送信、フォローリストの出力、ブラウザー同期の対象外です。リストを消去してもメモは残ります。同じブラウザープロファイルの利用者が閲覧できます。

### 投稿リンクの共有

リンクは端末内で作成し、選んだ形式だけをクリップボードに書き込みます。コピー時に FXTwitter や VXTwitter への通信は発生しません。外部リンクを開くか、自動プレビュー機能のあるアプリに貼り付けると、投稿の URL がそのサービスに送信される場合があります。

### AI 返信アシスタント

既定は無効です。操作時に選択したテキスト、表現設定、認証情報を指定のサービスに直接送信します。HTTPS を使用し、ループバックのみ HTTP も許可します。設定、最近の言語、利用集計を端末に保存します。セッションキーはブラウザー終了時に消えます。永続保存したキーは端末で読み取れます。サービスを削除して保存すると認証情報を消去します。下書きと結果はエディターのメモリーにのみ保持します。データ保持と料金は各社の規約によります。毎回の生成前に確認する設定や、モデル別の使用量を端末に記録しない設定が可能です。使用量と最近使った言語は削除できます。

### アカウントの表示状況

プロフィールのフラグはメモリ内のみで扱います。レポートは端末内で解析し、アップロードしません。保存すると別名、期間、集計値とラベルの説明を端末内に保持します。保存した概要を選んで削除できます。元ファイルと投稿 ID は保存しません。

自動確認では現在の X セッションを使い、一時的なバックグラウンドタブから X にプロフィール、検索結果、検索候補、会話をリクエストします。設定したポストと返信の件数は端末に保存されます。結果は確認を開始したパネルまたはレポートにのみ表示されます。

各 X タブは検索候補、最新の検索結果、直接の返信を最大 12 組までメモリ内に保持します。開いているタブの読み込みでは現在のウィンドウから直近 15 分間の対象データを通信なしで読み取ります。消去すると表示が消え、元のタブを閉じるとデータが破棄されます。

手動確認には通常の X ページを開き、検索とページのリクエストは X に送られます。閲覧アカウント名と ID、投稿 ID と順位はメモリ内だけに保持します。結果を消去して確認用のタブを閉じるとデータは破棄されます。

X API の確認は既定でオフです。確認後に開発者の Bearer Token、対象のユーザー名と元の投稿 ID を HTTPS で api.x.com に直接送ります。トークンは一度の処理だけに使い、保存しません。無効化すると照会を停止して結果を消去します。任意のホスト権限はアーカイブ機能と共用です。

### 拡張機能の目的

X ツールキットは ntnyq が管理する独立したブラウザー拡張機能です。閲覧権限のある X / Twitter の画像、動画、GIF、対応するライブ配信のアーカイブを保存します。ログインやアクセス制限を回避しません。

### 端末で処理する情報

メディアの検出と保存操作のため、現在のページやポストの URL、ポスト ID、本文、投稿者のユーザー名、取得可能な投稿日時、メディア ID、元のポスト ID と投稿者、画像 URL、説明、利用可否、再生時間、MP4 URL、解像度、ビットレート、HLS プレイリスト URL を読み取ります。投稿者名から個人を識別できる場合がありますが、インストールした方の特定やプロファイリングには使いません。

X が開始したリクエストの対象応答から投稿情報を抽出し、ダイレクトメッセージ用の API 経路を除外します。非公開 API を独自に呼び出しません。重複検出にはホームとリストの公開ポスト ID、ユーザー名、リポスト・引用情報とメディア ID を使用します。ポストやプロフィールに埋め込まれた公開データ、プレーヤーが提供する MP4 URL、ページが取得した配信 ID、メディア識別子、HLS URL も参照します。パスワード、認証 Cookie、ログイントークンは抽出・保存しません。検出したポストはページのメモリーに最大 250 件保持し、サイト全体の履歴は作成しません。

### ローカル保存

拡張機能のローカルストレージに画質、同時ダウンロード数、保存先の確認、ファイル名テンプレート、外観、ボタンの位置を保存します。自身が開始したダウンロードについて、キュー ID、作成時刻、状態、バイト数、ブラウザーのダウンロード ID、指定ファイル名、MP4 URL、ポスト・メディア ID、順番、取得できた投稿者と日時を記録します。履歴検索、重複通知、バックグラウンド再起動後の復旧、進捗管理、一時停止、再開、取消、再試行に使います。

HLS、画像、GIF のキューにはメディア・ポスト識別子、形式、進捗とタブ ID を保存します。HLS は画質設定または選択した解像度とビットレートも保存します。プレイリストとセグメントの URL は記録しません。

画像と GIF の取得元はセッションストレージに置きます。画像は保存成功時または履歴削除時、GIF は変換タブを閉じた時に削除します。失敗・取消した画像は同じセッションで再試行できます。実際の画像サイズ区分と、重複判定用に元の画像 URL または GIF 識別子の SHA-256 ダイジェストを保存します。旧版の形式別最大 250 件の記録（画像 URL または GIF 識別子、ダウンロード ID、Blob URL）も読み取り、保存成功後に該当分を削除します。

自身の記録にある ID でブラウザーに状態、ファイル名、バイト数を問い合わせ、拡張機能 ID と元の URL を確認してから使います。設定とタスクを storage.sync で同期しません。

### リーダーモード

既定ではオフです。本文、投稿者、書式、返信関係はタブのメモリーだけに置きます。X のメディアとアイコンを表示し、全文コピー時だけクリップボードに書き込みます。設定は端末に保存します。位置の記憶を有効にすると、アカウント ID、開始・分岐ポスト ID、スクロール率、更新時刻を IndexedDB にアカウントごとに最大 2,000 件、90 日間保存します。「閲覧と既読」で消去できます。プライベートウィンドウやアカウント不明時は一時的に記憶します。

### 返信のキーワード

X が読み込んだ詳細データの返信関係、公開ユーザー名、表示名、自己紹介をタブのメモリーに保持します。既定ではオフです。ルールと許可リストは端末に保存し、手動で書き出す JSON にも含めます。照合は端末内で行います。

### 非表示にした広告の統計

広告投稿のフィルターを有効にすると、X が取得した応答内の広告情報と、同じタイムラインの外側の投稿 ID を照合します。追加の通信はありません。件数、検証済みの型名、匿名化したフィールドパス、JSON 型を端末に保存します。不明な部分はアスタリスクで表示します。値、URL、検索語、リクエスト本文は保存しません。

広告の種類と判定根拠ごとの件数と表示期限を端末に保存します。セッション終了時に今回の件数を消去し、累計は手動で消去するまで保持します。重複判定用のポスト ID はページのメモリだけで扱い、再読み込み後は再度集計される場合があります。統計に広告の内容やアカウント名は保存しません。

### タイムラインの重複

既定ではオフです。現在のタイムラインにはタブのメモリー、セッションにはアカウント別のセッションストレージを使います。24 時間、7 日、30 日ではアカウント ID、項目識別子と照合内容のダイジェスト、リポスト区分と時刻を IndexedDB に保存します。期限切れは比較せず起動時と毎日削除します。本文を保存せず、ダイジェストを送信しません。

### フォロー関係

いずれかがオンの場合、X が読み込んだ応答からログイン中のアカウントと対象の ID、対象のユーザー名、フォローの方向、フォロワー数、時刻を端末内にアカウント別に保存します。全アカウントで最大 1,500 件、有効期間は 24 時間です。書き込み時、起動時、毎日の処理で期限切れデータを削除します。プライベートウィンドウではタブのメモリのみを使用します。

手動同期では ID、ユーザー名、表示名、アイコン URL、認証状態、フォロワー数、フォロー状態、フォローバック履歴、同期時刻、許可リスト、最新 1,000 件の変更履歴をアカウント別に端末の IndexedDB に保存します。「このアカウントのデータを消去」で削除できます。プライベートウィンドウでは同期できません。アイコン表示時は X に画像を要求します。出力ファイルは別途管理してください。

手動で再開できるよう、同期中は取得済みの一覧ページ、ページ送りのカーソル、アカウント、同期設定と進捗も端末の IndexedDB に一時保存します。同期の完了、中止、検証失敗、対象アカウントのデータ消去時に削除します。

確認後、X のボタンでフォローを解除します。端末の IndexedDB にアカウントごとに最新 1,000 件の解除履歴（対象 ID、ユーザー名、時刻、操作 ID、結果）を保存し、アカウントデータの消去時に削除します。

未完了の処理について、ログイン中のアカウント、同期時刻、対象の ID とユーザー名、実行設定、進捗を端末の IndexedDB に保存します。処理の終了、中止、アカウントデータの消去時にこの進捗を削除します。

### 既読と再生位置

どちらも閲覧履歴とは独立し初期設定はオフです。アカウント別に IndexedDB に保存します。初回に記録中の履歴から期間内の既読を取り込みます。既読はアカウント・ポスト ID と時刻を最大 50,000 件、7・30（標準）・90 日間、再生位置はアカウント・ポスト・メディア識別子、位置、長さと更新時刻を最大 2,000 件、90 日間保存します。「閲覧と既読」と「動画プレーヤー」で個別に削除できます。無効化後も起動時と毎日期限切れを削除します。

### 交流サークル

操作時にバックグラウンドで X の交流を取得し、通知が既読になる場合があります。アカウントとポストの ID、日時、方向、種類、公開ユーザー名、画像 URL、進捗は端末の IndexedDB にアカウント別に90日間保存します。取得範囲から削除できます。任意の許可で pbs.twimg.com から認証情報を送信せず、リダイレクトを追跡せずに画像を取得し、端末で PNG を生成します。 アイコンの URL がない場合、1 回の取得につき最大 5 件の X プロフィールをバックグラウンドで開きます。

### 任意の X 閲覧履歴

アカウントごとに既定でオフです。X ページの ID とユーザー名をログイン中のナビゲーションと照合し、認証情報を使いません。確認できない場合は記録を停止します。プライベートウィンドウ、ダイレクトメッセージ、プロモーションを除外し、ブラウザー履歴の権限は求めません。

前面のタブでポストと表示領域の低い方の高さの半分が 1.5 秒連続で見えると記録し、詳細画面の主ポストはすぐに記録します。任意の再生マークは手動再生 3 秒以上、または短い動画の最後までの再生が対象で、自動再生は除外します。

IndexedDB に設定、日別の履歴、読書位置、確認済みのダウンロードとの関連を保存します。アカウント・ポスト ID、取得可能な投稿者、時刻、ページ区分、メディア情報と任意の抜粋（最大 280 文字）を含みます。検索語、メディア URL、プレイリストは記録しません。同じブラウザープロファイルを利用する人はアカウントを選んで閲覧できます。メディア選択時は元のポストを開いて再確認します。

設定で記録を停止し、抜粋・再生マークを個別に、または日付・アカウント別に消去できます。履歴画面では一時停止と個別削除が可能です。日別にまとめて各アカウント 10,000 件、7・30（標準）・90 暦日まで保持します。停止後も起動時と現地時刻の毎日 0 時に清掃します。履歴消去後もダウンロード記録、保存索引、ファイル、ブラウザー履歴は残ります。ダウンロード記録を消すと関連する状態も消えます。

### プロフィールの保存

開始後、対象アカウント ID とユーザー名、設定、ポスト ID と関連、日付、メディア概要、再開地点、相対パス、状態、サイズ、取得可能なダウンロード ID、選択した本文を IndexedDB に保存します。待機・再試行用の一時取得元は容量の範囲内でセッションに保持します。タスクやアカウントの記録を削除するかアンインストールするまで保持し、他のタスクが使う索引は残します。通常の履歴消去では削除されません。出力とブラウザー履歴は別に管理します。

ページ収集は手動で閲覧したプロフィールの応答を読み、オンラインプレビューは一時 URL で pbs.twimg.com の画像を表示します。取り込みは選択した X データのポストと添付を端末で解析し、ダイレクトメッセージを除外します。どちらも API 認証不要です。オフライン索引は通信しません。一覧にユーザー名、元のリンク、ファイル情報と選択した本文が含まれ得るため、共有前に確認してください。

公式 API を選ぶと、提供されたアプリの Bearer Token、対象 ID または投稿者の検索条件、期間、ページ指定を HTTPS で api.x.com に直接送ります。開発者アカウントに料金が発生する場合があります。トークンは処理中だけメモリーに保持します。認証解除で収集を止め、任意のホスト権限を削除します。トークンは X 開発者コンソールで無効化できます。[X 開発者ポリシー](https://docs.x.com/developer-terms/policy) に従い、元の情報が変更・削除された場合は関連する記録と出力も速やかに更新・削除してください。

### 通信と共有

開発者が運営する収集サーバー、広告、分析トラッキングはありません。ポスト、設定、履歴を開発者や第三者の解析・保存サービスに送信しません。開発者は販売、広告、プロファイリング、信用判断に使用しません。

サムネイルは pbs.twimg.com から読み込みます。権限を許可した画像・カバーの取得では HTTPS を使い、認証情報を付けずリダイレクトに従いません。パネル表示やクイック保存時に画質比較のため取得済みの HLS プレイリストを video.twimg.com から読む場合があります。セグメントの要求はダウンロード開始後です。

直接保存と通常の HLS は video.twimg.com、配信は同ホストまたは prod-fastly-p.video.pscp.tv に HTTPS で接続します。サーバーは要求 URL、IP アドレス、ブラウザーの要求メタデータを受け取り、X の方針に従って処理されます。X やポストのリンクも X を開きます。ページから認証情報を抽出して要求に追加しません。

HLS と配信の一時ファイルは拡張機能のオリジン専用ファイルシステムに置き、保存・取消・失敗時に削除します。中断時の残りは次回の HLS 保存開始時に削除します。プレイリスト URL はメモリーだけに保持します。ファイルは利用者またはブラウザーの指定先に保存し、ブラウザーの履歴は別に管理されます。

### 保存期間と削除

ページの再読み込みや終了でメモリーのキャッシュは消えます。設定と履歴はセッション後も残ることがあります。最新の終了済み 200 件と待機・処理・停止中の最大 1,000 件を保持し、古い終了分は日数ではなく件数に応じて削除します。

履歴で検索・消去すると該当する重複通知を削除し、ファイルとブラウザーの履歴は残します。絞り込みなしの一括消去では旧版の通知も消えます。設定は設定画面で変更できます。アンインストールで拡張機能の保存領域は削除されますが、保存ファイルとブラウザーの履歴は残り、引き渡し済みの処理は続く場合があります。ファイル管理とブラウザーのダウンロード管理を使ってください。ブラウザーの履歴を消去しても拡張機能の記録は残ります。

### 限定使用と安全性

情報の用途はメディア検出、保存、設定変更、任意の X 閲覧履歴とダウンロード管理に限ります。Google API から得た情報は Chrome ウェブストアのユーザーデータポリシーと限定使用要件に従い、無関係な目的で販売・移転せず、信用や融資資格の判定には使いません。

直接保存は video.twimg.com の HTTPS MP4 だけです。HLS のプレイリストと各セグメントは検出時と同じ HTTPS ホストかを確認し、認証情報やリダイレクトを使いません。通常の動画は video.twimg.com のみ、配信では prod-fastly-p.video.pscp.tv も使えます。端末の拡張機能ストレージに独自の暗号化は追加していません。プロファイルと保存ファイルの保護は端末とブラウザーの安全対策に依存します。

### 更新とお問い合わせ

機能の変更に伴い本方針を更新する場合があります。改訂日は冒頭に記載します。お問い合わせは Chrome ウェブストアのサポートからお願いします。公開の場にパスワード、認証トークン、非公開ポストの内容を書き込まないでください。

## 한국어

### 명령 팔레트

명령 팔레트 JSON 백업에는 단축키, 고정 순서, 숨긴 명령, 별칭 및 사용 여부가 포함됩니다. 사용 횟수와 최근 기록은 제외됩니다. 파일은 로컬에서 처리됩니다.

사용자가 입력한 검색 별칭과 명령 ID는 이 브라우저 프로필에 로컬로 저장되어 X 계정 간에 공유됩니다. 별칭을 비우고 저장하면 해당 항목이 삭제됩니다.

명령 ID와 지정한 키 조합만 기기에 저장되며 같은 브라우저 프로필의 X 계정이 공유합니다. 단축키를 해제하면 해당 기록이 삭제됩니다.

고정하면 명령 ID만 순서대로 기기에 저장되며 같은 브라우저 프로필의 X 계정이 공유합니다. 고정을 해제하면 해당 ID가 삭제됩니다. 사용 빈도순 정렬을 꺼도 고정할 수 있습니다.

사용 빈도순 정렬은 기본적으로 꺼져 있습니다. 켜면 정렬을 위해 명령 ID, 상황 분류(플레이어, 포커스된 게시물, 게시물 상세, 프로필, 기타)와 사용 횟수를 기기에 저장합니다. URL, 사용자명, 검색어는 기록하지 않으며 횟수는 같은 브라우저 프로필의 X 계정이 공유합니다. 비공개 창에서는 집계와 정렬을 건너뜁니다. 검색 시 일치도를 우선합니다. 끄면 기존 횟수를 보존하고 집계를 멈추며 기본 순서로 돌아갑니다.

최근 사용은 기본적으로 꺼져 있습니다. 켜면 최근 실행에 성공한 서로 다른 명령의 ID만 최대 5개까지 기기에 순서대로 저장하며 같은 브라우저 프로필의 X 계정이 공유합니다. 비공개 창에서는 기록하거나 표시하지 않습니다. 끄면 기록과 표시가 중지됩니다. 최근 기록은 사용 횟수와 별도로 지울 수 있습니다.

### 북마크 보관함

직접 수집을 시작하면 본문, 작성자, 링크, 날짜, 그룹, 미디어 정보 및 로컬 작업 연결을 계정 숫자 ID별로 로컬 IndexedDB에 저장합니다. 미디어 주소는 한 시간 후 만료됩니다. 같은 브라우저 프로필을 사용하는 사람은 내용을 볼 수 있습니다. 브라우저 동기화, AI 전송, X 북마크 변경은 하지 않습니다. **설정 → 북마크 및 백업**에서 계정별로 지우거나 확장 프로그램을 삭제하세요. JSON은 개인 북마크가 포함된 평문입니다. 미디어 파일은 별도로 복사하세요. 내보내거나 다운로드한 파일은 유지됩니다.

### 개인 메모

확장 프로그램은 두 계정의 ID와 사용자 이름, 메모, 그룹, 버전 ID와 수정 시간을 메모를 삭제하거나 확장 프로그램을 제거할 때까지 로컬 IndexedDB에 저장합니다. 숫자 ID로 구분하므로 사용자 이름이 바뀌어도 메모는 원래 계정에 유지됩니다. 메모 내용은 확장 프로그램의 전용 화면에만 표시되며 X 전송, 팔로잉 목록 내보내기, 브라우저 동기화에서 제외됩니다. 팔로잉 목록을 지워도 메모는 유지됩니다. 같은 브라우저 프로필을 사용하는 사람은 누구나 볼 수 있습니다.

<!-- #region privacy-ko -->

### 백업 및 동기화

GitHub 동기화는 토큰을 api.github.com에 보내고 설정, 허용 목록 ID 및 삭제를 포함한 변경 기록을 암호화해 비공개 저장소에 저장합니다. Git 기록에 이전 버전이 남고 기기에는 암호화된 병합 기준이 저장됩니다. 자동 동기화를 켠 경우에만 기기의 확장 프로그램 데이터베이스에 토큰과 복구 키를 저장합니다. 프로필에 접근할 수 있는 사람이 읽을 수 있습니다. 끄면 저장된 인증 정보가 삭제됩니다. WebDAV는 지정한 HTTPS 서버에만 사용자 이름과 비밀번호를 전송합니다. 서버는 같은 암호화 데이터를 저장하며 이전 버전을 보관할 수 있습니다. WebDAV 자동 동기화를 켜면 디렉터리 주소, 사용자 이름, 비밀번호와 복구 키가 로컬 브라우저 프로필에 저장됩니다.

JSON 파일은 평문으로 계정 관계를 노출할 수 있습니다. 가져온 후 범위와 ID, 차이를 확인하고 적용하세요. 같은 설정에는 파일 값을 적용하고 목록은 합칩니다. 일치하지 않는 ID는 다음 스캔을 위해 보관하며 팔로우 상태는 바꾸지 않습니다.

### 게시물 링크 공유

링크는 기기에서 만들고 선택한 형식만 클립보드에 씁니다. 복사할 때 FXTwitter 또는 VXTwitter에 연결하지 않습니다. 외부 링크를 열거나 자동 미리보기를 지원하는 앱에 붙여 넣으면 해당 서비스에 게시물 주소가 전송될 수 있습니다.

### AI 답글 도우미

기본적으로 꺼져 있습니다. 요청 시 선택한 텍스트, 표현 설정 및 인증 정보를 지정한 서비스에 직접 보냅니다. HTTPS를 사용하며 루프백 주소만 HTTP를 허용합니다. 설정, 최근 언어 및 사용량 집계는 로컬에 저장합니다. 세션 키는 브라우저 세션 종료 시 사라집니다. 영구 저장된 키는 이 기기에서 읽을 수 있습니다. 제공업체를 삭제하고 저장하면 인증 정보가 지워집니다. 초안과 결과는 편집기 메모리에만 유지합니다. 데이터 보관과 요금은 서비스 약관을 따릅니다. 생성할 때마다 확인하도록 설정하거나 모델별 사용량 기록을 끌 수 있습니다. 기기에 저장한 사용량과 최근 사용한 언어도 지울 수 있습니다.

### 계정 노출 상태

프로필 표시는 메모리에만 유지합니다. 보고서는 업로드 없이 기기에서 분석합니다. 직접 저장하면 별칭, 기간, 집계 수와 라벨 설명이 기기에 보관됩니다. 저장한 요약을 선택해 삭제할 수 있습니다. 원본 파일과 게시물 ID는 저장하지 않습니다.

자동 검사는 현재 X 세션을 사용해 임시 백그라운드 탭에서 X에 프로필, 검색 결과, 검색 제안 및 대화 데이터를 요청합니다. 설정한 게시물 수와 답글 수는 기기에 저장됩니다. 결과는 검사를 시작한 패널이나 보고서에만 표시됩니다.

각 X 탭은 검색 제안, 최신 검색 결과와 직접 답글 기록을 최대 12건까지 메모리에 보관합니다. 열려 있는 탭 읽기는 네트워크 요청 없이 현재 창의 최근 15분 데이터만 읽습니다. 결과 지우기는 화면을 비우며 원본 탭을 닫으면 기록이 삭제됩니다.

수동 검사는 일반 X 페이지를 열며 검색과 페이지 요청은 X로 전송됩니다. 확인 계정의 사용자명과 ID, 게시물 ID와 순위는 메모리에만 보관합니다. 결과를 지우고 검사 탭을 닫으면 데이터가 삭제됩니다.

X API 검사는 기본적으로 꺼져 있습니다. 확인하면 개발자 Bearer Token, 대상 사용자명과 표본 원문 ID를 HTTPS로 api.x.com에 직접 보냅니다. 토큰은 한 번만 사용하고 저장하지 않습니다. 검사를 끄면 조회가 중단되고 API 결과가 지워집니다. 선택적 호스트 권한은 프로필 보관 기능과 공유합니다.

### 확장 프로그램의 목적

X 도구 모음은 ntnyq가 관리하는 독립 브라우저 확장 프로그램입니다. 접근 권한이 있는 X / Twitter 이미지, 동영상, GIF, 지원되는 라이브 다시보기를 저장합니다. 로그인이나 접근 제한을 우회하지 않습니다.

### 기기에서 처리하는 정보

미디어 감지와 저장을 위해 현재 페이지 및 게시물 URL, 게시물 ID, 본문, 작성자 사용자 이름, 확인 가능한 게시 시각, 미디어 ID, 원본 게시물 ID와 작성자, 이미지 URL, 설명, 이용 가능 여부, 재생 시간, MP4 URL, 해상도, 비트 전송률과 HLS 재생목록 URL을 읽습니다. 작성자 이름은 개인을 식별할 수 있지만 설치자를 식별하거나 프로파일링하는 데 사용하지 않습니다.

X가 시작한 요청의 해당 응답에서 게시물 정보를 추출하고 쪽지 API 경로는 제외합니다. 비공개 API를 직접 호출하지 않습니다. 중복 감지에는 홈과 리스트의 공개 게시물 ID, 사용자 이름, 재게시 및 인용 정보와 미디어 ID를 사용합니다. 게시물과 프로필에 포함된 공개 데이터, 플레이어가 제공한 MP4 URL, 페이지가 가져온 방송 ID, 미디어 식별자 및 HLS URL도 참조합니다. 암호, 인증 쿠키, 로그인 토큰은 추출하거나 저장하지 않습니다. 감지한 게시물은 페이지 메모리에 최대 250개까지 유지하며 사이트 전체의 방문 기록을 만들지 않습니다.

### 로컬 저장

확장 프로그램 로컬 저장소에 화질, 동시 다운로드 수, 저장 위치 확인 여부, 파일명 템플릿, 모양과 버튼 위치를 저장합니다. 직접 시작한 다운로드의 대기열 ID, 생성 시각, 상태, 바이트 수, 브라우저 다운로드 ID, 요청 파일명, MP4 URL, 게시물 및 미디어 ID, 순번, 확인 가능한 작성자와 날짜를 기록합니다. 기록 검색, 중복 알림, 백그라운드 재시작 후 복구, 진행 관리, 일시 중지, 재개, 취소와 재시도에 사용합니다.

HLS, 이미지, GIF 대기열에는 미디어 및 게시물 식별자, 형식, 진행 상황과 탭 ID를 저장합니다. HLS는 화질 설정 또는 선택한 해상도와 비트 전송률도 저장합니다. 재생목록 및 세그먼트 URL은 기록하지 않습니다.

이미지와 GIF 원본 주소는 세션 저장소에 둡니다. 이미지는 저장 성공 또는 기록 삭제 시, GIF는 변환 탭을 닫을 때 삭제합니다. 실패하거나 취소한 이미지는 같은 세션에서 다시 시도할 수 있습니다. 실제 저장한 이미지 크기 등급과 중복 판정용 원본 이미지 URL 또는 GIF 식별자의 SHA-256 요약값을 저장합니다. 이전 버전의 형식별 최대 250개 기록(이미지 URL 또는 GIF 식별자, 다운로드 ID, Blob URL)도 읽으며 저장 성공 후 해당 기록을 삭제합니다.

자체 기록의 ID로 브라우저에 상태, 파일명과 바이트 수를 요청하고 확장 프로그램 ID와 원본 URL을 확인한 후 사용합니다. 설정과 작업은 storage.sync로 동기화하지 않습니다.

### 읽기 모드

기본적으로 꺼져 있습니다. 본문, 작성자, 서식, 답글 관계는 탭 메모리에만 둡니다. X 미디어와 프로필 이미지를 표시하며 전체 복사 시에만 클립보드에 기록합니다. 설정은 기기에 저장합니다. 위치 기억을 켜면 계정 ID, 시작 및 분기 게시물 ID, 스크롤 비율과 갱신 시각을 IndexedDB에 계정별 최대 2,000건, 90일간 저장합니다. ‘탐색 및 읽기’에서 삭제할 수 있습니다. 비공개 창과 계정 미확인 시에는 임시로 기억합니다.

### 답글 키워드

X가 로드한 상세 데이터의 답글 관계, 공개 사용자 이름, 표시 이름과 소개를 탭 메모리에 보관합니다. 기본값은 꺼짐입니다. 규칙과 허용 목록은 기기에 저장하며 직접 내보내는 JSON에도 포함됩니다. 비교는 기기에서 수행합니다.

### 숨긴 광고 통계

광고 게시물 필터를 켜면 X가 이미 받은 응답의 광고 표시와 같은 타임라인의 바깥쪽 게시물 ID를 대조합니다. 추가 요청은 없습니다. 진단은 횟수, 검증된 유형 이름, 익명화된 중첩 필드 경로 및 JSON 유형을 기기에 저장합니다. 알 수 없는 경로 부분은 별표로 표시됩니다. 필드 값, URL, 검색어, 요청 본문은 저장하지 않습니다.

광고 유형 및 판별 근거별 횟수와 임시 표시 종료 시각을 기기에 저장합니다. 브라우저 세션이 끝나면 세션 횟수를 지우고 누적 횟수는 직접 삭제할 때까지 보관합니다. 중복 확인용 게시물 ID는 페이지 메모리에서만 사용하며 새로고침하면 같은 광고가 다시 집계될 수 있습니다. 통계에는 광고 내용이나 계정 이름을 저장하지 않습니다.

### 타임라인 중복

기본값은 꺼짐입니다. 현재 타임라인에는 탭 메모리, 세션에는 계정별 세션 저장소를 사용합니다. 24시간, 7일, 30일은 계정 ID, 항목 식별자와 비교 내용의 요약값, 재게시 표시 및 시각을 IndexedDB에 저장합니다. 만료 항목은 비교에서 제외하고 시작 시와 매일 삭제합니다. 본문을 저장하거나 요약값을 서버에 보내지 않습니다.

### 읽음 기록 및 재생 위치

두 기능은 방문 기록과 독립적이며 기본적으로 꺼져 있습니다. 계정별로 IndexedDB에 저장합니다. 최초 사용 시 기록 중인 방문 기록에서 보관 기간 안의 읽은 게시물을 가져옵니다. 읽음 기록은 계정 및 게시물 ID와 시각을 최대 50,000건, 7일·30일(기본)·90일간 저장합니다. 재생 위치는 계정, 게시물 및 미디어 식별자, 위치, 길이와 갱신 시각을 최대 2,000건, 90일간 저장합니다. ‘탐색 및 읽기’와 ‘동영상 플레이어’에서 각각 삭제합니다. 꺼도 시작 시와 매일 만료 항목을 삭제합니다.

### 팔로우 관계

하나 이상의 옵션이 켜져 있으면 X가 이미 로드한 응답에서 로그인 계정과 대상의 ID, 대상 사용자 아이디, 팔로우 방향, 팔로워 수와 시각을 읽어 계정별로 기기에 저장합니다. 전체 계정에서 최대 1,500건을 저장하며 24시간 후 만료됩니다. 저장 시, 시작 시, 매일 만료 항목을 삭제합니다. 비공개 창에서는 탭 메모리만 사용합니다.

수동 동기화 시 ID, 사용자 아이디, 이름, 프로필 사진 URL, 인증 상태, 팔로워 수, 팔로우 상태, 맞팔로우 기록, 동기화 시각, 허용 목록과 최근 변경 1,000건을 계정별로 로컬 IndexedDB에 저장합니다. 계정 데이터 지우기로 삭제할 수 있습니다. 비공개 창에서는 동기화할 수 없습니다. 프로필 사진은 X에서 불러옵니다. 내보낸 파일은 별도로 관리하세요.

수동으로 재개할 수 있도록 동기화 중에는 읽은 목록 페이지, 페이지 커서, 계정, 동기화 설정 및 진행 상황도 로컬 IndexedDB에 임시 저장합니다. 동기화 완료, 취소, 검증 실패 또는 해당 계정 데이터 삭제 시 임시 기록이 삭제됩니다.

확인 후 X 버튼으로 언팔로우합니다. 계정별 최근 1,000건의 언팔로우 기록(대상 ID, 사용자 이름, 시각, 작업 ID, 결과)을 로컬 IndexedDB에 보관하며 계정 데이터를 지우면 함께 삭제합니다.

미완료 작업의 로그인 계정, 목록 동기화 시간, 대상 ID와 사용자 이름, 실행 설정 및 진행 상황을 로컬 IndexedDB에 저장합니다. 작업이 끝나거나 취소되거나 계정 데이터를 지우면 이 진행 정보가 삭제됩니다.

### 교류 서클

요청 시 백그라운드 탭에서 X 교류를 읽으며 알림은 읽음 처리될 수 있습니다. 계정과 게시물 ID, 시간, 방향, 유형, 공개 사용자 이름, 사진 URL, 진행 상황을 기기의 IndexedDB에 계정별로 90일간 저장합니다. 출처 정보에서 삭제할 수 있습니다. 선택 권한을 허용하면 인증 정보 없이 리디렉션을 따르지 않고 pbs.twimg.com에서 사진을 가져와 기기에서 PNG를 만듭니다. 프로필 사진 URL이 누락된 경우 수집할 때마다 백그라운드에서 X 프로필을 최대 5개까지 엽니다.

### 선택적 X 방문 기록

계정별로 기본값은 꺼짐입니다. X 페이지의 ID와 사용자 이름을 로그인한 계정의 탐색 정보와 대조하며 인증 정보를 사용하지 않습니다. 확인할 수 없으면 기록을 중단합니다. 비공개 창, 쪽지, 프로모션은 제외하며 브라우저 방문 기록 권한을 요청하지 않습니다.

활성 탭에서 게시물 높이와 화면 높이 중 작은 값의 절반 이상이 연속 1.5초 보이면 기록하고 상세 화면의 원본은 바로 기록합니다. 선택적 재생 표시는 직접 3초 이상 재생하거나 짧은 영상을 끝까지 본 경우에만 남기며 자동 재생은 제외합니다.

IndexedDB에 설정, 일별 기록, 읽기 위치, 확인된 다운로드 연결을 저장합니다. 계정 및 게시물 ID, 확인 가능한 작성자, 시각, 페이지 분류, 미디어 정보와 선택적 발췌문(최대 280자)을 포함합니다. 검색어, 미디어 URL과 재생목록은 기록하지 않습니다. 같은 브라우저 프로필 사용자는 계정을 선택해 볼 수 있습니다. 미디어 선택 시 원본을 열어 다시 확인합니다.

설정에서 기록을 끄고 발췌문과 재생 표시를 개별 삭제하거나 날짜·계정별로 지울 수 있습니다. 기록 화면에서 일시 중지와 개별 삭제가 가능합니다. 일별로 합쳐 계정당 10,000건, 7일·30일(기본)·90일간 유지합니다. 중지 후에도 시작 시와 매일 현지 자정에 정리합니다. 방문 기록 삭제 시 다운로드 기록, 보관 자료, 파일, 브라우저 기록은 유지됩니다. 다운로드 기록을 지우면 연결된 상태도 삭제됩니다.

### 프로필 보관

시작 후 대상 계정 ID와 사용자 이름, 설정, 게시물 ID와 관계, 날짜, 미디어 요약, 복구 지점, 상대 경로, 상태, 크기, 확인 가능한 다운로드 ID와 선택한 본문을 IndexedDB에 저장합니다. 대기 및 재시도용 임시 주소는 용량 범위 안에서 세션에 보관합니다. 작업, 계정 기록 또는 확장 프로그램을 삭제할 때까지 유지하며 다른 작업이 참조하는 색인은 남깁니다. 일반 기록 삭제로 보관 자료가 삭제되지 않습니다. 내보낸 파일과 브라우저 기록은 별도로 관리합니다.

페이지 수집은 직접 탐색한 프로필 응답을 읽고 온라인 미리보기는 임시 주소로 pbs.twimg.com 이미지를 표시합니다. 로컬 가져오기는 선택한 X 자료의 게시물과 첨부를 기기에서 분석하고 쪽지는 제외합니다. 두 방식 모두 API 인증이 필요 없습니다. 오프라인 색인은 통신하지 않습니다. 목록에는 사용자 이름, 원본 링크, 파일 정보와 선택한 본문이 포함될 수 있으므로 공유 전에 확인하세요.

공식 API를 선택하면 제공한 앱 Bearer Token, 대상 ID 또는 작성자 검색 조건, 기간과 페이지 매개변수를 HTTPS로 api.x.com에 직접 전송합니다. 개발자 계정에 요금이 부과될 수 있습니다. 토큰은 작업 중에만 메모리에 둡니다. 인증을 해제하면 수집을 중지하고 선택적 호스트 권한을 제거합니다. 토큰은 X 개발자 콘솔에서 취소할 수 있습니다. [X 개발자 정책](https://docs.x.com/developer-terms/policy)에 따라 원본 변경·삭제 시 관련 로컬 기록과 내보낸 파일도 신속히 수정·삭제하세요.

### 네트워크 요청과 공유

개발자가 운영하는 수집 서버, 광고 및 분석 추적이 없습니다. 게시물, 설정과 기록을 개발자나 제3자 분석·다운로드 서비스에 보내지 않습니다. 개발자는 이를 판매하거나 광고, 프로파일링, 신용 판단에 사용하지 않습니다.

썸네일은 pbs.twimg.com에서 로드합니다. 권한을 허용한 이미지와 표지는 HTTPS로 가져오며 인증 정보를 포함하거나 리디렉션을 따르지 않습니다. 패널을 열거나 빠른 다운로드 시 화질 비교를 위해 페이지에서 감지한 HLS 재생목록을 video.twimg.com에서 읽을 수 있습니다. 세그먼트는 다운로드 시작 후에만 요청합니다.

직접 다운로드와 일반 HLS는 video.twimg.com, 다시보기는 같은 호스트 또는 prod-fastly-p.video.pscp.tv에 HTTPS로 연결합니다. 서버는 요청 URL, IP 주소, 브라우저 요청 메타데이터를 수신하며 X의 정책에 따라 처리됩니다. X 또는 게시물 링크도 X를 엽니다. 페이지에서 인증 정보를 추출하여 요청에 추가하지 않습니다.

HLS와 다시보기 임시 파일은 확장 프로그램의 출처 전용 파일 시스템에 두고 저장, 취소 또는 실패 시 삭제합니다. 중단 후 남은 파일은 다음 HLS 다운로드 시작 시 삭제합니다. 재생목록 URL은 메모리에만 둡니다. 파일은 사용자나 브라우저가 지정한 위치에 저장하며 브라우저 기록은 별도로 관리됩니다.

### 보관 및 삭제

페이지를 새로고침하거나 닫으면 메모리 캐시가 해제됩니다. 설정과 기록은 세션 후에도 남을 수 있습니다. 최근 종료된 200건과 대기·실행·중지 중인 최대 1,000건을 유지하며 오래된 종료 항목은 기간이 아닌 개수에 따라 삭제합니다.

기록에서 검색하여 삭제하면 해당 중복 알림을 지우고 파일과 브라우저 기록은 유지합니다. 필터 없이 일괄 삭제하면 이전 버전의 알림도 제거합니다. 설정 화면에서 환경설정을 변경할 수 있습니다. 제거 시 확장 프로그램 저장소가 삭제되지만 저장한 파일과 브라우저 기록은 남으며 이미 전달된 작업은 계속될 수 있습니다. 파일 관리자와 브라우저 다운로드 관리 기능으로 처리하세요. 브라우저 기록을 지워도 확장 프로그램 기록은 남습니다.

### 제한적 사용 및 보안

정보는 미디어 감지, 저장, 설정 변경, 선택적 X 방문 기록 및 다운로드 관리에만 사용합니다. Google API에서 얻은 정보는 Chrome 웹 스토어 사용자 데이터 정책과 제한적 사용 요건에 따라 처리합니다. 관련 없는 목적으로 판매·이전하거나 신용 또는 대출 자격 판단에 사용하지 않습니다.

직접 다운로드는 video.twimg.com의 HTTPS MP4만 허용합니다. HLS 재생목록과 각 세그먼트는 감지한 HTTPS 호스트와 같은지 확인하며 인증 정보와 리디렉션을 사용하지 않습니다. 일반 영상은 video.twimg.com만, 다시보기는 prod-fastly-p.video.pscp.tv도 허용합니다. 로컬 확장 저장소에 별도 암호화를 추가하지 않습니다. 프로필과 파일 접근 보호는 기기와 브라우저의 보안 조치에 의존합니다.

### 변경 및 문의

기능 변경에 따라 본 방침을 갱신할 수 있습니다. 개정일은 상단에 표시합니다. 문의는 Chrome 웹 스토어의 지원 창구를 이용하세요. 공개된 곳에 암호, 인증 토큰 또는 비공개 게시물 내용을 올리지 마세요.

<!-- #endregion privacy-ko -->
