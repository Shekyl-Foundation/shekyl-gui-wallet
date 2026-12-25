# Shekyl GUI Wallet — Claude Code Context

**Repo:** https://github.com/Shekyl-Foundation/shekyl-gui-wallet (public)
**Sibling:** https://github.com/Shekyl-Foundation/shekyl-core — the node, the
Rust wallet stack this app embeds, and the canonical copies of the shared rules.

A Tauri 2 desktop wallet: a React + TypeScript + Tailwind front end (`src/`) and
Rust Tauri commands (`src-tauri/src/`) around the pure-Rust
`shekyl-engine-core::Engine`, embedded in-process (`src-tauri/src/engine_session.rs`),
with `shekyl-scanner`. `CONTRIBUTING.md` is the architecture and setup reference.

---

## The rules live in `.cursor/rules/`, and they are canonical

This file is orientation only. **`.cursor/rules/*.mdc` is how this repository is
developed**; where this file and a rule disagree, the rule wins, and
`00-mission` wins between rules.

Two series live there (ruled 2026-11-19):

- **Estate rules, 00-99,** are `shekyl-core`'s, copied here verbatim. Never
  edit a copy: a change is a `shekyl-core` pull request that merges first,
  and then the file is copied again. `scripts/ci/check_estate_manifest.py`
  holds the copies to `shekyl-core` dev's `.cursor/rules/ESTATE_MANIFEST`.
  `ci.yml`'s rule-gates job runs that compare, the scope gate and the
  vacated-number gate on every pull request, before the wallet build.
  `core-drift.yml` repeats the estate compare daily.
- **The GUI's own rules, 201-299.** A GUI companion to an estate rule keeps
  its last two digits (`206-branching-gui` beside `06-branching`).

A number that was renumbered or retired is listed in
`.cursor/rules/vacated-numbers.tsv`, is never reused, and is never cited
(`scripts/ci/check_vacated_rule_numbers.py`). A rule of `shekyl-core`'s own
series (1xx) is cited as `shekyl-core`'s, with its number there.

Rules that apply to everything:

- [`00-mission`](.cursor/rules/00-mission.mdc) — the priority hierarchy
- [`06-branching`](.cursor/rules/06-branching.mdc) and
  [`206-branching-gui`](.cursor/rules/206-branching-gui.mdc) — `main` stable,
  `dev` integration; work branches off `dev`; a pull request merges on its
  owner's `merge-ready` label; release flow in `CONTRIBUTING.md`
- [`08-worktree-hygiene`](.cursor/rules/08-worktree-hygiene.mdc) — the tested
  tree is the shipped tree
- [`37-internal-information-boundary`](.cursor/rules/37-internal-information-boundary.mdc)
  — this repository is public: write the role, never the host
- [`38-shared-estate-coordination`](.cursor/rules/38-shared-estate-coordination.mdc)
  — **before using any Foundation host, read and claim in the private
  `shekyl-dev` repository's `infrastructure/USAGE.md`**; a long-running test on
  a host is a `quiet` claim nobody else disturbs
- [`83-input-grammar`](.cursor/rules/83-input-grammar.mdc) — the input grammar
- [`90-commits`](.cursor/rules/90-commits.mdc) — commit and PR discipline
- [`95-documentation-lifecycle`](.cursor/rules/95-documentation-lifecycle.mdc)
  — document classes, status banners, archive-or-contract, FOLLOWUPS
  one-liners, CHANGELOG scope
  - GUI part:
    [`295-documentation-lifecycle-gui`](.cursor/rules/295-documentation-lifecycle-gui.mdc)
    — a pull request's CHANGELOG entry is a new file under
    `docs/changelog.d/`; the release cut moves it

Wallet-specific: [`225-rust-architecture`](.cursor/rules/225-rust-architecture.mdc),
[`227-composition-decomposition`](.cursor/rules/227-composition-decomposition.mdc),
[`228-command-surface`](.cursor/rules/228-command-surface.mdc),
[`251-node-and-npm`](.cursor/rules/251-node-and-npm.mdc),
[`252-typescript-and-react`](.cursor/rules/252-typescript-and-react.mdc),
[`80-usability`](.cursor/rules/80-usability.mdc),
[`81-no-protocol-knowledge`](.cursor/rules/81-no-protocol-knowledge.mdc),
[`82-failure-mode-ux`](.cursor/rules/82-failure-mode-ux.mdc),
[`48-one-owner-per-fact`](.cursor/rules/48-one-owner-per-fact.mdc) and its
GUI part [`248-one-owner-per-fact-gui`](.cursor/rules/248-one-owner-per-fact-gui.mdc)
(every file the wallet keeps has a kind and one owner, in an inventory the
gate `scripts/ci/check_fact_inventory.py` holds to the code). Security:
[`30-cryptography`](.cursor/rules/30-cryptography.mdc),
[`35-secure-memory`](.cursor/rules/35-secure-memory.mdc),
[`36-secret-locality`](.cursor/rules/36-secret-locality.mdc),
[`44-decoding-untrusted-bytes`](.cursor/rules/44-decoding-untrusted-bytes.mdc), and
`docs/GUI_SECURITY.md` — every Tauri command validates user input through
`src-tauri/src/validate.rs`.

**This repository is public.** Foundation host names, addresses and
operational state never go in it — not in docs, code, commit messages or PR
bodies. Name the role (`the floor device`, `an internal node`), never the host;
the details live in `shekyl-dev`.

## Build and test (what CI runs, `.github/workflows/ci.yml`)

```bash
python3 scripts/ci/check_rule_scope.py --repo gui
python3 scripts/ci/check_vacated_rule_numbers.py --repo gui
npm ci
npm run lint && npm run typecheck && npm run build && npm test
scripts/ci/check_file_size_ratchet.sh
scripts/ci/check_command_surface.sh
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

Run the Rust gates from inside `src-tauri/`: its `rust-toolchain.toml` pins the
toolchain, and the same command run elsewhere uses a different one. Run them
before claiming a change is done.
