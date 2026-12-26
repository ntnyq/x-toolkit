# 更新日誌

## 整理待發布條目

AI 輔助提交按 `AGENTS.md` 的要求使用專案內的 [prepare-changelog 技能](https://github.com/ntnyq/x-toolkit/blob/main/.agents/skills/prepare-changelog/SKILL.md)。面向使用者的改動記錄在 `docs/changelog/unreleased.yaml`，包含五種語言的翻譯和來源依據。純內部改動可跳過。由 AI 助手執行這一流程，手動執行 `git commit` 不會呼叫 AI 服務。

也可以顯式呼叫 `$prepare-changelog`，根據目前改動、提交範圍或發布標籤準備日誌。例如「使用 $prepare-changelog 根據 v0.0.2 到 v0.0.3 生成更新日誌」。補寫歷史日誌時保留其他版本，待發布的條目在準備發布時才會分配版本號。

## 發布版本

發布前先稽核並提交待發布日誌及五種語言的翻譯，然後在乾淨的工作區執行 `pnpm release`。也可用 `pnpm release --release 0.0.10` 指定版本。版本變更前會檢查待發布日誌和現有翻譯，隨後把待發布條目寫入擴充功能內建日誌和五個語言檔案，清空已發布的條目。發布日期使用 UTC。

版本號、內建日誌、翻譯和待發布草稿會納入同一個發布提交。`pnpm release:check` 會在提交和打標籤前檢查內建版本、翻譯鍵及佔位符。GitHub Release 工作流還會核對標籤與版本號是否一致。

## 手動修改版本號

若已手動修改版本號，可執行 `pnpm release:prepare` 生成內建日誌和翻譯，再審閱改動並執行 `pnpm release:check`。

## 在擴充功能中檢視日誌

更新日誌隨擴充功能打包，可以離線檢視。首次安裝開啟歡迎頁，版本更新開啟 `changelog.html`。WXT 開發更新、同版本重新載入或單獨更新瀏覽器時，擴充功能不會自動開啟更新日誌。
