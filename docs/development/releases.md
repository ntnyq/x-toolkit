# Release notes

## Prepare pending changes

AI-assisted commits use the project-local [prepare-changelog skill](https://github.com/ntnyq/x-toolkit/blob/main/.agents/skills/prepare-changelog/SKILL.md), as required by `AGENTS.md`. User-facing changes accumulate in `docs/changelog/unreleased.yaml` with five translations and source evidence. Internal-only changes do not need an entry. This workflow is followed by the AI agent. A manual `git commit` does not invoke an AI service.

You can also invoke `$prepare-changelog` explicitly to prepare notes from the current changes, a commit range, or a release tag. For example, ask “Use $prepare-changelog to generate release notes from v0.0.2 to v0.0.3.” Historical backfills preserve other releases. Pending notes receive a version only during release preparation.

## Publish a version

To release, first review and commit the pending notes and their five translations, then run the release command from a clean working tree.

```sh
pnpm release
```

To specify a version, use a command such as `pnpm release --release 0.0.10` instead.

The `preversion` check rejects empty notes, missing or blank translations, duplicate IDs, and an outdated `baseTag` before changing the version. `bump.config.ts` then promotes all pending items into a new entry in `constants/changelog.ts`, adds the corresponding messages to all five locale files, and clears the incorporated pending notes. The release date uses UTC. Existing releases and translations are preserved.

The version bump, history, five locale files, and cleared draft are included in the same release commit. `pnpm release:check` must pass before bumpp creates the commit, tag, or push. It checks that the latest entry matches `package.json`, each release references its own messages, and all five translations have matching keys and placeholders. The tag-triggered Release workflow repeats these checks and verifies the tag matches the package version before creating a GitHub Release.

## Manual version changes

For a manually bumped version, `pnpm release:prepare` performs the same promotion without committing, tagging, or pushing. Review the generated changes and run `pnpm release:check`. If a check fails after generation, the files remain available for correction and review. No release commit or tag is created.

## Read notes in the extension

The changelog is packaged with the extension and makes no release-note network requests. First installation opens the welcome page. Version updates open `changelog.html`. WXT development updates, same-version reloads and browser-only updates do not open the changelog.
