# Refined Notifications

An Electron desktop manager for GitHub Notifications powered by [`forges`](https://forges.link/) and the noise-reduction rules from [`antfu/refined-github-notifications`](https://github.com/antfu/refined-github-notifications).

Instead of rebuilding the GitHub UI, it pairs a focused, keyboard-first notification sidebar (default ~1:3 resizable split) with an embedded native Chromium `WebContentsView` for `github.com`.

## Features

- **Side-by-side GitHub browser**: Persistent `github.com` login inside Electron `WebContentsView` with resizable 1:3 split pane, collapsible browser view, and zero CSP issues.
- **Auto-dismiss noise engine**:
  - Closed / merged issues & PRs (when already read or `subscribed`)
  - Renovate / Dependabot / bot dependency PRs (when not participating)
  - New commits pushed to subscribed PRs
  - Cancelled CI workflow runs
  - Stale `review_requested` and `ci_activity` older than *N* days
  - Custom user rules (repo glob, reason, author/bot, title regex, state, age → `markDone`, `markRead`, or `unsubscribe`)
  - Persistent **Dismissed Log** and **Dry-Run** preview mode
  - Local **Pin / Save** toggle that always bypasses auto-dismiss
- **Batched GraphQL enrichment via `forges`**: Enriches thread state (`open`/`closed`/`merged`/`draft`), bot authors, human avatars, and notable reactions (≥3) cached in SQLite (`node:sqlite`).
- **Keyboard-first triage**: `j`/`k` navigate, `⌥X` (`Alt+X`) mark done & advance (works even while focused inside GitHub), `m` unsubscribe & done, `s` pin, `r` refresh, `/` search.

## Authentication

GitHub's Notifications API requires a **classic token** (`gho_` or `ghp_` with `notifications` / `repo` scope). The app resolves credentials in this order:

1. Manual classic token saved in Settings (encrypted with Electron `safeStorage`)
2. `FORGES_GITHUB_TOKEN` or `GITHUB_TOKEN` environment variable
3. Automatic detection from `gh auth token` (GitHub CLI)

## Development

```bash
pnpm install
pnpm dev
```

### Quality Gates & Packaging

```bash
pnpm ci       # lint, typecheck, knip, unit tests, and production build
pnpm dist     # build macOS .app / .dmg via electron-builder
```

## License

[MIT](./LICENSE.md) License © Anthony Fu
