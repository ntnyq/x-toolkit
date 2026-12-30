# 外觀主題

從工具列彈出視窗或浮動面板開啟 **設定 → 外觀**。預設主題 Grok 使用中性色背景，主按鈕根據背景切換黑白配色。可以從 12 種預設中選擇強調色，也可以自訂 RGB 顏色。擴充功能將設定儲存在本地，並同步更新已開啟的擴充功能介面。

自訂顏色支援 `rgb(29, 155, 240)`、`rgb(29 155 240)` 或 `29, 155, 240`。每個通道的取值範圍為 0 到 255 的整數，不支援透明度和其他 CSS 表示式。按一下 **應用顏色** 後，按鈕文字會使用與背景對比度更高的黑色或白色。按一下 **Grok · 預設** 可恢復預設值。

[Alt + K](./guide/getting-started#command-palette) · 搜尋「外觀」可切換淺色、深色、跟隨系統或跟隨 X。預設跟隨 X，擴充功能獨立頁面預設跟隨系統。顯示模式儲存在本機，僅影響擴充功能介面。

![深色模式下的主題色與控制項預覽](/screenshots/zh-TW/appearance.webp)

<span id="設定側欄"></span>

## 設定側欄 {#settings-sidebar}

在寬螢幕設定頁中，按一下頂端列左側的按鈕可收合或展開側欄。「使用說明」和「關於」固定在底部。

展開側欄，按一下「設定」右側的「調整側欄順序」。拖曳控點，或用 Tab 鍵將焦點移至控點後按 ↑ 或 ↓ 移動項目。拖曳時按 Esc 可取消本次移動。按一下「完成排序」收合控點。順序自動儲存在本機，窄螢幕下拉選單沿用該順序。

在 **設定 → 外觀 → 設定側欄** 按一下 **恢復預設順序**，其他偏好設定保持不變。

## 自訂 CSS

在擴充功能頁面中，可在 `:root` 上覆蓋公開變數。在 X 頁面中，可通過使用者樣式表分別設定浮動面板（`x-toolkit`）和貼文下載按鈕（`x-toolkit-download-button`）的樣式。

```css
x-toolkit,
x-toolkit-download-button,
x-toolkit-download-icon {
  --xtk-accent: rgb(29, 155, 240);
  --xtk-on-accent: #000;
  --xtk-background: #fff;
  --xtk-input: #eff3f4;
  --xtk-ink: #0f1419;
  --xtk-line: #eff3f4;
}
```

| 變數                 | 用途                     |
| -------------------- | ------------------------ |
| `--xtk-accent`       | 主要操作、選中狀態和進度 |
| `--xtk-on-accent`    | 強調色背景上的文字和圖示 |
| `--xtk-background`   | 面板和頁面背景           |
| `--xtk-surface`      | 次級區域和預覽背景       |
| `--xtk-input`        | 輸入框和選中主題的背景   |
| `--xtk-ink`          | 內文和圖示按鈕           |
| `--xtk-muted`        | 輔助文字                 |
| `--xtk-line`         | 分隔線和麵板邊框         |
| `--xtk-control-line` | 輸入框和次要按鈕邊框     |
| `--xtk-hover`        | 游標停留背景             |
| `--xtk-danger`       | 錯誤文字                 |
| `--xtk-shadow`       | 面板和浮動按鈕陰影       |

通過 CSS 設定強調色時，請同時設定 `--xtk-on-accent` 以保證文字清晰。自動前景色僅適用於在設定頁儲存的顏色。擴充功能內部使用 `--xtk-default-*` 和 `--xtk-theme-*` 作為回退值。

## 介面實現

`assets/tailwind.css` 是共享的 Tailwind CSS v4 入口，將 shadcn 語義色對映到上述變數。`assets/theme.css` 定義三種背景的預設值。WXT 通過 `cssInjectionMode: 'ui'` 將樣式注入各個 Shadow DOM，避免影響 X 頁面。Chromium 不會註冊 Shadow DOM 內的 `@property` 宣告，因此 `assets/shadow-properties.css` 會初始化相關屬性。升級 Tailwind 時需複查這些預設值。

`components/ui` 中的元件遵循 shadcn-vue 結構，`components.json` 配置新增元件，`lib/utils.ts` 合併條件類名並處理衝突。`useOverlayTarget` 提供下拉選單的掛載容器，使選單位於 Shadow DOM 內、面板滾動區域外。按 Escape 先關閉選單，再關閉面板。儲存位置選項使用 Switch，表單控制項共用 Label。可拖動的浮動按鈕保留原生按鈕以捕獲指標。

設定頁和歡迎頁各使用一個 Sonner 通知容器，驗證和儲存錯誤顯示在對應控制項旁。`utils/logger.ts` 使用 `consola/browser`，生產環境記錄警告和錯誤，開發環境還記錄除錯資訊。禁止記錄響應內文或憑據。

## 遷移驗證

遷移到 shadcn 時，在獨立的 Chromium 擴充功能環境中驗證了設定持久化、彈窗方向鍵操作以及 320 畫素寬的深色設定頁。頁面無橫向溢位，axe 未報告 WCAG 2A/2AA 違規。雙影片模擬頁面覆蓋了部分選中狀態、切換標籤後的選擇保留以及獨立 Shadow DOM 中的 Escape 操作和焦點恢復。Firefox 僅驗證了建置。

[模擬資料下的浮動面板](../screenshots/shadcn-shadow-panel.png)

[窄螢幕深色設定頁](../screenshots/shadcn-settings-narrow-dark.png)

在 Chromium 中使用模擬擴充功能 API 驗證了畫質和併發數的多次切換、儲存失敗回退、作者篩選與清除、下載請求的畫質，以及頁面選單的指標和 Escape 操作。兩個選單均適配 360 畫素寬的深色介面。上述模擬檢查未覆蓋真實 X 下載。

[窄螢幕設定頁中的下拉選單](../screenshots/shadcn-select-settings-narrow.png)

[浮動面板中的影片畫質選項](../screenshots/shadcn-select-shadow-panel.png)
