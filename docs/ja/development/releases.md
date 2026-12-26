# 更新履歴

## 未公開の変更

AI を使ったコミットでは `AGENTS.md` に従い [prepare-changelog](https://github.com/ntnyq/x-toolkit/blob/main/.agents/skills/prepare-changelog/SKILL.md) を使います。利用者に影響する変更と根拠を 5 言語で `docs/changelog/unreleased.yaml` にまとめます。内部変更は省略できます。手動の `git commit` は AI サービスを呼び出しません。

`$prepare-changelog` で現在の差分、コミット範囲、タグを指定できます。過去の履歴を補う場合も他の版を残し、未公開分はリリース時にバージョンを割り当てます。

## リリース

翻訳を確認してコミットし、変更のない状態で `pnpm release` または `pnpm release --release 0.0.10` を実行します。事前検証後、内蔵履歴と翻訳に変更を反映し、公開分を下書きから削除します。日付は UTC です。バージョン、履歴、翻訳、下書きをまとめてコミットします。`pnpm release:check` がバージョン、キー、置換変数を検証し、GitHub Release でもタグとの一致を確認します。

手動でバージョンを更新した場合は `pnpm release:prepare` を実行し、差分を確認して `pnpm release:check` を実行します。

## 拡張機能で確認

初回はようこそ画面、更新時はオフライン対応の `changelog.html` を開きます。WXT の開発中、同じ版の再読み込み、ブラウザーのみの更新では自動表示しません。
