# Shekyl GUI Wallet

Cross-platform desktop wallet for Shekyl (SKL), built with **Tauri 2**, **React**, and **Rust**.

> **New to Shekyl?** Read the [User Guide](docs/USER_GUIDE.md) for a
> beginner-friendly walkthrough of every feature.

## Features

- **FCMP++ privacy** — full-chain membership proofs replace ring signatures,
  giving every transaction an anonymity set equal to the entire UTXO set;
  live curve tree statistics shown in Chain Health and the Security Panel
- **3-layer security model** — membership proof (FCMP++), hybrid spend
  authorization (Ed25519 + ML-DSA-65), and amount privacy (Bulletproofs+);
  compact SecurityBadge in the header with detailed SecurityPanel in Settings
- **Real-time proof progress** — FCMP++ proof generation, PQC signing, and
  broadcast stages streamed from the C++ wallet2 core through the FFI and
  Tauri event system — no cosmetic timers
- **Live chain health dashboard** — emission era, release tempo, burn rate,
  stake ratio, total burned/staked, hash rate, block reward, anonymity set
  size, curve tree depth, and tree root from the daemon
- **Per-wallet staking** — stake and claim rewards directly from the wallet;
  tier selection (Tier 0/1/2) with live APY estimates, accrual pool
  commingling explanation, and plausible deniability on claims
- **In-wallet mining** — start/stop mining from the GUI with thread control,
  background mining toggle, live hash rate gauge, and privacy note about
  60-block coinbase maturity
- **Help Center** — expandable guide sections covering Getting Started,
  Mining, Staking, Security and Privacy (FCMP++/PQC), Multisig, and a
  Glossary of key terms
- **Network switching** — MainNet / TestNet / StageNet with automatic daemon
  URL configuration and persistent testnet banners
- **9-decimal canonical SKL display** — 6-decimal readability with full
  precision available
- Create, open, import, and manage Shekyl wallets via wallet2 C++ FFI
- Send and receive SKL with real progress feedback
- Transaction history with fee, timestamp, and confirmation status
- Modern dark UI with the Shekyl gold & purple design system

## Architecture

```
Frontend:  Vite + React 19 + TypeScript + Tailwind CSS 4
Backend:   Rust (Tauri 2) — JSON-RPC client to shekyld daemon
                           + C++ FFI bridge to wallet2 (shekyl-core)
IPC:       Tauri invoke bridge + Tauri events (progress callbacks)
TLS:       rustls (no OpenSSL dependency)
```

The Rust backend connects to a `shekyld` daemon via JSON-RPC for chain health,
staking, and economic data, and via plain HTTP endpoints for mining control.
Wallet-side operations (create, transfer, stake, claim) are handled in-process
by `shekyl-engine-core::Engine`, embedded directly via `engine_session.rs` —
pure Rust, no C++ wallet2 and no separate wallet process. Progress events
(FCMP++ proof generation, PQC signing, broadcast) flow through an `mpsc`
channel to the Tauri event system.

## Prerequisites

### All platforms

