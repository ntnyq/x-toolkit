# Documentation

The VitePress site is the `docs` package in the pnpm workspace. Install dependencies once with `pnpm install` at the repository root. Both packages share `pnpm-lock.yaml`.

## Work locally

| Command from the repository root | Purpose                                                                    |
| -------------------------------- | -------------------------------------------------------------------------- |
| `pnpm docs:dev`                  | Start the development server and reload edited pages.                      |
| `pnpm docs:build`                | Check internal links and generate static files in `docs/.vitepress/dist/`. |
| `pnpm docs:preview`              | Serve the latest local build. Rebuild after editing.                       |

Open the URL printed by the server. Check both languages, including the navigation, search results and images on a narrow screen.

## Add a page

1. Write the English page under `docs/guide/` or `docs/development/`. Add the same relative path under `docs/zh/` for Simplified Chinese. The language menu uses these matching paths.
2. Add both links in `docs/.vitepress/config.ts`. Use relative Markdown links between pages and keep shared screenshots in `docs/screenshots/`.
3. Update `docs/index.md` and `docs/zh/index.md` when a change affects the home page. Edit the privacy policy in `docs/PRIVACY.md`. Each language page includes the corresponding section from that file.
4. Run `pnpm docs:build` and check the result with `pnpm docs:preview`. Leave generated files out of Git.

## Deploy to Vercel

Set **Root Directory** to `docs` when importing the repository. Include files outside the root directory so the build can read the workspace lockfile and the shared extension icon.

`docs/vercel.json` runs `pnpm build` inside `docs/` and publishes `.vitepress/dist/`. Vercel and VitePress both use clean URLs.

Add `x-toolkit-docs.ntnyq.dev` to the project's domains and follow the DNS instructions in Vercel. After deployment, open `/` and `/zh/` and reload a nested page such as `/zh/guide/downloads`.
