# 本地开发

技术栈为 **WXT + Vue 3 + TypeScript + Tailwind CSS + shadcn-vue**。

## 准备工作区

请使用 Node.js LTS 和 `package.json` 中指定的 pnpm 版本。

在仓库根目录执行命令。根包负责构建扩展，`docs` 工作区包负责构建[文档站](./docs.md)。

```sh
git clone https://github.com/ntnyq/x-toolkit.git
cd x-toolkit
pnpm install
```

## 启动开发环境

使用 `pnpm dev` 启动 Chrome 开发环境，或使用 `pnpm dev:firefox` 启动 Firefox 开发环境。WXT 会监听源码变更。

## 从源码构建并加载 {#build}

运行 `pnpm build` 构建 Chromium 扩展。

在 **Chrome / Edge** 的扩展页面开启 **开发者模式**，选择 **加载已解压的扩展程序**，然后选择 `dist/chrome-mv3`。

使用 **Firefox 140+** 时，运行 `pnpm build:firefox`，再到 `about:debugging#/runtime/this-firefox` 加载 `dist/firefox-mv3/manifest.json`。临时扩展在 Firefox 重启后会移除，永久安装需要 Mozilla 签名。

修改源码后，重新构建并重新加载扩展，然后刷新 X 页面。如果下载按钮重复出现，请禁用其他版本的扩展。

运行 `pnpm zip` 或 `pnpm zip:firefox` 可在 `dist/` 下生成分发包。

## 提交前检查

```sh
pnpm test
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm build:firefox
pnpm docs:build
```

测试使用 Vitest，按功能归类到 `tests/` 的子目录，覆盖视频捕获与解析、URL 和消息校验、队列恢复、并发、批量下载、重复下载提醒、记录清理、文件名校验、本地化及下载生命周期。

改动界面时，请验证窄屏下的弹窗和页面内交互。记录验证结果时，请区分模拟浏览器检查、登录 X 后的实际下载以及 Firefox 实际运行。

## 翻译和共享资源

翻译位于 `locales/`，包括 `en`、`zh_CN`、`zh_TW`、`ja` 和 `ko`。扩展跟随浏览器语言，默认回退至英语。更改浏览器界面语言后，请重新打开扩展页面并刷新 X。

添加语言时，请复制 `locales/en.yaml`，保留所有键和 `$1` 等占位符，并原样保留文件名模板变量。测试会检查翻译键、占位符、页面语言声明和错误消息的完整性。浏览器错误代码会保留，便于排查问题。

翻译使用嵌套的 YAML 命名空间，例如 `theme.title`、`filename.template` 和 `download.state.queued`。请保持五份语言文件的结构与占位符一致，通过 `i18n.t('theme.title')` 等方式访问。WXT 会生成带类型的点分键，并将浏览器消息键转换为以下划线连接的形式，因此清单文件使用 `__MSG_extension_name__` 等引用。

图标源文件是 `assets/images/toolkit.svg`，WXT 会生成不同尺寸的 PNG。通用工具使用 `@ntnyq/utils`，视频来源和下载请求由项目自己的校验函数处理。
