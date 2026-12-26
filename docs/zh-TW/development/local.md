# 本機開發

技術棧為 **WXT + Vue 3 + TypeScript + Tailwind CSS + shadcn-vue**。

## 準備工作區

請使用 Node.js LTS 和 `package.json` 中指定的 pnpm 版本。

在儲存庫根目錄執行命令。根包負責建置擴充功能，`docs` 工作區包負責建置[文件站](./docs.md)。

```sh
git clone https://github.com/ntnyq/x-toolkit.git
cd x-toolkit
pnpm install
```

## 啟動開發環境

使用 `pnpm dev` 啟動 Chrome 開發環境，或使用 `pnpm dev:firefox` 啟動 Firefox 開發環境。WXT 會監聽原始碼變更。

## 從原始碼建置並載入 {#build}

執行 `pnpm build` 建置 Chromium 擴充功能。

在 **Chrome / Edge** 的擴充功能頁面開啟 **開發者模式**，選擇 **載入已解壓的擴充功能程式**，然後選擇 `dist/chrome-mv3`。

使用 **Firefox 140+** 時，執行 `pnpm build:firefox`，再到 `about:debugging#/runtime/this-firefox` 載入 `dist/firefox-mv3/manifest.json`。臨時擴充功能在 Firefox 重啟後會移除，永久安裝需要 Mozilla 簽名。

修改原始碼後，重新建置並重新載入擴充功能，然後重新整理 X 頁面。如果下載按鈕重複出現，請停用其他版本的擴充功能。

執行 `pnpm zip` 或 `pnpm zip:firefox` 可在 `dist/` 下生成分發包。

## 提交前檢查

```sh
pnpm test
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm build:firefox
pnpm docs:build
```

測試使用 Vitest，按功能歸類到 `tests/` 的子目錄，覆蓋影片捕獲與解析、URL 和訊息驗證、佇列恢復、併發、批次下載、重複下載提醒、記錄清理、檔名驗證、本地化及下載生命週期。

改動介面時，請驗證窄螢幕下的彈窗和頁面內互動。記錄驗證結果時，請區分模擬瀏覽器檢查、登入 X 後的實際下載以及 Firefox 實際執行。

## 翻譯和共享資源

翻譯位於 `locales/`，包括 `en`、`zh_CN`、`zh_TW`、`ja` 和 `ko`。擴充功能跟隨瀏覽器語言，預設回退至英語。更改瀏覽器介面語言後，請重新開啟擴充功能頁面並重新整理 X。

新增語言時，請複製 `locales/en.yaml`，保留所有鍵和 `$1` 等佔位符，並原樣保留檔名範本變數。測試會檢查翻譯鍵、佔位符、頁面語言宣告和錯誤訊息的完整性。瀏覽器錯誤程式碼會保留，便於排查問題。

翻譯使用巢狀的 YAML 名稱空間，例如 `theme.title`、`filename.template` 和 `download.state.queued`。請保持五份語言檔案的結構與佔位符一致，通過 `i18n.t('theme.title')` 等方式存取。WXT 會生成帶類型的點分鍵，並將瀏覽器訊息鍵轉換為以下劃線連線的形式，因此清單檔案使用 `__MSG_extension_name__` 等引用。

圖示原始檔是 `assets/images/toolkit.svg`，WXT 會生成不同尺寸的 PNG。通用工具使用 `@ntnyq/utils`，影片來源和下載請求由專案自己的驗證函式處理。
