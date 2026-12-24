# Contributing to the Shekyl GUI Wallet

## Architecture

The GUI wallet is a Tauri 2 application:

- **Frontend**: React + TypeScript + Tailwind CSS (in `src/`)
- **Backend**: Rust Tauri commands (in `src-tauri/src/`)
- **Core**: pure-Rust `shekyl-engine-core::Engine`, embedded in-process
  (`src-tauri/src/engine_session.rs`) + Rust `shekyl-scanner`

## Development Setup

1. Install Node.js (version pinned in `.nvmrc`): `nvm use`
2. Install Rust (version pinned in `src-tauri/rust-toolchain.toml`)
3. Install dependencies: `npm install`
4. Run in development: `npm run tauri dev`

## Branching Model

This repo mirrors shekyl-core: **`main` = stable, `dev` = integration**.
Policy: `.cursor/rules/06-branching.mdc`.

- **`main`** is stable. It only advances via a **merge commit** from `dev`
  (`git merge --no-ff dev` / GitHub "Create a merge commit"). No feature
  work, no direct commits. Fast-forward, squash, and rebase dev→main are
  forbidden — they elide the release boundary or fail once `main` has any
  commit not on `dev`.
- **`dev`** is integration. All work branches off dev and merges back to
  dev. Version bumps and CHANGELOG cuts happen on dev.
- **CHANGELOG entries**: a pull request that owes one writes it as a new
  file under `docs/changelog.d/`, named after its branch, and never edits
  `docs/CHANGELOG.md` (`docs/changelog.d/README.md` says how; policy:
  `.cursor/rules/295-documentation-lifecycle-gui.mdc`). Only the release
  cut, step 1 below, moves entries into the CHANGELOG.
- **CI**: `scripts/ci/core_ref.sh` picks the shekyl-core for `ci.yml`,
  `codeql.yml` and `audit.yml`: a work branch with a same-named core branch
  builds against it, code going to `main` builds against the release pin,
  and everything else builds against core `dev`. Release builds
  (`release.yml`) use the same pin, the one line in
  `scripts/release/core-release-ref`. Bump it when pairing the next wallet
  tag with a new core tag.
- **Release flow** (same shape as shekyl-core). The release pull
  request merges a `dev` whose `docs/changelog.d/` holds the README and
  no entry file. The last changelog cut is the last pull request that
  release waits on, and its merge is the commit the release carries.
  1. **Cut the changelog on dev.** Until the cut, each pull request's
     entry is a file of its own under `docs/changelog.d/`. The cut is one
     commit, on a branch off dev, merged by pull request:
     1. List the entries, newest merge first, from the repository root of
        the cut branch before any edit:

        ```bash
        git fetch origin
        git log origin/dev --first-parent --diff-filter=A --name-only --format= \
          -- docs/changelog.d/ | awk 'NF && !seen[$0]++' \
          | while read -r f; do
              if [ -f "$f" ] && [ "${f##*/}" != README.md ]; then echo "$f"; fi
            done
        ```

        The history also names entries an earlier cut deleted, and the
        README, which is always its oldest name. The `if` skips them and
        keeps the listing's exit status 0, so it runs under `set -e`.

        Its count must equal
        `find docs/changelog.d -type f ! -name README.md | wc -l`.
        A file the list misses was added outside dev's first-parent
        history. Give it the place of the merge that added it, then go on.
     2. The release section of `docs/CHANGELOG.md` has this shape, the
        one `3.1.0-alpha.13` and later open with:

        ```markdown
        ## [X.Y.Z] - YYYY-MM-DD

        Paired with shekyl-core `vX.Y.Z`: <the tag
        `scripts/release/core-release-ref` pins, and what this release
        takes from it>.

        - <each entry, newest merge first>
        ```

        The pairing line is one paragraph. The first cut renames
        `## [Unreleased]` to the release heading and adds a fresh empty
        `## [Unreleased]` above it. Entries under the paragraph run
        newest merge first: the listed files in the listing's order, then
        bullets already under `[Unreleased]` when `docs/changelog.d/`
        landed, in the order they have. A bullet added to
        `docs/CHANGELOG.md` by a later merge takes that merge's place
        among the files;
        `git log --first-parent -p -- docs/CHANGELOG.md` names that merge.
        A further cut, for an entry that landed after the rename, inserts
        the new bullets under the pairing paragraph, newest merge first,
        and leaves both headings as they stand.
     3. `git rm` the listed files. The README stays.
  2. **That merge is verified.** CI is green on the commit, and
     `docs/changelog.d/` on it holds no entry file. A pull request that
     merges to `dev` after the cut brings an entry back into this
     release: move it in and delete the file as in step 1, then verify
     the new merge. The release waits until one green commit has both.
  3. Open a PR dev → main titled `Release: vX.Y.Z` (audit trail even
     with one maintainer) once step 2 holds.
  4. Merge with **Create a merge commit** (never FF / squash / rebase),
     while `dev` is still the commit step 2 verified. If `dev` has
     moved, return to step 2 before merging.
  5. Signed annotated tag on **that merge commit**.
  6. Push the tag; `release.yml` builds the installers.
  7. If dev has not moved, reverse-FF dev to the merge
     (`git merge --ff-only main` on dev). dev is not rebased onto main.
