# Inbox

A desktop manager for GitHub Notifications powered by [`forges`](https://forges.link/), with noise-reduction rules adapted from [`antfu/refined-github-notifications`](https://github.com/antfu/refined-github-notifications) and embedded GitHub enhancements from [`antfu/refined-github-userscript`](https://github.com/antfu/refined-github-userscript).

Instead of rebuilding the GitHub UI, **Inbox** pairs a focused, keyboard-first notification sidebar (default ~1:3 resizable split) with an embedded native Chromium `WebContentsView` for `github.com`.

## Features

- **Side-by-side GitHub browser**: Persistent `github.com` login inside Electron `WebContentsView` with resizable 1:3 split pane, collapsible browser view, and zero CSP issues.
- **Auto-dismiss noise engine**:
  - Closed / merged issues & PRs (when already read or `subscribed`)
  - Renovate / Dependabot / bot dependency PRs (when not participating)
  - New commits pushed to subscribed PRs
  - Cancelled & outdated CI workflow runs
  - Stale `review_requested`, `ci_activity`, and resolved approval notifications
  - Older semver releases when a newer release exists
  - Custom user rules (repo glob, reason, author/bot, title regex, state, age → `markDone`, `markRead`, or `unsubscribe`)
  - Persistent **Dismissed Log** and **Dry-Run** preview mode
  - Local **Pin / Save** toggle that always bypasses auto-dismiss
- **Batched GraphQL enrichment via `forges`**: Enriches thread state (`open`/`closed`/`merged`/`draft`), bot authors, human avatars, hover summaries, and notable reactions (≥3) cached in SQLite (`node:sqlite`).
- **Built-in GitHub enhancements**: Optional per-feature toggles ported from [`antfu/refined-github-userscript`](https://github.com/antfu/refined-github-userscript) (Image Lightbox, Last Read Indicator, Refined Notifications).
- **Keyboard-first triage**: `j`/`k` navigate, `⌥X` (`Alt+X`) mark done & advance (works even while focused inside GitHub), `m` unsubscribe & done, `s` pin, `r` refresh, `/` search.

## Installation

Download the latest macOS `.dmg` (`arm64` for Apple Silicon or `x64` for Intel) from [GitHub Releases](https://github.com/antfu/inbox/releases) and drag **Inbox** into your Applications folder.

## Authentication

GitHub's Notifications API requires a **classic token** (`gho_` or `ghp_` with `notifications` / `repo` scope). Inbox resolves credentials in this order:

1. Manual classic token saved in Settings (encrypted with Electron `safeStorage`)
2. `FORGES_GITHUB_TOKEN` or `GITHUB_TOKEN` environment variable
3. Automatic detection from `gh auth token` (GitHub CLI)

## Local Data & Cache

Both `pnpm dev` and packaged builds share the same local data and cache directory at `~/.antfu-inbox` (SQLite database `antfu-inbox.sqlite`, settings, custom rules, pins, enrichment cache, and embedded GitHub browser session/cookies). Set `ANTFU_INBOX_DATA_DIR` to override this location.

## Development

```bash
pnpm install
pnpm dev
```

### Quality Gates & Packaging

```bash
pnpm ci       # lint, typecheck, knip, unit tests, and production build
pnpm dist     # build macOS .dmg & .zip via electron-builder
```

## Release

Releases are triggered automatically when a version tag (`v*`) is pushed. To cut a new release:

```bash
pnpm release
```

This runs [`bumpp`](https://github.com/antfu-collective/bumpp) to bump `package.json`, commit the release, create the `v*` git tag, and push to GitHub.

## License

[MIT](./LICENSE.md) License © Anthony Fu
