# 文档维护

文档站使用 VitePress，对应 pnpm 工作区中的 `docs` 包。在仓库根目录执行一次 `pnpm install` 即可安装扩展和文档站的依赖。两个包共用 `pnpm-lock.yaml`。

## 本地运行

| 根目录命令          | 用途                                                     |
| ------------------- | -------------------------------------------------------- |
| `pnpm docs:dev`     | 启动开发服务器，修改页面后自动刷新。                     |
| `pnpm docs:build`   | 检查站内链接，将静态文件生成到 `docs/.vitepress/dist/`。 |
| `pnpm docs:preview` | 预览最近一次构建的结果。修改文档后需要重新构建。         |

打开终端输出的地址，检查五种语言的页面，在窄屏下验证导航、搜索结果和图片显示。

## 添加页面

1. 在 `docs/guide/` 或 `docs/development/` 中编写英文页面，在 `docs/zh/`、`docs/zh-TW/`、`docs/ja/` 和 `docs/ko/` 下按相同路径添加译文。语言菜单根据路径切换到对应页面。
2. 在 `docs/.vitepress/config.ts` 中添加导航链接，并在 `docs/.vitepress/labels.json` 中添加对应译文。正文使用相对路径链接其他 Markdown 页面，共用截图存放在仓库根目录的 `screenshots/web/<locale>/`。文档站和官网在启动开发服务器和构建时将各自支持的语言截图复制到各自的 `public/screenshots/`。
3. 首页内容变更时同步修改五种语言的 `index.md`。隐私政策统一维护在 `docs/PRIVACY.md`，站点按语言引用对应章节。
4. 运行 `pnpm docs:build`，再用 `pnpm docs:preview` 检查构建结果。生成的文件无需提交到 Git。

## 重新生成截图和视频

在仓库根目录运行 `pnpm screenshots`。脚本会准备 Playwright Chromium、构建 Chrome 扩展，并在临时浏览器配置中加载本地示例帖子和浏览记录。首次运行需要联网下载浏览器。录制视频需要在命令行中能调用 `ffmpeg` 和 `ffprobe`，FFmpeg 需支持 libx264 和 AAC。

- `pnpm screenshots --concurrency 2` 默认同时处理两种语言。可将 `2` 改为其他正整数。
- `pnpm screenshots --only web` 更新五种语言的网页截图。
- `pnpm screenshots --only store` 更新五种语言的商店截图和推广图。
- `pnpm screenshots --only video --locale zh-CN` 仅重新录制简体中文视频。省略 `--locale` 可更新所有适用语言。商店素材支持 `en`、`zh-CN`、`zh-TW`、`ja` 和 `ko`。

商店素材位于 `screenshots/chrome-store/<语言>/`，01 至 05 为建议上传的截图，06 至 08 为备选图。视频使用 `scripts/screenshots/music.m4a` 中的原创纯音乐，自动适配录屏时长并淡入淡出。更新界面后，检查同目录下的 `capture.ts` 操作步骤和取景高度、`captions.json` 文案及 HTML 模板。官网在启动和构建时复制五种语言的视频，访客点击「播放演示视频」后才加载当前语言的视频。生成完成后，检查修改的素材并重启站点开发服务器或重新构建。

## 部署到 Vercel

在 Vercel 导入仓库时，将 **Root Directory** 设为 `docs`。允许构建访问根目录以外的文件，以读取工作区锁文件和共用的扩展图标。

`docs/vercel.json` 指定在 `docs/` 内运行 `pnpm build` 并发布 `.vitepress/dist/`。Vercel 和 VitePress 均使用省略 `.html` 的网址。

在项目域名设置中添加 `x-toolkit-docs.ntnyq.dev`，按 Vercel 提示配置 DNS。部署后分别访问五种语言的首页，再刷新 `/zh/guide/downloads` 等子页面检查路由。