- **`v3.1.0-alpha.8` exception:** that tag was signed on dev (`7d209ad`)
  because `main` still carried the April 2026 duplicate-history split.
  The dev→main merge that closed the split does **not** move the tag.
  Subsequent releases tag the merge commit on `main`.
- **Never commit infrastructure directly to `main`**. The April 2026
  split (`main` ahead of dev with infra SHAs dev did not share) is
  closed by the dev→main merge: dev's tree wins; `main`'s unique
  commits remain as first-parent history (append-only, no force-push).

## Code Guidelines

### Input Validation

Every Tauri command that accepts user input checks it before it reaches
the Engine. Names, passwords, addresses and amounts go through
`src-tauri/src/validate.rs`. The recovery phrase goes through
`src-tauri/src/seed_phrase.rs` (`seed_from_phrase`), which decodes it
once. See `docs/GUI_SECURITY.md` for the full validation table.

### Secret Key Handling

- All secrets are wrapped in `Zeroizing<T>` on the Rust side.
- The scanner state (`(LedgerBlock, LedgerIndexes)` from
  `shekyl-engine-state`) and `TransferDetails` implement `ZeroizeOnDrop`.
- `close_wallet` and `shutdown` wipe scanner state explicitly (the
  `Arc<TokioMutex<(LedgerBlock, LedgerIndexes)>>` is reset to the
  empty pair, dropping the old secrets through `Zeroize`).
- Never log, serialize to plaintext, or return secrets in error messages.

### Testing

**Rust tests**: `cargo test -p shekyl-wallet` (run from `src-tauri/`)

**Frontend tests**: `npm test` (Vitest)

**Canary leak tests** (Gate 6): `validate.rs` and `seed_phrase.rs` plant known
canary patterns in secret-like inputs and assert error messages don't leak them.

**Unit vs. sidecar-integration tests**: the backend unit tests run on every
push/PR (`ci.yml` → `cargo test`) and must not need a running daemon. A test
that requires a live `shekyld` sidecar (spawning it, hitting its RPC) is an
_integration_ test: mark it `#[ignore = "requires live shekyld sidecar"]`.
`cargo test` skips `#[ignore]` by default, so CI stays fast and daemon-free;
the release build (`release.yml`) compiles the real sidecar and runs exactly
those tests via `cargo test --release --lib --bins --tests -- --ignored`
(not a bare `-- --ignored`: that flag also compiles rustdoc `ignore`
examples). Run them locally with a
sidecar present the same way. Keep pure logic in unit tests wherever possible —
reserve `#[ignore]` for the cases that genuinely cannot be exercised without a
daemon.

### Security

See `docs/GUI_SECURITY.md` for the threat model, CSP policy, and hardening
checklist. All PRs that touch validation, commands, or wallet bridge must be
reviewed against that document.

## Supply Chain

- Node.js version: pinned in `.nvmrc`
- Rust toolchain: pinned in `src-tauri/rust-toolchain.toml`
- Dependency auditing: `.github/workflows/audit.yml` runs `npm audit` and `cargo audit`
- `package-lock.json` and `Cargo.lock` are committed and must be kept up to date.

### npm Dependency Review (PR Checklist)

Any PR that modifies `package.json` or `package-lock.json` must satisfy:

1. **Justification**: Explain why the new dependency is needed and why an existing
   dependency or built-in API cannot serve the purpose.
2. **`npm audit`**: `npm audit --audit-level=moderate` must pass with zero findings.
   If a finding exists, document the risk assessment and mitigation in the PR.
3. **License check**: New packages must use permissible licenses (MIT, ISC, BSD-2,
   BSD-3, Apache-2.0). Copyleft (GPL, LGPL, AGPL) requires explicit approval.
4. **Size impact**: Run `npm run build` before and after; report the bundle-size
   delta. Dependencies that increase the production bundle by >50 KB require
   justification.
5. **Maintenance health**: Prefer packages with >1,000 weekly downloads, recent
   commits within the last 6 months, and no open critical CVEs.
6. **Lock file integrity**: `package-lock.json` changes must be generated by
   `npm install`, never hand-edited. CI verifies with `npm ci`.
