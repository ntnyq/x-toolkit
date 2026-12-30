# テーマ

ツールバーかフローティングパネルから **設定 → 外観** を開きます。標準の Grok は無彩色で、背景に応じて主ボタンの白黒を切り替えます。12 種類のテーマ色と独自の RGB に対応します。端末に保存し、開いている画面に反映します。

`rgb(29, 155, 240)`、`rgb(29 155 240)`、`29, 155, 240` の形式で、各値は 0～255 の整数です。透明度と他の CSS 式は使えません。色を適用すると、白黒のうちコントラストが高い文字色を使います。Grok を選ぶと元に戻ります。

[Alt + K](./guide/getting-started#command-palette) · 「外観」で検索するとライト、ダーク、システム、X の外観を選べます。既定では X 上では X に、拡張機能の個別ページではシステムに合わせます。設定は端末に保存され、拡張機能の表示にのみ適用されます。

![ダークモードのテーマとプレビュー](/screenshots/ja/appearance.webp)

## 設定のサイドバー {#settings-sidebar}

広い画面では上部バー左側のボタンでサイドバーを開閉できます。「使い方」と「この拡張機能について」は下部に固定されます。

サイドバーを開き、「設定」の右にある「サイドバーを並べ替え」を選びます。ハンドルをドラッグするか、Tab で選んで ↑・↓ で移動します。ドラッグ中に Esc を押すと移動を取り消せます。「完了」でハンドルを隠します。順序は端末に保存され、狭い画面のメニューにも反映されます。外観設定で標準の順序に戻しても他の設定は維持されます。

## カスタム CSS

拡張ページは `:root`、X 上のパネルとボタンはユーザースタイルで変更できます。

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

| 変数                 | 用途                     |
| -------------------- | ------------------------ |
| `--xtk-accent`       | 主操作、選択、進捗       |
| `--xtk-on-accent`    | 強調色上の文字とアイコン |
| `--xtk-background`   | パネルとページ           |
| `--xtk-surface`      | 補助領域とプレビュー     |
| `--xtk-input`        | 入力と選択背景           |
| `--xtk-ink`          | 本文とアイコン           |
| `--xtk-muted`        | 補足                     |
| `--xtk-line`         | 区切り線と枠             |
| `--xtk-control-line` | 入力欄と副ボタンの枠     |
| `--xtk-hover`        | ホバー背景               |
| `--xtk-danger`       | エラー                   |
| `--xtk-shadow`       | パネルとボタンの影       |

自動文字色は設定から保存した色だけに適用します。CSS では `--xtk-on-accent` も指定してください。内部の既定値は `--xtk-default-*` と `--xtk-theme-*` です。

## 実装と検証

`assets/tailwind.css` が Tailwind CSS v4 と shadcn の色を対応付け、`assets/theme.css` が背景別の値を定義します。WXT は `cssInjectionMode: 'ui'` で Shadow DOM に注入します。Chromium で `@property` が登録されないため `assets/shadow-properties.css` で初期化し、更新時に再確認します。

`components/ui` は shadcn-vue に従い、`components.json` と `lib/utils.ts` で追加とクラス統合を管理します。`useOverlayTarget` はメニューをスクロール領域の外、Shadow DOM 内に置きます。Esc でメニュー、次にパネルを閉じます。設定と歓迎画面の通知は Sonner を使います。`utils/logger.ts` は本番で警告とエラー、開発時にデバッグも記録します。応答本文と認証情報は記録しないでください。

移行時に Chromium のテスト環境で設定の保持、キーボード操作、320px のダーク画面、360px のメニュー、選択状態、フォーカス復元と保存失敗時の復旧を確認しました。実際の X の保存は対象外で、Firefox はビルドを確認しました。
