# Local development

Built with **WXT + Vue 3 + TypeScript + Tailwind CSS + shadcn-vue**.

## Set up the workspace

Use Node.js LTS and the pnpm version pinned in `package.json`.

Run commands from the repository root. The root package builds the extension. The [documentation site](./docs.md) lives in the `docs` workspace package.

```sh
git clone https://github.com/ntnyq/x-toolkit.git
cd x-toolkit
pnpm install
```

## Run the extension

Run `pnpm dev` for Chrome or `pnpm dev:firefox` for Firefox. WXT watches the source files during development.

## Build and load from source {#build}

Run `pnpm build` to create the Chromium extension.

For **Chrome / Edge**, enable **Developer mode** on the browser's extensions page, select **Load unpacked**, and choose `dist/chrome-mv3`.

For **Firefox 140+**, run `pnpm build:firefox`, then load `dist/firefox-mv3/manifest.json` at `about:debugging#/runtime/this-firefox`. This is a temporary installation and is removed when Firefox restarts. Permanent installation requires Mozilla signing.

After changing the source, rebuild, reload the extension, and refresh X. Disable older copies if duplicate download buttons appear.

Use `pnpm zip` or `pnpm zip:firefox` to create distributable archives in `dist/`.

## Checks before submitting

```sh
pnpm test
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm build:firefox
pnpm docs:build
```

Tests run with Vitest and are grouped by feature under `tests/`. Coverage includes video capture and parsing, URL and message validation, queue recovery, concurrency, batching, duplicate reminders, history cleanup, filename safety, localization, and download lifecycle behavior.

For UI changes, check popup and content interactions at narrow widths. Distinguish mocked browser checks from real signed-in X downloads and Firefox runtime verification.

## Translations and shared assets

The `locales/` directory contains translations for `en`, `zh_CN`, `zh_TW`, `ja` and `ko`. The extension uses the browser's language and falls back to English. After changing the browser's interface language, reopen extension pages and reload X.

To add a language, copy `locales/en.yaml`, keeping all keys and placeholders such as `$1`. Do not translate filename template variables. Tests check translation keys, placeholders, document language declarations, and error message completeness. Browser error codes are preserved for troubleshooting.

Locale messages use nested YAML namespaces, for example `theme.title`, `filename.template`, and `download.state.queued`. Keep the same structure and placeholders in all five locale files, and access messages with `i18n.t('theme.title')`. WXT generates typed dotted keys and flattens them with underscores for browser messages. Manifest references therefore use forms such as `__MSG_extension_name__`.

`assets/images/toolkit.svg` is the icon source. WXT generates the required PNG sizes. General utilities use `@ntnyq/utils`, while domain-specific functions handle video source and download request validation.
