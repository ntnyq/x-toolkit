<p align="center">
  <img src="./assets/images/toolkit.svg" width="80" height="80" alt="X 工具箱图标" />
</p>

<h1 align="center">X 工具箱</h1>

<p align="center">
  <a href="./README.md">English</a> | 简体中文
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep"><img src="https://img.shields.io/chrome-web-store/v/jpialchpmmppdegagfhibhmpfaocjiep?label=Chrome%20Web%20Store" alt="Chrome 应用商店版本" /></a>
  <a href="https://github.com/ntnyq/x-toolkit/releases"><img src="https://img.shields.io/github/v/release/ntnyq/x-toolkit" alt="GitHub 发布版本" /></a>
  <a href="https://github.com/ntnyq/x-toolkit/actions/workflows/ci.yml"><img src="https://github.com/ntnyq/x-toolkit/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/ntnyq/x-toolkit" alt="MIT 许可证" /></a>
</p>

<p align="center">
  保存 X / Twitter 上的原图、视频、动图和直播回放，支持选择画质、批量下载和管理下载队列。
</p>

## 📦 安装

[**从 Chrome 应用商店安装**][chrome-store] · 支持 Chrome、Edge 和其他 Chromium 浏览器（111+）

安装或更新后，请**刷新已打开的 X 页面**。

版本更新时，扩展会在新标签页打开更新日志。你也可以从 **设置 → 更新日志 → 查看更新日志** 打开。日志跟随浏览器语言，可离线查看。

## ✨ 功能

- **随手下载**。使用帖子下方的下载按钮、悬浮面板或工具栏弹窗。按 `Alt + O` 打开或关闭页面面板。
- **保存原图**。支持帖子图片、文章封面和正文配图。视频封面可在面板中单独点击 **下载封面** 保存。
- **查看媒体信息**。面板合并帖子与卡片中的媒体和画质，显示缩略图、时长和原作者，并提供原帖链接。
- **保存直播回放**。在直播页面或时间线卡片点击 **下载回放**，将受支持的回放保存为 MP4。
- **选择画质**。同一菜单显示 MP4 和 HLS 的分辨率与码率。可选最高画质、优先 1080p 或 720p、节省空间，也可逐个选择。动图可保存为 GIF 或 MP4。
- **批量下载**。跨帖子混选图片、MP4 视频、HLS 视频和 GIF，每批最多 100 项。
- **管理下载队列**。支持同时下载 1–6 项，默认 3 项。可查看进度、取消和重试，MP4 直链下载还支持暂停和继续。
- **查找下载记录**。按文件名、帖子 ID 或作者搜索，按作者筛选，重复下载已完成的视频时会收到提醒。
- **自定义下载体验**。可调整文件名模板、保存位置提示、外观和悬浮按钮位置。界面跟随浏览器语言，支持英语、简体中文、繁体中文、日语和韩语。

## 主页归档

1. 打开 X 用户主页、媒体页或回复页，等待帖子加载。点击悬浮面板或工具栏弹窗中的归档图标，确认账号后选择范围、帖子类型、媒体类型和目录。默认只收集原创帖的图片、视频和动图，正文、封面和回放单独选择。
2. 选择 **页面收集** 后点击 **开始收集**，点击 **返回收集页** 图标，在原标签页手动浏览。扩展补录可核对的首屏内容，并累计后续加载的帖子。**全部可获取的帖子** 以实际加载内容为准。切换账号或关闭来源页会暂停收集。重新打开同一账号的主页，从该页进入归档即可继续。最近 N 条在收集结束后按发布时间确定，日期区间包含所选时区的结束日全天。
3. 点击方形图标结束收集，在网格或列表中预览媒体。可按状态和类型筛选，勾选 **全选本页** 只影响当前页。下载图标旁的数字是所有页面待下载的总数。点击该按钮下载所选媒体。也可以开启边收集边下载。在线任务共用下载队列，每批最多 50 项，归档合计最多占用 100 个未结束名额。普通 HLS 和直播回放需要可从来源页核对的播放列表。保留对应帖子或回放可见，并按任务页提示授权。
4. 在 **归档记录** 查看进度和异常。悬停图标或用 Tab 键聚焦可查看操作说明。单项重试直接提交该项。临时地址失效时重新浏览来源并补录。核对文件后，已移除或无法验证的文件需手动确认重下。新任务选 **自上次归档以来** 可复用筛选条件，默认跳过同账号已确认的相同输出。清理普通下载历史保留归档索引，删除任务或清理账号记录保留磁盘文件。

**可选来源**

