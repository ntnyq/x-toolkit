# 更新日志

## 整理待发布条目

AI 辅助提交按 `AGENTS.md` 的要求使用项目内的 [prepare-changelog 技能](https://github.com/ntnyq/x-toolkit/blob/main/.agents/skills/prepare-changelog/SKILL.md)。面向用户的改动记录在 `docs/changelog/unreleased.yaml`，包含五种语言的翻译和来源依据。纯内部改动可跳过。由 AI 助手执行这一流程，手动运行 `git commit` 不会调用 AI 服务。

也可以显式调用 `$prepare-changelog`，根据当前改动、提交范围或发布标签准备日志。例如「使用 $prepare-changelog 根据 v0.0.2 到 v0.0.3 生成更新日志」。补写历史日志时保留其他版本，待发布的条目在准备发布时才会分配版本号。

## 发布版本

发布前先审核并提交待发布日志及五种语言的翻译，然后在干净的工作区运行 `pnpm release`。也可用 `pnpm release --release 0.0.10` 指定版本。版本变更前会检查待发布日志和现有翻译，随后把待发布条目写入扩展内置日志和五个语言文件，清空已发布的条目。发布日期使用 UTC。

版本号、内置日志、翻译和待发布草稿会纳入同一个发布提交。`pnpm release:check` 会在提交和打标签前检查内置版本、翻译键及占位符。GitHub Release 工作流还会核对标签与版本号是否一致。

## 手动修改版本号

若已手动修改版本号，可运行 `pnpm release:prepare` 生成内置日志和翻译，再审阅改动并运行 `pnpm release:check`。

## 在扩展中查看日志

更新日志随扩展打包，可以离线查看。首次安装打开欢迎页，版本更新打开 `changelog.html`。WXT 开发更新、同版本重新加载或单独更新浏览器时，扩展不会自动打开更新日志。