- [Rust](https://rustup.rs/) >= 1.77
- [Node.js](https://nodejs.org/) 24 LTS (see `.nvmrc`; CI uses the same pin
  for audit and `lts/*` for lint/test/release)
- npm >= 10

### Linux (Debian / Ubuntu)

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget \
  file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

### macOS

Xcode command line tools are required:

```bash
xcode-select --install
```

### Windows

- [Microsoft Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
- [WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (included in Windows 11)

## Development

```bash
# Install dependencies
npm install

# Start development mode (hot-reload frontend + Rust backend)
npm run tauri dev

# Type-check the frontend
npm run typecheck

# Lint
npm run lint
```

### Version management

The version is defined once in `package.json` and synced everywhere:

```bash
# Set the version in package.json, then sync it
npm run version:sync                  # propagates to Cargo.toml + tauri.conf.json
```

**Pre-genesis versions carry their sub-version as semver build metadata:**
`3.1.0+alpha.10`, not `3.1.0-alpha.10`. Every format the release builds
accepts that string as-is: Tauri requires semver, RPM forbids `-` in a
version, and Debian and RPM order `+alpha.9` before `+alpha.10`. The release
**tag** keeps the pre-release form, `v3.1.0-alpha.10`, because shekyl-core
reserves the first tag without `-alpha`/`-beta`/`-rc` for genesis
(`RELEASE_PROMOTION.md` §3). Package managers rank `3.1.0+alpha.N` above a
plain `3.1.0`, so **the genesis release takes a version above the alpha
series** (for example `3.1.1`); semver gives build metadata no ordering, so
npm and Cargo are indifferent. Edit `package.json` by hand for a version with
build metadata: `npm version` drops it.

The frontend reads `__APP_RELEASE__` at build time via Vite's `define`: the
release's name as its tag spells it (`3.1.0-alpha.10`), derived from the
version, so `Sidebar.tsx` shows the name of the release a person downloaded
and never needs a manual edit.

## Testing

### Frontend (Vitest + React Testing Library)

```bash
npm test                # Single run (65 tests, 13 suites)
npm run test:watch      # Watch mode
npm run test:coverage   # With V8 coverage report
```

Tests live alongside the code in `__tests__/` directories. Tauri IPC calls
are mocked via `@tauri-apps/api/mocks` so tests run without a Rust backend.

### Rust backend (cargo test)

```bash
cd src-tauri
cargo test              # 10 tests
```

### Linting

```bash
npm run lint                              # ESLint
npm run typecheck                         # TypeScript
cd src-tauri && cargo fmt --check         # Rustfmt
cd src-tauri && cargo clippy --all-targets -- -D warnings  # Clippy
```

## CI/CD

The project uses GitHub Actions with two workflows:

- **CI** (`.github/workflows/ci.yml`) — runs on every push/PR to `main`:
  ESLint, TypeScript type-check, Vitest, Rustfmt, Clippy, and cargo test.
- **Release** (`.github/workflows/release.yml`) — a `v*` tag push builds
  the wallet for Linux (`.deb`, `.rpm`, `.AppImage`), Windows (NSIS installer) and
  macOS ARM64, each with a `shekyld` sidecar built from the paired
  shekyl-core tag (`scripts/release/core-release-ref`), and publishes them
  as a GitHub pre-release for an alpha, beta or rc tag. A manual dispatch is the dry
  run: the same builds, kept as run artifacts, with no release created.
  Dispatch it on the release branch before tagging, naming the core release
  commit as `core_ref` if the core tag does not exist yet:
  `gh workflow run release.yml --ref <release-branch> -f core_ref=<core-sha>`.

## Build

The build bundles `shekyld` as a sidecar, so
`src-tauri/binaries/shekyld-<target-triple>` must exist first — with a
`.exe` suffix on Windows. See [`src-tauri/binaries/README.md`](src-tauri/binaries/README.md)
for where that binary comes from; without it the Tauri build script stops
with `resource path binaries\shekyld-<triple>.exe doesn't exist`.

```bash
# Production build: the bundles this platform ships (see below)
npm run tauri build
```

Build artifacts are placed in `src-tauri/target/release/bundle/`:

| Platform | Format |
|----------|--------|
| Linux | `.deb`, `.rpm`, `.AppImage` |
| macOS | `.dmg`, `.app` |
| Windows | NSIS `-setup.exe` |

**`bundle.targets` in `tauri.conf.json` lists exactly these formats**, and
Tauri builds the ones that belong to the platform it runs on, so the release
workflow and a local build produce the same bundles with no flags. MSI is
not listed: no release ships it. The version convention above is what lets
the `.rpm` build: RPM forbids `-` in a version, which Tauri CLI 2.12
enforces, and Tauri offers no RPM-only version (`bundle.linux.rpm` sets only
`release` and `epoch`).

## Project Structure

```
shekyl-gui-wallet/
  .github/workflows/       # CI and release pipelines
  src/                      # React frontend
    components/             # Sidebar, Header, BalanceCard, NetworkBadge,
                            # ChainHealthPanel, EmissionGauge, StakeTierCard,
                            # SecurityBadge, SecurityPanel, TestnetBanner
      __tests__/            # Component unit tests
    pages/                  # Dashboard, Send, Receive, Mining, Staking,
                            # Transactions, Settings, ChainHealth, Help,
                            # ImportWallet
      __tests__/            # Page unit tests
    context/                # DaemonProvider (30s polling), useDaemon hook
    types/daemon.ts         # Shared TypeScript interfaces for daemon RPC
    lib/format.ts           # SKL formatting utilities (9-decimal atomic)
    test/setup.ts           # Vitest global setup (RTL matchers, Tauri IPC mock)
    vite-env.d.ts           # Global type declarations (__APP_RELEASE__)
    styles/globals.css      # Tailwind CSS with Shekyl color palette
  scripts/
    sync-version.mjs        # Propagates package.json version → Cargo.toml, tauri.conf.json
  src-tauri/                # Rust backend
    src/
      lib.rs                # Tauri app builder, state management, command registration
      commands.rs           # Daemon + mining + wallet + staking + security commands
      daemon_rpc.rs         # Typed daemon calls for shekyld (chain, mining, curve tree)
      node_link.rs          # The one held channel to a node on another computer or a service
      remote_node.rs        # A node on another computer: address, SOCKS, bundle, account key
      engine_session.rs     # In-process Engine session: lifecycle, refresh, P-scan, staking
      state.rs              # App state (node on another computer, network, held channel)
      main.rs               # Entry point
    tauri.conf.json         # App metadata, window config, bundle settings
    capabilities/           # Tauri 2 permission system
    rustfmt.toml            # Rust formatting rules
  public/assets/            # Branding SVGs
  vitest.config.ts          # Vitest configuration
  docs/
    USER_GUIDE.md           # Beginner-friendly walkthrough of every feature
    CHANGELOG.md            # Wallet-specific changelog
    changelog.d/            # Each open change's CHANGELOG entry, until the release cut
    INSTALLATION.md         # End-user installation guide
```

## License

BSD-3-Clause. See [LICENSE](LICENSE) for details.

Copyright (c) 2026, The Shekyl Foundation.
