# Repository Guidelines

## Project Structure & Module Organization

X Toolkit is a WXT extension for saving videos, GIFs, and live replays from X/Twitter. It uses Vue 3, TypeScript, and Tailwind CSS + shadcn-vue.

- `entrypoints/`: capture/content scripts, background download management, and popup, options, and welcome pages.
- `features/<feature>/`: one directory per feature. Follow the [feature directory rules](.agents/rules/features.md) when adding or reorganizing features.
- `components/` and `composables/`: shared UI, themes, and overlay targets.
- `utils/`, `types/`, `constants/`: shared media models, validation, storage, and constants.
- `locales/`: five YAML translations; `assets/images/toolkit.svg`: source icon.
- `tests/<category>/` contains automated tests. Shared test helpers live in `tests/helpers/`.
- `docs/screenshots/` contains UI previews.
- `dist/` and `.wxt/`: generated output; do not edit or commit.

## Build, Test, and Development Commands

Use Node.js LTS and the pnpm version pinned in `package.json`. Follow the [dependency version rules](.agents/rules/dependencies.md) when adding or updating dependencies in any workspace.

- `pnpm install`: install dependencies and prepare WXT types.
- `pnpm dev` / `pnpm dev:firefox`: start browser development sessions.
- `pnpm build` / `pnpm build:firefox`: build into `dist/chrome-mv3` / `dist/firefox-mv3`.
- `pnpm zip` / `pnpm zip:firefox`: package distributable archives.
- `pnpm test`: run the Vitest suite once.
- `pnpm typecheck`: check TypeScript and Vue types.
- `pnpm lint`: run ESLint; `pnpm format`: apply oxfmt; `pnpm format:check`: verify formatting.

## Coding Style & Naming Conventions

Use TypeScript (`.ts`) by default for all source code, tests, and scripts, including manual tests and one-off scripts. Only switching to non-TypeScript programming or scripting files such as `.js`, `.mjs`, `.cjs`, or `.py` requires an explanation and explicit user approval. Vue components, HTML entry points, styles, configuration data, and documentation require no such approval.

Use two-space indentation, single quotes, no semicolons, and trailing commas. Follow `eslint.config.mjs` and `.oxfmtrc.jsonc`. Use TypeScript, Vue Composition API with `<script lang="ts" setup>`, PascalCase component filenames, and `useXxx.ts` composables. Prefer `@ntnyq/utils` for general utilities. Keep translation keys and placeholders consistent across all locales.

Prefer shadcn-vue components for UI controls. Reuse the components in `components/ui/` first. When a component is missing, add the matching shadcn-vue component using `components.json` and follow the existing theme, accessibility, and overlay conventions.

Follow the [naming guidelines](.agents/rules/naming.md) when adding or renaming functions and values. Follow the [composable parameter guidelines](.agents/rules/composables.md) when adding or refactoring Vue composables.

## Source Comment Workflow

- After adding or modifying source code, always read and apply the global `$add-comments` skill before final validation, task completion, or commit.
- Review declarations, members, and logic added or modified by the current task, including those in new files.
- Automatically add missing comments, update outdated comments, and expand single-line JSDoc into multiline blocks. Follow the skill's scope, exclusions, and formatting conventions.
- Limit comment edits to the current task. Preserve code behavior and unrelated changes.
- Skip this workflow for read-only tasks and changes outside the skill's supported file types.

## Testing Guidelines

Use Vitest's `test` and `expect` in `tests/<category>/<feature>.test.ts`, with descriptive behavior-based test names. Add regression coverage for parsing, message validation, downloads, preferences, and lifecycle changes. No numeric coverage threshold is configured. Before submitting, run tests, formatting checks, lint, typecheck, and both browser builds. For UI changes, check popup/content interactions and narrow layouts; distinguish mocked browser checks from real X/Firefox verification.

## Automation and Focus

- Run automation in the background by default. Prefer headless browsers, background APIs, and isolated tests that preserve the user's active application, window, tab, and keyboard focus.
- If an operation requires taking focus, first explain why, which windows or tabs it will affect, and how long or how often it will take focus. Ask for explicit permission and wait for the user's approval before proceeding. This includes bringing Chrome or DevTools to the foreground, switching active tabs, and sending system-wide keyboard or mouse input.
- Limit foreground actions to the approved scope. Without approval, defer those actions, continue independent background work, and report any skipped checks.

## Commit & Pull Request Guidelines

Write all Git commit messages in English, including the subject and body. Follow the history's Conventional Commit prefixes: `feat:`, `fix:`, and `chore:`. Keep commits focused. PRs should describe behavior changes, link relevant issues, list validation performed, and include screenshots for UI changes.

## Security Boundaries

Preserve sender and payload validation. Accept direct downloads only from HTTPS MP4 URLs on `video.twimg.com`. Replay tasks may fetch HTTPS HLS resources from the captured playlist host when it is `video.twimg.com` or `prod-fastly-p.video.pscp.tv`. Capture existing page responses without collecting authentication tokens or bypassing access restrictions.

## Documentation Updates

- Link every feature title under Features in `README.md` to the corresponding English documentation page or section. Link every feature title under 功能 in `README.zh-CN.md` to the corresponding Simplified Chinese page or section (`/zh/`). Verify the links and anchors in both lists after editing.
- Limit each feature description to 90 characters in `README.md` (Features) and 40 characters in `README.zh-CN.md` (功能). Count rendered text after the `—` separator, including spaces, punctuation, link labels and inline code content. Exclude Markdown syntax and link destinations. Summarize the main use. Check both lists after editing.
- For each user-facing feature addition, change, or removal, review the documentation site (`docs/`), website (`site/`), and both READMEs. Update affected content in the same change, including guides, navigation, feature lists, FAQs, and screenshots as needed.
- Keep all supported languages in sync for each affected surface. Check labels, defaults, limitations, and shortcuts against the implementation. Link to the matching localized guide.
- Run `pnpm docs:build` for documentation site changes and `pnpm site:typecheck` and `pnpm site:build` for website changes. Verify changed links and anchors in each language.

## Release Notes Workflow

- Before an AI-assisted commit, read and apply [prepare-changelog](.agents/skills/prepare-changelog/SKILL.md). Also use it when preparing a release or generating notes from Git history.
- Prepare notes for the intended commit scope, including partially staged changes. Skip changes without a user-facing effect.
- Accumulate pending changes in `docs/changelog/unreleased.yaml` with all five translations. Keep unreleased behavior separate from published entries in `constants/changelog.ts`.
- At release preparation, reconcile pending data with the release's commits, update the bundled entries and locale keys, and keep the latest entry aligned with `package.json`.
- Use `pnpm release` from a clean working tree after committing reviewed pending notes. Its preversion check validates the draft and current translations before the bump; `bump.config.ts` then synchronizes the new release and all five locales and includes those files in the release commit.
- For a manually bumped package version, use `pnpm release:prepare` to promote the reviewed pending notes without Git effects. Run `pnpm release:check` before committing or tagging; the Release workflow repeats this check and verifies its tag against the package version before publication.
- Preserve the GitHub Release body generated by `pnpm exec changelogithub` in the [Release workflow](.github/workflows/release.yml). Upload release assets separately. Rerun the workflow when the release body needs to be regenerated.
- Preparing notes alone does not authorize a commit, version bump, tag, push, or publication. For an already-authorized commit, include its related notes and continue after validation.
