<p align="center">
  <img src="./assets/images/toolkit.svg" width="80" height="80" alt="X 工具箱图标" />
</p>

<h1 align="center">X 工具箱</h1>

<p align="center">
  <a href="./README.md">English</a> | 简体中文
</p>

<p align="center">
  <a href="https://github.com/ntnyq/x-toolkit/releases"><img src="https://img.shields.io/github/v/release/ntnyq/x-toolkit" alt="GitHub 发布版本" /></a>
  <a href="https://github.com/ntnyq/x-toolkit/actions/workflows/ci.yml"><img src="https://github.com/ntnyq/x-toolkit/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/ntnyq/x-toolkit" alt="MIT 许可证" /></a>
</p>

<p align="center">
  为 X（Twitter）打造的免费开源浏览器工具箱。
</p>

<p align="center">
  <a href="https://x-toolkit.ntnyq.dev/zh">产品官网</a> ·
  <a href="https://x-toolkit-docs.ntnyq.dev/zh/">项目文档</a> ·
  <a href="./docs/PRIVACY.md">隐私政策</a>
</p>

## 📦 安装

[<img src="https://raw.githubusercontent.com/alrra/browser-logos/90fdf03c/src/chrome/chrome.svg" width="48" alt="Chrome" valign="middle">][chrome-store] [<img valign="middle" src="https://img.shields.io/chrome-web-store/v/jpialchpmmppdegagfhibhmpfaocjiep.svg?label=%20" alt="Chrome 版本">][chrome-store] 也支持 Edge 和其他 Chromium 浏览器（111+）

[<img src="https://raw.githubusercontent.com/alrra/browser-logos/90fdf03c/src/firefox/firefox.svg" width="48" alt="Firefox" valign="middle">][firefox-store] [<img valign="middle" src="https://img.shields.io/amo/v/x-toolkit-ntnyq.svg?label=%20" alt="Firefox 版本">][firefox-store] Firefox 桌面版 140+，Android 版 142+

安装或更新后，请**刷新已打开的 X 页面**。

## ✨ 功能

