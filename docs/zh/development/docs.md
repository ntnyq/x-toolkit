# 文档维护

文档站使用 VitePress，对应 pnpm 工作区中的 `docs` 包。在仓库根目录执行一次 `pnpm install` 即可安装扩展和文档站的依赖。两个包共用 `pnpm-lock.yaml`。

## 本地运行

| 根目录命令          | 用途                                                     |
| ------------------- | -------------------------------------------------------- |
| `pnpm docs:dev`     | 启动开发服务器，修改页面后自动刷新。                     |
| `pnpm docs:build`   | 检查站内链接，将静态文件生成到 `docs/.vitepress/dist/`。 |
| `pnpm docs:preview` | 预览最近一次构建的结果。修改文档后需要重新构建。         |

打开终端输出的地址，分别检查英文和中文页面，在窄屏下验证导航、搜索结果和图片显示。

## 添加页面

1. 在 `docs/guide/` 或 `docs/development/` 中编写英文页面，在 `docs/zh/` 下按相同的相对路径添加简体中文页面。语言菜单根据路径切换到对应页面。
2. 在 `docs/.vitepress/config.ts` 中添加两种语言的导航链接。正文使用相对路径链接其他 Markdown 页面，共用截图存放在 `docs/screenshots/`。
3. 首页内容变更时同步修改 `docs/index.md` 和 `docs/zh/index.md`。隐私政策统一维护在 `docs/PRIVACY.md`，站点按语言引用对应章节。
4. 运行 `pnpm docs:build`，再用 `pnpm docs:preview` 检查构建结果。生成的文件无需提交到 Git。

## 部署到 Vercel

在 Vercel 导入仓库时，将 **Root Directory** 设为 `docs`。允许构建访问根目录以外的文件，以读取工作区锁文件和共用的扩展图标。

`docs/vercel.json` 指定在 `docs/` 内运行 `pnpm build` 并发布 `.vitepress/dist/`。Vercel 和 VitePress 均使用省略 `.html` 的网址。

在项目域名设置中添加 `x-toolkit-docs.ntnyq.dev`，按 Vercel 提示配置 DNS。部署后分别访问 `/` 和 `/zh/`，再刷新 `/zh/guide/downloads` 等子页面检查路由。
