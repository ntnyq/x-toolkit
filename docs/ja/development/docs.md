# ドキュメントの管理

VitePress は pnpm の `docs` ワークスペースで動作します。ルートで `pnpm install` を実行し、共通の `pnpm-lock.yaml` を使います。

## ローカルで確認

- `pnpm docs:dev` — 編集を自動反映する開発サーバー
- `pnpm docs:build` — リンクを確認し `docs/.vitepress/dist/` に出力
- `pnpm docs:preview` — 最後のビルドを表示。変更後は再ビルドします。

## ページの追加

`docs/guide/` または `docs/development/` に英語版を置き、同じ相対パスで `docs/zh/`、`docs/zh-TW/`、`docs/ja/`、`docs/ko/` に翻訳を追加します。`docs/.vitepress/config.ts` と `labels.json` にナビゲーションを追加します。本文は相対リンクを使い、各言語の `index.md` と共通の `docs/PRIVACY.md` も更新します。狭い画面でも言語切り替え、検索と画像を確認します。

## 画像と動画の更新

`pnpm screenshots` は Playwright Chromium を用意し、拡張機能をビルドし、一時プロファイルでローカルのサンプルを表示します。初回はネット接続、動画には libx264 と AAC 対応の FFmpeg と ffprobe が必要です。

- `pnpm screenshots --concurrency 2` — 同時に処理する言語数を正の整数で指定します。既定値は 2 です。
- `pnpm screenshots --only web` — 5 言語の画像を `screenshots/web/` に出力
- `pnpm screenshots --only store` — ストア用画像を生成。01～05 が推奨、06～08 は差し替え用です。
- `pnpm screenshots --only video --locale ja` — この言語だけ録画します。`--locale` を省略すると全言語が対象です。

`scripts/screenshots/` の `capture.ts`、`captions.json` と HTML を確認します。`music.m4a` は録画時間に合わせてフェードします。`screenshots/chrome-store/` の動画は公式サイトだけがコピーし、再生時に読み込みます。両サイトとも開発開始時とビルド時に画像を `public/screenshots/` にコピーします。

## Vercel

ルートを `docs` に設定し、外部の共有ファイルへのアクセスを許可します。`docs/vercel.json` が `pnpm build` を実行し `.vitepress/dist/` を公開します。`x-toolkit-docs.ntnyq.dev` の DNS 設定後、各言語のトップと `/ja/guide/downloads` などの再読み込みを確認してください。