- 💬 **[AI 回复助手](https://x-toolkit-docs.ntnyq.dev/zh/guide/ai)** — 用熟悉的语言起草回复，预览符合原帖语言习惯的表达。从帖子操作栏或帖子菜单翻译原帖或总结对话。
- 🕘 **浏览历史** — 按 X 账号单独开启，在本机检索看过的帖子、查看下载进度并选择剩余媒体。
- 🖼️ **原图下载** — 保存帖子原图、文章配图和视频封面。
- 🎬 **画质与格式** — 比较 MP4 和 HLS 的分辨率与码率，将动图保存为 GIF 或 MP4。
- 📺 **直播回放** — 直播结束后，将支持的回放保存为 MP4。
- 📥 **批量下载** — 跨帖子选择最多 100 项媒体，最多同时下载 6 项。
- 🔎 **下载记录** — 按作者、文件名或帖子 ID 搜索，重复下载时显示提醒。
- 🗂️ **主页归档** — 按日期和媒体类型筛选帖子，导出索引后离线浏览。
- 👁️ **[账号可见性](https://x-toolkit-docs.ntnyq.dev/zh/guide/visibility)** — 在个人主页面板自定义帖子数和回复数，启动后台检测并查看搜索与回复可见性结果，支持读取已打开的标签页、手动补充、可选的官方 API 查询和月报对比。
- 👥 **[关注关系](https://x-toolkit-docs.ntnyq.dev/zh/guide/relationships)** — 在帖子、引用帖、用户列表和悬停资料卡中查看关注关系和粉丝数。支持按关注关系筛选用户列表。完整同步关注名单后，可筛选和排序名单，批量管理白名单，查看关系变化，并导出 CSV 或 JSON。可核对名单后批量取关未回关用户，每次最多 10 人。未回关名单支持按回关历史筛选。
- 🔖 **[书签库](https://x-toolkit-docs.ntnyq.dev/zh/guide/bookmarks)** — 检索 X 书签并批量分组，导出 JSON 备份，单独下载媒体。
- 🖼️ **[表情包](https://x-toolkit-docs.ntnyq.dev/zh/guide/memes)** — 在选图弹窗导入图片和动态 GIF，输入冒号和关键词选图，离线使用精选包，通过 ZIP 备份图库。
- 📝 **[私人备注](https://x-toolkit-docs.ntnyq.dev/zh/guide/notes)** — 在时间线、个人主页和用户悬停卡片中查看和编辑账号身份、关注原因和自定义分组。
- 🔗 **[分享帖子链接](https://x-toolkit-docs.ntnyq.dev/zh/guide/reading#share-links)** — 从帖子操作栏、帖子菜单、媒体卡片或浏览历史复制纯净链接、Markdown、FXTwitter 或 VXTwitter 链接。
- 📷 **[分享卡片](https://x-toolkit-docs.ntnyq.dev/zh/guide/reading#post-card)** — 从帖子操作栏打开编辑器，将单帖或已加载的串帖生成分享卡片，复制当前图片或下载 PNG、整组 ZIP。
- 📖 **[浏览与阅读](https://x-toolkit-docs.ntnyq.dev/zh/guide/reading)** — 全屏阅读长帖和串帖，通过操作栏切换已读和未读状态，在首页和列表折叠重复内容，在帖子详情页按关键词过滤回复。
- ⌨️ **[命令面板](https://x-toolkit-docs.ntnyq.dev/zh/guide/getting-started#command-palette)** — 在 X 页面按 `Alt + K` 打开命令面板，在「设置 → 快捷键」中可修改或禁用快捷键。可复制详情页主帖或时间线中已聚焦帖子的正文和链接。在「设置 → 快捷键 → 命令快捷键」可为单条命令绑定组合键，直接在 X 页面执行。点击行尾图钉或按 `Shift + Enter` 可置顶或取消置顶。选中命令后按 F2 可直接编辑快捷键。在「快捷键」设置中可导出命令面板 JSON 备份，恢复前可预览变更和冲突。右键点击命令或按 Shift + F10，可置顶、隐藏、编辑快捷键和搜索别名。按 Ctrl 或 Cmd 加 Enter，可在复制、标记已读或切换状态后继续使用面板。点击分类或输入「@作者」「>设置」「#媒体」可缩小搜索范围。结果会标明匹配的关键词、拼音或近似拼写。搜索会说明命令不可用的原因。没有匹配项时，可尝试建议词、查看全部可用命令或管理已隐藏的命令。可在「快捷键」中开启最近使用、查看或重置命令使用次数。在「快捷键」中可管理置顶顺序和隐藏命令。搜索时显示匹配数和可用命令总数。置顶的帖子或账号命令会标明操作目标。可用「热键」或拼音「rejian」查找快捷键，也可用空格组合关键词。在「快捷键」中开启「按使用频率排序」后，每组优先显示当前场景下常用的命令，次数相同时按总使用次数排序。可批量标记已读、查看广告统计和关注变化，搜索「外观」可切换扩展的显示模式。在视频旁可切换画中画、截图、调节倍速或下载视频和封面。搜索「作者」可复制用户名或主页链接、搜索其帖子，或按作者筛选浏览历史、下载记录和书签。
- 🎛️ **[视频播放器](https://x-toolkit-docs.ntnyq.dev/zh/guide/player)** — 从上次观看位置续播，设置默认倍速，记住音量和静音状态。用快捷键切换画中画、截图或下载当前视频。
- 🧹 **[界面精简](https://x-toolkit-docs.ntnyq.dev/zh/guide/cleanup)** — 预览精简效果，按需隐藏带标记的推广内容、推荐内容、侧栏模块、左侧导航入口、「更多」菜单项和帖子按钮。暂停精简时保留已有选择。可临时显示广告 5 分钟，按广告类型和识别依据查看本地统计。可对比接口和页面标记的命中次数，查看时间线条目和疑似广告字段的统计。可开启观察模式，保留广告并单独统计命中次数。可按时间线接口查看投放参数，搜索和分页查看诊断明细，复制嵌套字段路径。
- 🎨 **个性设置** — 自定义文件名模板、主题颜色和下载按钮位置，在[设置 → 帖子操作栏](https://x-toolkit-docs.ntnyq.dev/zh/guide/downloads#post-actions)中调整操作顺序、设为仅在更多菜单显示或仅显示工具箱图标，也可[通过拖动或方向键调整设置侧栏顺序](https://x-toolkit-docs.ntnyq.dev/zh/themes#设置侧栏)。

## 📸 界面截图

按 `Alt + O` 打开面板，勾选不同帖子中的原图，一次下载所选内容。

[![跨帖选择两张原图](./screenshots/web/zh-CN/batch.webp)](./screenshots/web/zh-CN/batch.webp)

<details>
<summary>查看更多截图</summary>

设置默认播放倍速和续播方式，展开「快捷键一览」查看全部按键操作。

<a href="./screenshots/web/zh-CN/player.webp"><img src="./screenshots/web/zh-CN/player.webp" alt="深色模式下的默认倍速和续播选项" loading="lazy" /></a>

选择默认视频画质，插入作者、日期或帖子 ID，预览保存时的文件名。

<a href="./screenshots/web/zh-CN/downloads.webp"><img src="./screenshots/web/zh-CN/downloads.webp" alt="默认画质菜单与文件名预览" loading="lazy" /></a>

开启浏览历史后，按作者、日期和媒体类型查找看过的帖子。

<a href="./screenshots/web/zh-CN/history.webp"><img src="./screenshots/web/zh-CN/history.webp" alt="按作者、日期或媒体类型筛选浏览历史" loading="lazy" /></a>

设置帖子停留多久算作已读，并选择显示标记、淡化或折叠。

<a href="./screenshots/web/zh-CN/reading.webp"><img src="./screenshots/web/zh-CN/reading.webp" alt="已读标记、停留时间和生效页面" loading="lazy" /></a>

选择归档范围、帖子类型和媒体类型，设置文件的保存目录。

<a href="./screenshots/web/zh-CN/archives.webp"><img src="./screenshots/web/zh-CN/archives.webp" alt="主页归档范围、媒体类型和保存选项" loading="lazy" /></a>

在模拟时间线中预览推荐方案，再选择要隐藏的界面元素。

<a href="./screenshots/web/zh-CN/cleanup.webp"><img src="./screenshots/web/zh-CN/cleanup.webp" alt="界面精简推荐方案预览" loading="lazy" /></a>

在外观设置中切换五种界面语言，也可以跟随浏览器语言。

<a href="./screenshots/web/zh-CN/language.webp"><img src="./screenshots/web/zh-CN/language.webp" alt="深色模式下的界面语言菜单" loading="lazy" /></a>

</details>

[观看操作演示](./screenshots/chrome-store/zh-CN/demo.mp4)

## 支持项目

点击工具栏弹窗的「支持项目」，或前往「设置 → 关于」。赞助完全自愿，所有本地功能继续免费。 [如何支持 X Toolkit？](./docs/zh/guide/getting-started.md#support)

## 📄 许可证

[MIT](./LICENSE) © 2026 至今 [ntnyq](https://github.com/ntnyq)

[chrome-store]: https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep
[firefox-store]: https://addons.mozilla.org/zh-CN/firefox/addon/x-toolkit-ntnyq/