- **X API** 使用你自己的 [OAuth 2.0 应用 Bearer Token](https://docs.x.com/fundamentals/authentication/guides/v2-authentication-mapping) 和 `api.x.com` 可选权限。选择时间线或全历史搜索并设置请求上限后才会自动翻页。时间线通常覆盖最近最多 3,200 条，全历史搜索按时间段请求，取决于应用权限。X 可能按读取量向开发者账号收费，请求上限不是金额上限。限流后按显示时间继续，后台重启后需重新授权。清除接口授权会停止接口扫描、清除内存中的凭据并移除可选权限。在 X 开发者控制台撤销令牌。
- **本人数据包** 支持官方 ZIP 或包含 `data/account.js`、`data/tweets.js` 和 `data/tweets_media/` 的解压目录。仅处理帖子、可匹配的长正文与附件，保持本页打开。导入中断后重新选择原包。单份数据文件上限 64 MiB，帖子数据合计 256 MiB，单个附件 512 MiB，允许的条目合计 32 GiB，最多检查 150,000 个文件。附件按原格式保存，缺失附件单列。
- **导出清单与离线索引** 在 `X-Toolkit/账号/manifests/任务 ID/` 生成 `archive.json`、`posts.jsonl`、`media.csv`、`failed.csv` 和 `index.html`。仅在勾选正文后导出可获取的正文。保留目录结构即可离线按日期和媒体类型浏览。修改保存位置或重命名后，部分相对链接可能需要手动更新。载入已有清单只读查看，不会启动下载。

## 🚀 快速开始

1. 打开 X 帖子，等待图片或视频加载。
2. 单张图片点击 **下载原图**，单个视频点击 **下载**。
3. 批量下载时，打开 **选择媒体**，勾选后点击 **下载所选**。
4. 要选择画质或管理下载，打开 **选择画质 / 进度**、页面上的 **下载媒体** 悬浮按钮或工具栏弹窗。

首次下载时按提示允许访问 `pbs.twimg.com`，之后图片和封面会在后台下载。原图不可用时，扩展依次尝试 `4096x4096`、`large`、`medium`、`small`。**下载记录** 显示实际保存的尺寸档位。单张图片上限为 32 MiB。

文件默认保存到浏览器的下载文件夹。可在扩展设置中开启 **每次询问保存位置**。

<details>
<summary>选择、队列和下载记录</summary>

- **页面媒体** 会同步页面、帖子和单项媒体的勾选状态。从帖子打开面板时，列表只显示该帖的媒体，点击 **查看全部** 即可展开。超过 100 个时，请减少本批的选择数量。
- 手动选择的画质适用于单个下载和批量下载。竖屏画质按短边计算。直播回放在独立标签页中选择画质。
- 后台重启后，等待中的任务会保留。暂停会释放下载名额，继续时会等待空闲名额。关闭面板或降低并发数时，正在进行的下载会继续。
- 在任意标签页都可以从工具栏弹窗查看 **下载记录**，按视频（MP4、HLS）、图片（含封面）或 GIF 筛选，并结合作者和关键词搜索。GIF 转换和 HLS 下载仍需保持任务页打开，直至保存完成。
- **清理已结束** 会移除当前筛选结果中已结束的扩展记录及对应的重复下载提醒，同时保留文件、浏览器下载历史和未结束的任务。也可以逐条移除已结束的记录。
- 图片和封面按各自的原图地址查重。转换后的 GIF 和视频分别按媒体 ID 查重，缺少 ID 时使用帖子 ID 和媒体序号。确认再次下载时只提交重复项。多次点击会复用已经排队或正在执行的任务。

</details>

<details>
<summary>文件名和保存位置</summary>

文件名模板支持 `{author}`、`{date}`、`{postId}`、`{index}` 和 `{quality}`，可以即时预览并校验。

`{date}` 使用帖子的 UTC 日期。缺少作者或日期时，分别使用 `unknown` 和 `undated`。`{sourceAuthor}` 和 `{sourcePostId}` 优先使用原作者和原帖 ID，缺失时使用当前帖子的信息。扩展按实际保存格式添加扩展名，重名时由浏览器添加数字后缀。

可在浏览器设置中修改默认下载路径。开启保存位置提示后，保存对话框会依次打开，取消其中一个后下一个仍会出现。更新扩展时会保留已保存的偏好。

</details>

## 📸 界面预览

<details>
<summary>查看下载面板和设置</summary>

截图使用模拟页面和浏览器 API，展示下载面板和窄屏设置页的界面。

![模拟 X 页面上的下载面板](docs/screenshots/shadcn-shadow-panel.png)

![窄屏下的深色设置页](docs/screenshots/shadcn-settings-narrow-dark.png)

</details>

## 🔒 隐私和权限

普通下载、页面收集和本地导入无需 API Key、后端或第三方视频解析服务。偏好和扩展下载记录保存在本地。直链下载只接受来自 `video.twimg.com` 的 HTTPS MP4。下载 HLS 视频或直播回放时，扩展会请求对应媒体主机的可选权限，获取 HLS 媒体并在本地打包。

详情见[隐私政策](docs/PRIVACY.md)。

<details>
<summary>权限和视频检测方式</summary>

| 权限或网站范围                                  | 用途                                       |
| ----------------------------------------------- | ------------------------------------------ |
| `downloads`                                     | 使用浏览器下载管理器保存所选的媒体文件     |
| `storage`                                       | 保存偏好、文件名模板和扩展下载记录         |
| `offscreen`（仅 Chrome）                        | 为后台保存的图片创建临时 Blob 地址         |
| `activeTab`                                     | 在打开弹窗或使用快捷键时识别当前标签页     |
| `https://api.x.com/*`（可选）                   | 仅在主动选择官方接口时查询时间线和历史帖子 |
| `https://pbs.twimg.com/*`（可选）               | 获取图片和视频封面并保存到本地             |
| `https://video.twimg.com/*`（可选）             | 获取 X 媒体 CDN 上的播放列表和分片         |
| `https://prod-fastly-p.video.pscp.tv/*`（可选） | 获取 Periscope 回放 CDN 上的播放列表和分片 |
| `https://*.x.com/*`、`https://*.twitter.com/*`  | 在 X / Twitter 检测媒体并添加下载控件      |

扩展从 X 页面已发起的 fetch 和 XHR 请求的响应中提取图片和视频画质信息。加载帖子和个人主页时，扩展也会解析页面内嵌的公开帖子数据。扩展还可使用播放器公开的 MP4 直链。扩展不调用 X 私有 API，也不读取或转发页面登录令牌。

隔离的内容脚本会校验捕获记录，并将 Vue 界面挂载在 Shadow DOM 内。后台脚本在调用浏览器下载 API 前，会再次校验发送方、帖子 ID 和下载地址。

已检测的媒体保存在当前页面内存中，最多缓存 250 条帖子。本地存储保留偏好、悬浮按钮位置、最近 200 条已结束的下载记录，以及最多 1,000 条等待、暂停或运行中的任务。下载记录包含视频地址、文件名和帖子元数据，以便恢复进度和重试。扩展仅访问和显示自身创建的下载。

打开面板时，每秒查询一次下载进度。总大小未知时，界面仅显示已下载的字节数。

</details>

## 💡 常见问题

**没找到视频？** 先播放视频，再点击 **重新检测**。如果仍未发现视频，请刷新 X 页面，让扩展捕获新的响应。

**怎么下载帖子里的 HLS 视频？** 在画质菜单中选择标有 HLS 的档位。选择最高画质时，扩展先比较像素总数，再比较码率，两者相同时优先 MP4。无法预先读取档位时，菜单提供 HLS 自动画质选项，有 MP4 时默认选择 MP4。

请保持原帖可见，直到该帖的所有 HLS 任务开始下载。按任务页提示允许访问 `video.twimg.com`，保存 MP4 前请保持任务页打开。HLS 视频与直播回放共用临时存储空间，按顺序处理。支持来自 `video.twimg.com`、已结束且未加密的 H.264 视频，分片格式为 fMP4 或 MPEG-TS，可带 AAC 音轨。

**怎么下载直播回放？** 在 X 直播页面等待播放器加载，再打开下载面板或弹窗，点击 **下载回放**。如果没有显示回放，请刷新 X 并尝试开始播放。支持来自 `video.twimg.com` 或 `prod-fastly-p.video.pscp.tv`、已结束且未加密的 H.264/AAC 回放，容器格式为 fMP4 或 MPEG-TS。扩展会根据浏览器报告的存储配额限制临时文件大小。请保持回放任务标签页打开，直到浏览器保存 MP4。

<details>
<summary>更多限制和恢复方式</summary>

- `blob:` 地址由播放器生成。扩展会在页面响应中查找原始 MP4。
- 下载受限帖子的前提是已经正常登录 X 且有权查看该帖子。
- X 变更响应格式或页面结构时，扩展可能需要更新解析逻辑或选择器。
- MP4 直链重试沿用原地址。图片可在同一浏览器会话中直接重试。浏览器重启后重试图片、重试已关闭转换页的 GIF 或 HLS 视频时，请先打开原帖。
- 已暂停的任务可以在面板中继续或取消。
- 如果后台在浏览器接收下载任务时停止，任务会以 `START_INTERRUPTED` 结束。重试前请先检查浏览器的下载列表，以免重复下载。
- [HLS 可行性说明](docs/hls-feasibility.md)记录了最初的格式和浏览器兼容性评估。

</details>

## 🛠️ 开发

技术栈为 **WXT + Vue 3 + TypeScript + Tailwind CSS + shadcn-vue**。

<details>
<summary>从源码构建 · Chrome / Edge 和 Firefox</summary>

请使用 Node.js LTS 和 `package.json` 中指定的 pnpm 版本。

```sh
pnpm install
pnpm build
```

在 **Chrome / Edge** 的扩展页面开启 **开发者模式**，选择 **加载已解压的扩展程序**，然后选择 `dist/chrome-mv3`。

使用 **Firefox 140+** 时，运行 `pnpm build:firefox`，再到 `about:debugging#/runtime/this-firefox` 加载 `dist/firefox-mv3/manifest.json`。临时扩展在 Firefox 重启后会移除，永久安装需要 Mozilla 签名。

修改源码后，重新构建并重新加载扩展，然后刷新 X 页面。如果下载按钮重复出现，请禁用其他版本的扩展。

运行 `pnpm zip` 或 `pnpm zip:firefox` 可在 `dist/` 下生成分发包。

</details>

<details>
<summary>开发命令和检查</summary>

请使用 Node.js LTS 和 `package.json` 中指定的 pnpm 版本。

```sh
pnpm install
pnpm dev
pnpm dev:firefox
```

提交改动前请运行以下检查。

```sh
pnpm test
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm build:firefox
```

测试使用 Vitest，按功能归类到 `tests/` 的子目录，覆盖视频捕获与解析、URL 和消息校验、队列恢复、并发、批量下载、重复下载提醒、记录清理、文件名校验、本地化及下载生命周期。

改动界面时，请验证窄屏下的弹窗和页面内交互。记录验证结果时，请区分模拟浏览器检查、登录 X 后的实际下载以及 Firefox 实际运行。

</details>

<details>
<summary>翻译和共享资源</summary>

翻译位于 `locales/`，包括 `en`、`zh_CN`、`zh_TW`、`ja` 和 `ko`。扩展跟随浏览器语言，默认回退至英语。更改浏览器界面语言后，请重新打开扩展页面并刷新 X。

添加语言时，请复制 `locales/en.yaml`，保留所有键和 `$1` 等占位符，并原样保留文件名模板变量。测试会检查翻译键、占位符、页面语言声明和错误消息的完整性。浏览器错误代码会保留，便于排查问题。

图标源文件是 `assets/images/toolkit.svg`，WXT 会生成不同尺寸的 PNG。通用工具使用 `@ntnyq/utils`，视频来源和下载请求由项目自己的校验函数处理。

</details>

<details>
<summary>维护更新日志</summary>

AI 辅助提交按 `AGENTS.md` 的要求使用项目内的 [prepare-changelog 技能](.agents/skills/prepare-changelog/SKILL.md)。面向用户的改动记录在 `docs/changelog/unreleased.yaml`，包含五种语言的翻译和来源依据。纯内部改动可跳过。由 AI 助手执行这一流程，手动运行 `git commit` 不会调用 AI 服务。

也可以显式调用 `$prepare-changelog`，根据当前改动、提交范围或发布标签准备日志。例如「使用 $prepare-changelog 根据 v0.0.2 到 v0.0.3 生成更新日志」。补写历史日志时保留其他版本，待发布的条目在准备发布时才会分配版本号。

翻译使用嵌套的 YAML 命名空间，例如 `theme.title`、`filename.template` 和 `download.state.queued`。请保持五份语言文件的结构与占位符一致，通过 `i18n.t('theme.title')` 等方式访问。WXT 会生成带类型的点分键，并将浏览器消息键转换为以下划线连接的形式，因此清单文件使用 `__MSG_extension_name__` 等引用。

发布前先审核并提交待发布日志及五种语言的翻译，然后在干净的工作区运行 `pnpm release`。也可用 `pnpm release --release 0.0.6` 指定版本。版本变更前会检查待发布日志和现有翻译，随后把待发布条目写入扩展内置日志和五个语言文件，清空已发布的条目。发布日期使用 UTC。

版本号、内置日志、翻译和待发布草稿会纳入同一个发布提交。`pnpm release:check` 会在提交和打标签前检查内置版本、翻译键及占位符。GitHub Release 工作流还会核对标签与版本号是否一致。

若已手动修改版本号，可运行 `pnpm release:prepare` 生成内置日志和翻译，再审阅改动并运行 `pnpm release:check`。

更新日志随扩展打包，可以离线查看。首次安装打开欢迎页，版本更新打开 `changelog.html`。WXT 开发更新、同版本重新加载或单独更新浏览器时，扩展不会自动打开更新日志。

</details>

## 📄 许可证

[MIT](./LICENSE) © 2026 至今 [ntnyq](https://github.com/ntnyq)

[chrome-store]: https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep
