# Privacy Policy / 隐私政策

X Toolkit / X 工具箱

Last updated / 最后更新：2026-12-16

## English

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

### Reader mode

Reader mode is off by default. Post bodies, author details, formatting and reply relationships stay in tab memory. The reader displays media and avatars from X and copies text only when you choose Copy text. Reading preferences are local. With position saving enabled, IndexedDB stores the account ID, entry and branch post IDs, scroll fraction and update time for up to 90 days and 2,000 entries per account. Clear positions in Browsing and reading. Private windows and unverified accounts use only temporary positions.

### Reply keywords

The extension reads reply relationships, public handles, names and bios from detail responses already loaded by X. These fields are cached in tab memory. Filtering is off by default. Rules and allowed handles are saved in local extension storage and included in manual JSON exports. Matching runs locally.

### Timeline duplicates

Filtering is off by default. Current timeline comparisons use tab memory. Browser session comparisons use extension session storage per account. The 24-hour, 7-day and 30-day options store account IDs, occurrence and matching digests, repost flags and timestamps in local IndexedDB. Expired entries are ignored and removed at startup and daily. This filter does not save post text or send fingerprints to a server.

### Read marks and playback positions

Both options are off by default and independent of browsing history. When enabled, they use local IndexedDB per X account. On first use, read marks include recent visits from active browsing history. Read marks store account and post IDs and read times for 7, 30 (default) or 90 days, up to 50,000 posts. Playback records store account, post and media identifiers, position, duration and update time for 90 days, up to 2,000 videos. Clear them in Browsing and reading or Video player settings. Startup and daily cleanup remove expired records even when tracking is off.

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

### 评论区关键词过滤

扩展从 X 已加载的帖子详情响应读取回复关系、公开用户名、显示名称和简介，在标签页内存中缓存。过滤默认关闭。关键词规则和白名单保存在扩展本地存储中，手动导出的 JSON 文件包含这些设置。匹配在本机完成。

### 时间线重复内容过滤

过滤默认关闭。当前时间线使用标签页内存，本次浏览会话按账号使用扩展会话存储。选择 24 小时、7 天或 30 天时，本机 IndexedDB 保存账号 ID、条目标识和匹配内容的摘要、转帖标记及时间。过期记录不参与比较，在启动和每日清理时删除。过滤功能不保存帖子正文，不向服务器发送摘要。

### 已读记录和播放进度

两项功能默认关闭，独立于浏览历史。启用后按 X 账号在本机 IndexedDB 中存储。首次使用时会导入正在记录的浏览历史中保留期内的已读帖子。已读记录包含账号 ID、帖子 ID 和阅读时间，最多 50,000 条，保留 7、30（默认）或 90 天。播放进度包含账号、帖子和媒体标识、播放位置、时长和更新时间，最多 2,000 条，保留 90 天。可分别在「浏览与阅读」和「视频播放器」中清除。关闭功能后仍会在启动和每日清理时删除过期记录。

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
