# 文件維護

文件站使用 VitePress，對應 pnpm 工作區中的 `docs` 套件。在儲存庫根目錄執行一次 `pnpm install` 即可安裝擴充功能和文件站的相依套件。兩個套件共用 `pnpm-lock.yaml`。

## 本地執行

| 根目錄命令          | 用途                                                     |
| ------------------- | -------------------------------------------------------- |
| `pnpm docs:dev`     | 啟動開發伺服器，修改頁面後自動重新整理。                 |
| `pnpm docs:build`   | 檢查站內連結，將靜態檔案生成到 `docs/.vitepress/dist/`。 |
| `pnpm docs:preview` | 預覽最近一次建置的結果。修改文件後需要重新建置。         |

開啟終端輸出的地址，檢查五種語言的頁面，在窄螢幕下驗證導覽、搜尋結果和圖片顯示。

## 新增頁面

1. 在 `docs/guide/` 或 `docs/development/` 中編寫英文頁面，在 `docs/zh/`、`docs/zh-TW/`、`docs/ja/` 和 `docs/ko/` 下按相同路徑新增譯文。語言選單根據路徑切換到對應頁面。
2. 在 `docs/.vitepress/config.ts` 中新增導覽連結，並在 `docs/.vitepress/labels.json` 中新增對應譯文。內文使用相對路徑連結其他 Markdown 頁面，共用截圖存放在儲存庫根目錄的 `screenshots/web/<locale>/`。文件站和官網在啟動開發伺服器和建置時將各自支援的語言截圖複製到各自的 `public/screenshots/`。
3. 首頁內容變更時同步修改五種語言的 `index.md`。隱私權政策統一維護在 `docs/PRIVACY.md`，站點按語言引用對應章節。
4. 執行 `pnpm docs:build`，再用 `pnpm docs:preview` 檢查建置結果。生成的檔案無需提交到 Git。

## 重新生成截圖和影片

在儲存庫根目錄執行 `pnpm screenshots`。指令碼會準備 Playwright Chromium、建置 Chrome 擴充功能，並在臨時瀏覽器配置中載入本地示例貼文和瀏覽紀錄。首次執行需要聯網下載瀏覽器。錄製影片需要在命令列中能呼叫 `ffmpeg` 和 `ffprobe`，FFmpeg 需支援 libx264 和 AAC。

- `pnpm screenshots --concurrency 2` 預設同時處理兩種語言。可將 `2` 改為其他正整數。
- `pnpm screenshots --only web` 更新五種語言的網頁截圖。
- `pnpm screenshots --only store` 更新五種語言的商店截圖和推廣圖。
- `pnpm screenshots --only video --locale zh-CN` 僅重新錄製簡體中文影片。省略 `--locale` 可更新所有適用語言。商店素材支援 `en`、`zh-CN`、`zh-TW`、`ja` 和 `ko`。

商店素材位於 `screenshots/chrome-store/<語言>/`，01 至 05 為建議上傳的截圖，06 至 08 為備選圖。影片使用 `scripts/screenshots/music.m4a` 中的原創純音樂，自動適配錄屏時長並淡入淡出。更新介面後，檢查同目錄下的 `capture.ts` 操作步驟和取景高度、`captions.json` 文案及 HTML 模板。官網在啟動和建置時複製五種語言的影片，訪客按一下「播放演示影片」後才載入目前語言的影片。生成完成後，檢查修改的素材並重啟站點開發伺服器或重新建置。

## 部署到 Vercel

在 Vercel 匯入倉庫時，將 **Root Directory** 設為 `docs`。允許建置存取根目錄以外的檔案，以讀取工作區鎖檔案和共用的擴充功能圖示。

`docs/vercel.json` 指定在 `docs/` 內執行 `pnpm build` 併發布 `.vitepress/dist/`。Vercel 和 VitePress 均使用省略 `.html` 的網址。

在專案域名設定中新增 `x-toolkit-docs.ntnyq.dev`，按 Vercel 提示配置 DNS。部署後分別存取五種語言的首頁，再重新整理 `/zh/guide/downloads` 等子頁面檢查路由。
