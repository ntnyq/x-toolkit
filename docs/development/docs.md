# Documentation

The VitePress site is the `docs` package in the pnpm workspace. Install dependencies once with `pnpm install` at the repository root. Both packages share `pnpm-lock.yaml`.

## Work locally

| Command from the repository root | Purpose                                                                    |
| -------------------------------- | -------------------------------------------------------------------------- |
| `pnpm docs:dev`                  | Start the development server and reload edited pages.                      |
| `pnpm docs:build`                | Check internal links and generate static files in `docs/.vitepress/dist/`. |
| `pnpm docs:preview`              | Serve the latest local build. Rebuild after editing.                       |

Open the URL printed by the server. Check all five languages, including the navigation, search results and images on a narrow screen.

## Add a page

1. Write the English page under `docs/guide/` or `docs/development/`. Add the same relative path under `docs/zh/`, `docs/zh-TW/`, `docs/ja/` and `docs/ko/`. The language menu uses these matching paths.
2. Update navigation in `docs/.vitepress/config.ts` and labels in `docs/.vitepress/labels.json`. Use relative Markdown links between pages and keep shared screenshots in `screenshots/web/<locale>/` at the repository root. Each site copies its supported languages into `public/screenshots/` on startup and build.
3. Update all five `index.md` files when a change affects the home page. Edit the privacy policy in `docs/PRIVACY.md`. Each language page includes the corresponding section from that file.
4. Run `pnpm docs:build` and check the result with `pnpm docs:preview`. Leave generated files out of Git.

## Regenerate screenshots and videos

Run `pnpm screenshots` at the repository root. The script prepares Playwright Chromium, builds the Chrome extension and loads local sample posts and visits in temporary browser profiles. The first browser download requires internet access. Video recording needs `ffmpeg` and `ffprobe` on your PATH with libx264 and AAC support.

- `pnpm screenshots --concurrency 2` limits capture to two languages at a time (the default). Use a positive integer to change the limit.
- `pnpm screenshots --only web` updates web images for all five languages.
- `pnpm screenshots --only store` updates store screenshots and promotional artwork in all five languages.
- `pnpm screenshots --only video --locale zh-CN` records only the Simplified Chinese video. Omit `--locale` for every applicable language. Store assets support `en`, `zh-CN`, `zh-TW`, `ja` and `ko`.

Find store assets in `screenshots/chrome-store/<locale>/`. Images 01 through 05 are the suggested uploads and 06 through 08 are alternatives. Each video uses the original instrumental track in `scripts/screenshots/music.m4a` with fades timed to the recording. After UI changes, review the steps and crop heights in `capture.ts`, text in `captions.json` and HTML templates in the same folder. The website copies videos in all five languages at startup and build time. The browser loads the current language’s video only after the visitor clicks **Play walkthrough**. Inspect the generated assets and restart the development servers or rebuild the sites.

## Deploy to Vercel

Set **Root Directory** to `docs` when importing the repository. Include files outside the root directory so the build can read the workspace lockfile and the shared extension icon.

`docs/vercel.json` runs `pnpm build` inside `docs/` and publishes `.vitepress/dist/`. Vercel and VitePress both use clean URLs.

Add `x-toolkit-docs.ntnyq.dev` to the project's domains and follow the DNS instructions in Vercel. After deployment, open all five home pages and reload a nested page such as `/zh/guide/downloads`.
