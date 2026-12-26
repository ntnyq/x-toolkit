# ローカル開発

WXT、Vue 3、TypeScript、Tailwind CSS と shadcn-vue を使用します。Node.js LTS と `package.json` 指定の pnpm で、リポジトリのルートから実行してください。

```sh
git clone https://github.com/ntnyq/x-toolkit.git
cd x-toolkit
pnpm install
```

`pnpm dev` は Chrome、`pnpm dev:firefox` は Firefox を起動し、WXT が変更を監視します。[ドキュメント](./docs.md)は別のワークスペースです。

## ソースからビルド {#build}

- Chrome / Edge では `pnpm build` 後、拡張機能の開発者モードで `dist/chrome-mv3` を展開済みとして読み込みます。
- Firefox 140 以降では `pnpm build:firefox` 後、`about:debugging#/runtime/this-firefox` から `dist/firefox-mv3/manifest.json` を一時的に読み込みます。再起動で削除され、常設には Mozilla の署名が必要です。

変更後は再ビルドし、拡張機能と X を再読み込みします。ボタンが重複したら他の版を無効にします。`pnpm zip` と `pnpm zip:firefox` は `dist/` に配布用ファイルを作成します。

## コミット前の確認

```sh
pnpm test
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm build:firefox
pnpm docs:build
pnpm site:typecheck
pnpm site:build
```

`tests/` の Vitest で解析、URL とメッセージ、キュー、再開、一括保存、重複、履歴、ファイル名、翻訳を確認します。狭い画面の操作も確認し、模擬環境、実際の X、Firefox を区別して記録します。

## 翻訳と共通リソース

`locales/` の `en`、`zh_CN`、`zh_TW`、`ja`、`ko` で YAML の構造、`$1` とファイル名変数をそろえます。自動ではブラウザーの言語を使い、未対応なら英語に戻ります。変更後は画面を開き直してください。`i18n.t('theme.title')` のように参照します。WXT は型付きのキーと `__MSG_extension_name__` などの参照を生成します。アイコンは `assets/images/toolkit.svg`、共通処理は `@ntnyq/utils`、URL の検証はプロジェクト内の関数を使います。
