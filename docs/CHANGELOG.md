# Shekyl GUI Wallet Changelog

## [Unreleased]

- **A wallet that closes during a read says the session ended.** Core's
  wallet now keeps its records in one owner that answers questions in turn.
  A balance, staking view, history, lookup, note or payment request read
  while the wallet closes says the session ended, as the wallet RPC does,
  instead of a failed read. Paired with shekyl-core #2013.
- **A send that never reached the chain says that it is over and unpaid.**
  A dropped send read "Your funds are spendable again", which was false when
  it ended because another send spent one of its coins. A failed or dropped
  send now says, under its row as well as on hover, that it never reached the
  chain, that the recipient was not paid by it, and to send again if you
  still mean to pay: the words shekyl-cli uses. A send whose coins the wallet
  can no longer see (after a rescan from above them, or a reorg) used to read
  Dropped, though it may have paid the recipient. It now reads Unwatched, and
  says to ask the recipient before you pay again. A send you had given up
  reads Unwatched too while those coins stay out of view, and Abandoned again
  once a later scan holds them. Paired with shekyl-core #2002.
- **A node that stops responding during a call is said as that.** The wallet
  waited up to an hour and then said the node had closed the connection. It
  now ends the connection itself once the node has sent nothing for a while,
  says so, and asks you to check the node before sending again. This version
  and the node it connects to must be updated together. Paired with
  shekyl-core #1973.
- **A wallet stopped while it was being created can be opened.** Its
  membership file (`.curvetree`) could be left half-made, and the wallet then
  refused to open, blaming the disk. Core now creates that file, and a
  staker's shard file (`.pstore`), whole and readable by your account alone.
  A half-made file from an earlier version is named, with what to do: delete
  it and open the wallet again. Paired with shekyl-core #2000.
- The lock follows shekyl-core #2004, in which `shekyl-mempool` takes
  `futures-channel` and `shekyl-daemon-rpc` takes `shekyl-thread-ledger`. Both
  are already in the wallet's graph; nothing in the wallet changes.
- **A shard card says when your node is still syncing.** A node behind the
  chain cannot fetch a shard, and the card would have shown only that it
  could not draw it. It now says to try again once the node has caught up,
  and its picture asks again when clicked. Paired with shekyl-core #1963.
- **ML-DSA comes from fips204 0.5.2, as shekyl-core's does.** The 0.5.1
  release could compile to a conditional branch on a secret coefficient on
  some targets (RUSTSEC-2026-0707); 0.5.2 fixes it. Paired with
  shekyl-core's move to 0.5.2.
- **The Staking page no longer has a Return button or a drainable figure.**
  A stake's money comes back once, when the stake ends: the wallet returns
  the released funds and the rewards together. Taking some out while the
  stake served sent extra transactions that could be tied to each other.
  Paired with shekyl-core's removal of `drain` and `get_drain_balance`.
- **A stake fetches its shards first, and pays after.** Paired with
  shekyl-core #1918. Staking saves the stake and answers at once; nothing is
  sent until every shard it must keep is on this computer. "Your stake" shows
  how far that is and cancels the stake until then, also while the node is
  away. A wallet closed before the SKL is sent, or a fee that rose, shows the
  terms as they are now and asks for agreement again.
- **Staking work in progress is "offered to the node", not "sent".** "Your
  stake" called a stake, claim, return or release sent when the node may only
  have queued it. It now says "offered to the node, not confirmed" and how
  many times it was offered.
- **The Staking page counts stakes, not bonds, at the top.** It called a
  stake still fetching its shards a bonded slot. "Your stake" says how far
  each one is.
- **A shard picture still loading no longer stops the wallet closing.** The
  wallet refused to close because something still used it, until the node
  had answered.
- A staking wallet that cannot open says why in a plain sentence, without
  the wallet's folder or the program's own terms.
- **The notice for a node that stopped is one sentence.** It showed all the
  node had printed since its start, with the data folder.
- **The wallet says when the node's clock is behind.** A node whose clock is
  behind refuses every new block, and the wallet went on saying "Synced" over
  a chain that stood still. A line under the header now says that the clock
  appears to be behind, by about how much, and which computer to check: this
  one, or the one the node runs on. The header says "Clock behind" in place
  of "Synced". Nothing else changes: a send, a stake and mining work as they
  did. Paired with shekyl-core #1961.
- **A send your node takes but has not checked yet reads as delivered.**
  A node that is behind the chain, or busy, now keeps a send and checks it
  in its turn. The Send page says the transaction reached your node and that
  it need not be sent again, with what Tor meant for it as for an accepted
  send. The wallet collects the node's answer itself. A Collect on the
  Staking page that the node has not checked yet says so too, and is not
  called sent: the wallet offers it again while it is open, and the funds
  come free if the network never takes it. Paired with shekyl-core #1944.
- **Collecting too early says what the wallet is doing.** Paired with
  shekyl-core's fixed claim and release shapes. While a stopped stake's last
  rewards are still being claimed, Collect says the wallet returns them with
  the collateral once they confirm, and asks you to keep it open. There is
  no need to collect again. It shows as a wait, not a failure.
- **The Staking page no longer says a stopped stake must be collected.** The
  wallet brings the funds back by itself after the release, and it can do
  that only while it is open. The confirmation says so too. Collect asks for
  the funds at once.
- **A shard card says when your node's own Tor is down.** The node then
  cannot fetch any shard, and the card said that the shard's holders had not
  served it. It now names the node's Tor, and its picture asks again when
  clicked. Paired with shekyl-core's `SHARD_NODE_TOR_DOWN`.
- **A proof is a file.** Proving a payment or a reserve asks where to save
  the proof and writes a new file that only your account can read; a file
  that is already there is never replaced. Checking asks for the file. The
  proof itself is no longer shown or pasted: a reserve proof can run to a
  million characters. A file that is the other kind of proof, or was damaged
  on its way, is said for what it is. Paired with shekyl-core's armored
  proofs, so a proof made by alpha.13 or earlier no longer reads.
- **Stake on the market, with the terms shown first.** Paired with
  shekyl-core's market stake (#1916). The Stake card asks what to
  commit in one of three ways: an amount of SKL, an amount of disk space, or
  shards you choose from the list. It then shows what the stake would commit
  you to: at least what it takes from the balance, in one figure, with the bond, which
  comes back, apart from the fees, which do not; the disk space and the
  shards; when the bond comes back and what losing part of it takes; the
  expected pay or "not known yet"; and that the send returns change to this
  wallet. The fees line opens to show each of the four fees. The password is asked for
  beside those terms, and the stake is on exactly the shards and the amount
  shown. Changing the choice puts the terms away, and choosing it again
  asks for new terms.
- **A stake that cannot be made yet says what it waits for.** No shard has
  closed, none is final, or none has a price, each with the block and about
  how long that is. An amount too small says how much is needed in SKL. A
  network fee that rose after the terms were shown asks for new terms.
- **The Shards page says why a closed shard has no picture.** One that is
  not final yet names the block it can be drawn from; one nobody holds says
  so; one whose holders did not serve it says how many were tried, in how
  many attempts, and how each ended. A node busy with another fetch asks to
  try again shortly. A shard's served count that the node has not made reads
  "not counted yet", not 0.
- **Shards that have closed and are not final take one line.** It says how
  many there are and when the next is final, and opens the full list. While
  the node is syncing it names the block and gives no time.
- **The Shards, Staking and Help pages say "shard" throughout.** They called
  the same thing an archive in some places and a shard in others.
- **The network badge names the wallet's own network.** With no node
  answering, it said mainnet on every network, and the testnet and stagenet
  banner was gone.
- **The drop-down boxes can be read on Linux.** "Expires" on the Receive page
  and the two filters on Transactions showed white text on a near-white box.
- **A refused send says what to do about it.** Every refusal read "Confirm
  to try again", which met the same refusal when the wallet or its node was
  behind. The Send page now says what to wait for, or that the payment is
  over and its funds are released, or to check Transactions first when
  another transaction already spends the same money.
- Build: the wallet's library is an rlib only, so `cargo test` no longer
  writes two builds of it to one file; CI fails on such a collision.
- **The wallet follows the chain, and answers from it only at the tip.**
  Paired with shekyl-core's sync leg: once a wallet opens, core scans the
  chain in the background, and the wallet no longer runs its own scan. A
  balance, the history, a transfer, a send, a stake, an unstake, a
  collect or a proof answers once the wallet has reached its node's tip;
  a wallet a few blocks behind waits for them, and one further behind says
  it is catching up, with how many blocks it has to go, in place of a
  figure. A node still syncing says so the same way. The header says
  syncing while the wallet is behind its node. A wallet whose scans are
  failing says what failed, not that it is catching up. "Refresh now" and
  "Rebuild history" ask core's sync leg to do the scan.
- **A new wallet starts near the tip of the chain.** Nothing can have been
  paid to a wallet before it existed, so a created wallet scans from a
  little below its node's height and not from the first block. With no node
  to read, or on a short chain, it scans from the first block. A restored
  wallet still scans from the height given, or from the first block.

## [3.1.0-alpha.13] - 2026-12-15

Paired with shekyl-core `v3.1.0-alpha.13`: `scripts/release/core-release-ref`
names that tag, and the release takes the bundled `shekyld` and Tor from its
signed gitian archives.

- **Remove what alpha.12 kept on testnet and stagenet, wallets included.**
  shekyl-core alpha.13 is a regenesis on both: the genesis block now also
  pays the six Foundation seed nodes, so each network has a new genesis
  block and a new network id, alpha.12's chain does not continue, and its
  testnet coins do not exist on the new chain. Remove the Shekyl data folder
  (`~/.shekyl` on Linux, FreeBSD and macOS, `%LOCALAPPDATA%\Shekyl` on
  Windows), which holds this wallet's `wallets` and its settings in
  `shekyl-gui-wallet`. A node given alpha.12's data directory refuses it and
  names the directory. Regtest's genesis is unchanged.
- **The wallet and its node move together.** The bundled node is
  shekyl-core alpha.13's, which answers daemon RPC 4.17 (alpha.12's answered
  4.7). The wallet refuses a node of any other version before it reads
  anything from it, so this wallet cannot use an alpha.12 node and the
  alpha.12 wallet cannot use this one.
- **The bundled Tor is 0.4.9.18 (Expert Bundle 16.0.4).** shekyl-core's
  alpha.13 notes say what it fixes. The wallet starts only the pinned files,
  so nothing is configured by hand.

- **A stake's reply says `pending`, and a stake on a wallet that has not
  synced yet says so.** The stake's `state` is `pending`, the word the
  staking view uses for the same stake (shekyl-core wallet RPC 0.39.0).
  A stake on a wallet that has not synced a block is refused with core's
  not-synced sentence: let the wallet sync, then stake again. Before, it
  was an internal error.

- **Every command the wallet shows a node's operator names the wallet's
  network unless it is mainnet.** The enrollment command, the command that
  adds a missing grant, the refusals that ask for enrollment again, and the
  bundle export a missing or unreadable bundle asks for now read
  `shekyl-cli --network <network> ...` on testnet, stagenet and regtest,
  and leave `--network` out on mainnet, `shekyl-cli`'s default. Before,
  they named no network, so
  on testnet or stagenet the operator who ran one enrolled the wallet on
  mainnet's node instead.
- **Opening, closing and quitting always leave the wallet in one known
  state.**
  - **Every open runs core's background driver.** The driver posts a
    stopped stake's release once its cooldown ends. Before, an open left it
    out, so the collateral stayed bonded and nothing could be collected.
  - **A close either finishes or leaves the wallet open as it was.** A send
    or a stake can still be using the wallet, or a built send not yet
    submitted can stop the save. The wallet then stays open with its
    background work running. The page shows the reason under the button
    that tried, and the close works once that has finished. Before, a
    refused close dropped the wallet's background work and showed the
    person a locked screen. The wallet's files stayed held, so the next
    unlock was refused.
  - **A stake closes and reopens the wallet with the same steps.**
  - **Quitting the app always saves and closes the wallet.** This includes
    quitting while a send is outstanding.
  - **An unlock never opens a wallet without its password.** Unlocking the
    wallet that is already open checks its password and refuses a wrong
    one. Unlocking a different wallet while one is open is refused, and
    the wallet already open is not shown instead.

- **The wallet finds "this computer"'s service the way core does, and a
  service's leftover record no longer stops it.** The wallet now asks
  whether this computer's service node is there before it reads the
  service's record (shekyl-core RT-W14 step 3). A record a crashed service
  left behind latches nothing, and the wallet starts its own node as if the
  record were not there. A service that says it is starting or stopping, or
  that cannot be confirmed now, is shown in core's words, nothing is
  started beside it, and nothing is latched, so the next start finds it as
  it then is. A service running with its channel off, and a check that finds
  something wrong at the service's place, are held by the latch as a
  service and a failed check already are.
- **ML-DSA comes from fips204 0.5.1 on crates.io, as shekyl-core's does.**
  The wallet drops its `[patch]` of the Shekyl fork of fips204 0.5.0: the
  0.5.1 release carries the fork's fixes (no conditional branch on a secret
  coefficient with overflow checks on, GHSA-76g4-mq38-7mcv; `inv_ntt`
  reduces its own input, GHSA-qm6h-6xvj-x26r), and the fork is retired
  (shekyl-core #1838).
- **A configured node folder keeps each network in its own subfolder,
  mainnet included.** When you choose where the wallet's node keeps its
  data, mainnet's chain is now in a `mainnet` folder inside it, as testnet's
  is in `testnet`, which is the layout the node itself uses (shekyl-core
  `INPUT_GRAMMAR.md` IG-13; Rick, 2026-12-11).
- **Estate rules 44 and 45, copied from shekyl-core, and the wallet held
  to them.** The wallet's manifest now denies `unsafe_code` for every
  target, and the library and binary roots carry `#![deny(unsafe_code)]`,
  which a compiler flag cannot lower. The two tests that call libc allow it
  on the statement. Two conversions of decoded values no longer use `as`:
  a multisig descriptor's member count widens with `usize::from`, and the
  bonded-slot count from the wallet file is refused, not truncated, past
  `u32`. What is left of rule 44 here is in `docs/FOLLOWUPS.md`.
- **One latch for "this computer", cleared only by a person.** When
  something that is not this account's node answers at the node's local
  address, or a service is there, the wallet, its engine and the node's
  start now share one record of it, core's: whichever meets it first, every
  other call is refused in the same words without dialling the address
  again. Nothing clears it by itself, not a timer and not the node
  starting. Start checks the address once more: it starts nothing while the
  check still fails, and with nothing there it starts the wallet's node and
  lets that node's own check decide. "Connect again" checks once and starts
  nothing. The notice now offers Start for a failed check, and "Check
  again" while a service is there. Withdrawing a stake that is only planned
  needs no node and goes ahead; unstaking a posted stake is refused by the
  node's check as a node-target refusal (Rick, 2026-12-10).
- **The Staking page lists the chain's frozen archives.** It uses the same
  coverage list and pictures as the Shards page. The sample shard set and
  its preview commands are gone.
- **Staking is one step: an amount and a password.** The Staking page's
  Stake card funds the stake and plans its bond in one call (`stake` with
  an `amount`), replacing the separate activation and the Fund button; the
  `stake_in` command is gone, as it is from the wallet contract
  (shekyl-core `SINGLE_STAKE_ENTRY.md` SV-Q1). Unstake now answers what
  happened without sending anything: a stake not yet sent was withdrawn,
  or a serving stake stopped and the wallet releases it when its cooldown
  ends (SV-Q5). A refused stake shows the wallet contract's own sentence,
  the same one the wallet RPC answers with. A stake whose funding never
  landed is shown as `unfunded`, with nothing held.

- **serde_json is 1.0.157 (RUSTSEC-2026-0649, -0650).** Older versions
  skip validation when a `RawValue` is built from a map, and parsing an
  untrusted `Value` can overflow the stack. The lock moves to core's
  version.

- **Core can call the drift check as a report.** `core-drift.yml` takes an
  `advisory` input: a failing core checkout, `cargo check` or command
  surface then warns, names itself in the summary, and the job succeeds.
  shekyl-core sets it until beta (Rick, 2026-12-07), because the two
  repositories keep landing out of step while the daemon settles and a red
  there held core's merges. The wallet's own pull requests, its schedule
  and dispatch leave it unset and still fail on a break.

- **Every build of the wallet has overflow checks on, as shekyl-core's
  builds do.** A build profile applies only in the manifest being built,
  so until now the wallet compiled core's crates with overflow checks off:
  other code than core builds, and than core's rustc 1.97.1 miscompile
  review and the fips204 patch assume.

- **The wallet hardens its process before anything else, and a panic ends
  it.** Its first step is shekyl-core's process hardening, as every core
  program's is: no core file on Unix, and no other program of the same
  account can attach to it (the dumpable flag cleared on Linux, tracing
  disabled on FreeBSD). A panic is reported on standard error and ends the
  wallet, on Windows without a crash dump. A wallet that cannot apply the
  hardening says so and exits. With that in place the wallet aborts on a
  panic, as core does, and the Windows release is checked by shekyl-core's
  constant-time branch gate before it is uploaded.

- **The wallet builds on rustc 1.97.1.** shekyl-core moved to 1.97.1
  because every rustc from 1.77 to 1.96 miscompiles a by-value `Copy`
  argument (rust-lang/rust issue 155241), and it now refuses an older
  compiler. `rust-toolchain.toml` and the release job pin 1.97.1. One new
  clippy lint is fixed: the wallet list sorts by key.

- **A node on another computer is read over its channel (core RT-W12).**
  Settings, and the node editor shown before a wallet is open, name such a
  node by the bundle its operator exported, its address, and the SOCKS
  proxy for an onion address. Beneath it is this account's key for the
  network: its fingerprint and the command the node's operator runs to
  enroll it, with a copy button and "Connect again". A service node on
  this computer is read over its loopback channel the same way, so "Use
  the service's node" is gone. One held connection serves the status
  reads, the Mining page and the wallet engine. A node that refuses the
  key is said with the operator's command and is never retried on its
  own. "Connect again" with a wallet open takes up an enrollment or a
  grant for that wallet's engine too, not only for the status reads and
  the Mining page. A bundle file is read through core's one bundle reader,
  which refuses a file far longer than a bundle without reading it whole.
  Importing a node's bundle again drops the connection made with
  the old one, and is refused while a wallet is open on that node. A
  node kept from an earlier session stays the node when its bundle is
  gone: every read and a wallet's create or open say to import the bundle,
  and the wallet never reads this computer's node in its place. Whether
  "this computer" is the wallet's own node or a service is read from its
  rendezvous at each read, so a read right after a change of network
  never goes to the other network's node, and the Mining page polls a slow
  node only after its last answer. The
  wallet asks for every grant, and the node gives what it enrolled. When a node has not given the mining grant, the Mining page
  names the grant and the exact command that adds it, and asks nothing
  more until the person connects again. The plaintext HTTP client is gone,
  and the wallet's own node is started without `--rpc-admin-listen none`,
  which the daemon no longer accepts. The proxy item in FOLLOWUPS is closed
  by this change.

- **The balance shows money that is still syncing.** Core now leaves out of
  a send any output its curve tree is not ready to spend yet, which in
  practice is the window between opening a wallet and its first refresh
  (shekyl-core #1625). That money stays in the balance: `get_balance` gains
  `syncing` (`balance` = spendable + syncing + incoming), and the Balance
  Card shows it under Spendable, "+ <amount> still syncing", only when there
  is some. Spendable money never drops out of the balance without showing
  where it went. The card re-reads the balance every 15 seconds and when the
  window regains focus, as the transaction history does, so money still
  syncing moves to Spendable without leaving the page.
- **Estate rule 44, decoding untrusted bytes, is copied from shekyl-core.**
  Every decoder of bytes from outside the process bounds a count before it
  sizes an allocation, allows the cast lints only per site with a reason,
  and refuses malformed input instead of panicking. The rule moved out of
  shekyl-core's Rust-architecture rule so that it holds in every
  repository; rule 45 now points at it.
- **ESLint reads types.** `eslint.config.js` uses typescript-eslint's
  type-checked set, and turns on `switch-exhaustiveness-check` and
  `no-floating-promises`. A `switch` that misses a member of its union now
  fails the lint. The 150 places the set flagged are fixed. Every handler
  given to a button or a form catches its own failure. Two did not: the
  Tor settings' file dialog now says a failure, and the multisig
  fingerprint and response copies no longer say "copied" when the
  clipboard refused. Tests fail a command with the value `invoke` really
  delivers, a string or an object, through `src/test/tauri.ts`. Rule 252
  states the set.
- **A release dry run reads core's archive names again.** Core's release
  grammar changed how gitian names its archives: a commit build is now
  `<version>-<nine hex digits>` (`3.1.0-989107dc1`) and a release
  `v<version>`. `core_archive.py archive-commit` read the old bare commit
  prefix, took `3.1.0-989107dc1` for a tag, and refused every dry run. It
  now resolves both forms, refuses any other name without asking GitHub, and
  checks that the Linux daemon reports the same build, release or commit,
  that the archives are named with.

- **The two React hooks rules that were off are on.** ESLint now runs
  `react-hooks/set-state-in-effect` and `react-hooks/purity`, and the
  fourteen places they flagged are fixed. Reads set state when they answer,
  not as their effect starts; retries say "loading" from their own button.
  The staking page drops its drainable figure when staking turns on or off.
  The wallet closing unmounts that page, so the figure is never carried
  into another wallet. The multisig page reads the time from a clock held
  in state, not during render. The seed-phrase quiz draws its four positions
  once, when the wallet is created. Rule 252 states both rules.

- **The front end installs on Node 24 only.** `package.json`'s `engines` is
  `^24.15.0`, the major line `.nvmrc` pins and CI tests. It admitted Node 22
  and 26 too, which no CI run installs on. `.npmrc`'s `engine-strict=true`
  refuses any other Node at `npm install` and `npm ci`. Rule 251 states it.

- **The rules are shekyl-core's estate set plus the GUI's own series, and CI
  holds both.** The estate rules (00-99) and their three gates are copied
  verbatim from shekyl-core. One light job in `ci.yml` runs all three
  gates and their selftests on every pull request: the copies against
  shekyl-core dev's manifest, the scope gate, and the vacated-number gate.
  `core-drift.yml` repeats the estate compare daily once this reaches
  `main`. The GUI's own rules move to 201-299: `225-rust-architecture`,
  `227-composition-decomposition`, `228-command-surface`, a new
  `206-branching-gui` for the `merge-ready` label, and `251-node-and-npm`
  and `252-typescript-and-react`, which state what the front end's gates
  already enforce. The retired, core-only and stale copies are deleted.
  Clippy now runs with `--all-targets`, as estate rule 45 says CI does.

- **A send with Tor off says the link is encrypted, and what it still
  shows.** From shekyl-core alpha.13 every clearnet link between nodes is
  encrypted. The review card used to say that network was unencrypted. It
  now says: "The link is encrypted, but the peers your node connects to can
  see its address." This matches the node's own status line. This build
  pairs with the core that encrypts the link; an earlier node does not.

- **The release's live tests keep their nodes' data where the daemon
  accepts it.** The daemon refuses a data directory under one another
  account can write, `/tmp` included, so these tests would have failed at
  the next release. They now use core's test fixture directory, and an
  ordinary CI test checks that the daemon accepts it.

- **CI builds `main` against the core it ships with.** `ci.yml`,
  `codeql.yml` and `audit.yml` built `main` against core `dev`, so `main`
  went red whenever core changed an API after a release. One script,
  `scripts/ci/core_ref.sh`, now picks the core: a same-named core branch
  first, then the release pin for code going to `main`, then core `dev`.
  The pin is one line in `scripts/release/core-release-ref`, read by
  `release.yml` too. `core-drift.yml` builds a pull request's merge commit,
  so a main-to-dev back-merge is tested as the tree that lands.

- **A wallet this build cannot read has a way back on the Unlock page.**
  When a wallet's files were written by another version, the page now
  offers "Restore from your recovery phrase" in place of the forgotten
  password hint. Restoring under a name already in use says to choose
  another name, and the wallet already there is not changed.

- **A new wallet writes no preferences file.** The wallet used to write
  `<wallet>.prefs.toml` and `<wallet>.prefs.toml.hmac` beside the wallet
  when it was created; shekyl-core deleted that file and its crate
  (shekyl-core `docs/WALLET_SETTINGS.md`), and the GUI read none of its
  settings. A pair an earlier build left beside a wallet is not read,
  moved or deleted; you may remove it.

- **The audit fails on an "unsound" advisory, and the one it ignores is
  checked.** `cargo audit` now denies unsound advisories, as shekyl-core's
  does. glib 0.18's RUSTSEC-2024-0429 (`VariantStrIter` reads a NULL
  pointer) stays in the graph through Tauri's GTK3 stack and is ignored,
  and `scripts/ci/check_unreached_advisories.py` holds that ignore in the
  same audit job: no package but glib, and nothing in the wallet's own
  source, names `array_iter_str` or `VariantStrIter`, and any further
  unsound ignore needs a row in its table. The scan refuses a package
  directory that is missing, empty or unreadable, so a graph read in part
  can't pass. The wallet's dependencies follow core's reviewed versions:
  fips203/204/205 0.5.0, zeroize 1.9.2 and the rest of core's
  crypto-closure review.

- **CI no longer splices a branch name into a shell script.** The core
  checkouts in `ci.yml`, `codeql.yml`, `audit.yml` and `core-drift.yml`
  read the pull request's branch from an environment variable, so a branch
  named with `$(...)` can't run a command. The branch lookup also matches
  the exact core branch: a bare name matched any core branch ending in
  `/<name>`.

- **The wallet's dependencies are core's.** Every package the wallet
  shares with shekyl-core is at the version core's lock holds, including
  every package on a proving, signing, wiping, RNG or seed path, which is at
  the version core's test vectors and constant-time checks ran against
  (shekyl-core `rust/.cargo/crypto-closure.toml`): zeroize, generic-array,
  rand, aes and the rest step back to those versions, and redb 4.6, rustix
  1.1.6 and tokio 1.54 come with core's. heapless 0.7 (unsound) is gone.
  `core-drift.yml` checks both on its daily run and on a pull request that
  changes `src-tauri/Cargo.lock`, naming each package that differs. The
  node's config file is TOML 1.1.

- **"Your stake" says what each outstanding staking record sets aside.**
  Under each record in progress the panel says how much is set aside for
  it, that nothing is (a zero-fee reward claim reserves no inputs), or,
  before the staking scan has run, that it is not known yet. The amount is
  core's (`staking_info`'s `reserved`, WR-Q6), so a record with an end
  date is no longer left to look as if it held funds or held none.

- **The window's web view keeps nothing outside the per-account root.**
  On Linux and Windows its data is in `webview` in the GUI's settings
  folder (`~/.shekyl/shekyl-gui-wallet/webview`,
  `%LOCALAPPDATA%\Shekyl\shekyl-gui-wallet\webview`); on macOS the web
  view keeps nothing at all. Earlier releases left web view data in
  `org.shekyl.wallet` folders: `~/.local/share/org.shekyl.wallet` on
  Linux, `~/Library/WebKit/org.shekyl.wallet` and
  `~/Library/Caches/org.shekyl.wallet` on macOS, and
  `%LOCALAPPDATA%\org.shekyl.wallet` on Windows. This wallet does not read
  them, and they can be removed.

- **Each network keeps its wallets in its own folder.** The default wallet
  folder is `wallets/<network>` in the per-account root
  (`~/.shekyl/wallets/mainnet`, `%LOCALAPPDATA%\Shekyl\wallets\testnet`),
  as `shekyl-cli` already keeps them; core names it once for both
  (`shekyl_engine_file::paths::wallet_dir_in`). Switching network before a
  wallet is open lists that network's wallets. A folder you chose yourself
  is used as it is, on every network. A network's folder is made when a
  wallet is created or restored in it; starting the app, switching
  network or opening a wallet makes none. alpha.12's wallets in the flat
  `wallets` folder are not listed: move them into the folder of their
  network.

## [3.1.0-alpha.12] - 2026-11-20

Paired with shekyl-core `v3.1.0-alpha.12`: `release.yml` clones that tag for
the bundled `shekyld` and the Engine path-deps.

- **Remove everything alpha.11 kept, wallets included.** shekyl-core
  alpha.12 is a regenesis: every network's genesis block changed, so
  alpha.11's chain does not continue and its wallets mean nothing on the new
  one. Remove the whole Shekyl data folder (`~/.shekyl` on Linux, FreeBSD
  and macOS, `%LOCALAPPDATA%\Shekyl` on Windows), and the places alpha.11's
  wallet kept things outside it, which this wallet does not read: its
  wallets on macOS (`~/Library/Application Support/shekyl/wallets/`) and on
  Windows (`%APPDATA%\shekyl\wallets\`), and its settings, the folder
  `org.shekyl.wallet` in `~/.config` on Linux, in
  `~/Library/Application Support` on macOS and in `%APPDATA%` on Windows.
  This wallet keeps its wallets in `wallets` and its settings in
  `shekyl-gui-wallet` inside the data folder. A node given alpha.11's data
  directory refuses it and names the directory.
- **The wallet and its node move together.** The bundled node is shekyl-core
  alpha.12's, which answers daemon RPC 4.7. The wallet speaks 4.x and
  refuses a node of another version before it reads anything from it, so
  this wallet cannot use an alpha.11 node and the alpha.11 wallet cannot use
  this one.
- **Keep your wallets on a local disk.** A wallet sends and stakes only when
  its save is confirmed: on a local NTFS volume on Windows, on a local disk
  on Linux, macOS and FreeBSD. On a network share, or on Windows a volume
  other than NTFS, it still saves but sends and stakes nothing, and says why.

- **A stake's funding that went out but could not be saved says so.** When
  the wallet could not save the node's answer to a stake's funding, the
  notice says the node has them, they must not be sent again, and the
  wallet asks about them when it reopens, in the same words as Send.
- **An unlock refusal stays with its file.** A refusal is shown only for
  the file it was given for, by its full path: after a change of wallet
  folder, a file of the same name there is not shown the old file's
  refusal or offered a new wallet.
- **Unlock always names a file the folder holds.** After a change of
  wallet folder, the selection is the file picked if the new folder holds
  it, otherwise the folder's first file; the picker shows it, and Unlock
  opens it. A pick from the old folder no longer leaves an Unlock button
  that does nothing.
- **A network switch before a wallet is open stays switched.** A read of
  the node connection that was under way when the network or the node
  address changed no longer paints the old one back over the bar, and the
  node editor no longer sends the old network back.

- **A stake that could not be saved says why.** When the wallet cannot
  save a stake's record safely before sending it (a read-only file, a
  network drive, a volume that cannot confirm the write), nothing is sent,
  and the wallet names the cause and what to change before trying again,
  in the same words the wallet RPC answers with.

- **Wallets live where the node's data does, on every platform.** The
  default wallet folder is `~/.shekyl/wallets` on Linux, FreeBSD and macOS
  and `%LOCALAPPDATA%\Shekyl\wallets` on Windows: `wallets` under the
  per-account root shekyl-core names (`shekyl_os_account`), read from the
  account interface rather than `HOME` or `%APPDATA%`. macOS used
  `~/Library/Application Support/shekyl/wallets` and Windows used Roaming
  `%APPDATA%\shekyl\wallets`, which domain profiles copy to servers. The
  wallet makes that root at its start as the node does (owner-only on
  Windows). If it cannot, it makes nothing there: it says which folder
  failed and why, asks for a wallet folder, and does not start its node.
  An account with no home has no default folder, and the wallet asks for
  one instead of writing to the working directory.
  - The wallet's settings move with them: `gui-config.json`, the node's
    `daemon.json` and its `shekyld.stderr` are in `shekyl-gui-wallet` in
    the same root, no longer in the app's config folder
    (`~/.config/org.shekyl.wallet`, Roaming `%APPDATA%\org.shekyl.wallet`,
    `~/Library/Application Support/org.shekyl.wallet`). Settings kept
    there by an earlier version are not read.
  - So does the shard card render cache, to `shard-visual` in the same
    folder, out of the app's cache folder (`~/.cache/org.shekyl.wallet`,
    found through `XDG_CACHE_HOME` or `HOME`). Without a root the cards
    are drawn on every view and nothing is kept.

- **A send that was not sent stays yours to confirm again or cancel.** When
  a send could not be saved, or the chain moved under it, or it could not
  be re-anchored yet, or it needs its inputs chosen again, nothing was sent
  and the review stays open: confirm to try again once the cause is fixed,
  or cancel to release the funds. Staking's fund works the same way. A send
  that may already be on the network is left to the network, as before.
  Which failures leave the send with you is the engine's answer, not the
  wallet's own list.

- **The wallet's node no longer reads the machine's daemon settings file.**
  It runs on the wallet's own settings and the daemon's defaults, so a
  service installed on the same computer can no longer stop it from
  starting when you change its Tor or clearnet settings.

- **The wallet says what your node will do with a send.** When your node
  would not send a transaction hidden behind Tor, the header says why, in
  the node's own words.
  - The review card says so before you confirm: a held transaction waits on
    your node until Tor carries it and does not go out over the open
    network. An offline node's send is not offered.
  - After the node accepts a send, the wallet says whether it is waiting or
    is going out over the open network. Pending sends show as "Held on your
    node" for as long as the node holds them.
  - Settings shows the fixes the node offers for its Tor, each in the
    node's words. Taking one restarts the node with it; the wallet keeps
    it in its own settings and never writes the node's configuration file.
    "Go back to the bundled Tor" undoes it, even when the node will not
    start.

- **The wallet holds its own node, and has full access to it.** The wallet
  starts its node holding an owning connection (shekyl-core's
  `shekyl-spawn`), and calls it on the owner's leg, where it is the node's
  administrator. Mining works from the Mining page again: the miner pays
  the open wallet's address, and the node restarts once to take it.
  Settings shows the node's Tor state in the node's own words.
  - Closing the wallet stops the node cleanly; nothing kills it, and a
    wallet that crashes cannot leave a node behind. Tor's cache is written
    back, so the next start is a quick one.
  - Changing network or the miner's address shows "Stopping the node…"
    until the running node is gone, with a Force stop button. Force stop is
    the only thing that kills a node.
  - A node of yours already running on the network is not used. The wallet
    says so and offers "Stop it and start the wallet's own". If the data
    directory is still held after that node took its stop, the wallet names
    the directory and keeps trying at growing intervals; "Stop waiting"
    ends that, kills nothing, and leaves a Retry.
  - Opening another wallet restarts the node only while it is mining, so
    the running miner pays the open wallet. Otherwise the node is left
    alone until mining is started.
  - Something else answering at the node's local address is reported as a
    security failure, and nothing is started or retried.
  - Before any wallet is open, the welcome and unlock screens show the
    node's state with its actions, and let you choose the network and the
    node address.
  - With a wallet open, the node it uses does not change: close the wallet
    to name another node or network. Settings' "Close Wallet" button
    closes it.
  - A node that is slow to start says so after ten seconds, with Force
    stop. The start that follows stopping your own node offers "Stop
    waiting" throughout.
  - A setting that could not be applied because the node did not start is
    tried again when you choose it again.
  - The wallet reads its node over the node's own local connection, never
    over a network port, and the node opens no such port. An address you
    type is used as it is.
  - If this computer's node runs as a service, the wallet starts none
    beside it, says so, and offers to use the service's node.
  - If the miner cannot be moved to the wallet you open, it is stopped and
    the wallet says so.
  - The wallet remembers the network you chose, and its node starts on it.
    A wallet set to testnet never starts a mainnet node first.
  - The wallet's node takes no inbound connections over clearnet by
    default; it only dials out. Settings has "Accept incoming connections
    over clearnet" to turn them on, which restarts the node.
  - "Keep daemon running after wallet closes" answers that it is not yet
    implemented.
- **The balance shows its legs, and the fee tiers have one spelling.**
  shekyl-core's wallet PR 2 (A17, A18) makes the balance
  `spendable + incoming`, each leg once, with the wait until
  incoming money is spendable, shown as a time ("about 8 minutes", the
  blocks times core's block spacing), and the sends in flight beside it; the
  card's headline is the balance, and "Available" and "Pending" are gone
  with the fields they read (`liquid`, `unlocked`, `pending`). The fee
  tiers are `economy`, `standard` and `high`, lowercase, read through
  core's one `FeePriority`; the third is "High", and the quote's fields
  are `economy`, `standard` and `high`. The tier hints say "may take
  longer" and "fastest" rather than counting blocks.
- **A send whose verdict could not be saved says so.** shekyl-core now
  saves a send before its bytes leave and saves the node's verdict before
  the submit returns (A19). When that second save fails the send still
  stands, and the Send page says, beside the verdict, that the wallet could
  not save the node's answer and will ask about the send if it stops before
  its next save. The wallet builds against core's renamed submit and build
  calls and its `SubmitReceipt`.
- **The wallet speaks the daemon's 4.0 interface.** shekyl-core alpha.12
  renamed the daemon's methods and fields (`CORE_RPC_VERSION` 4.0). The
  wallet now reads the node through core's own client and types, so a
  renamed field is a build error, not a figure that silently reads zero:
  the chain read is `daemon_status` with the tip's header and curve tree,
  the shard list is `shard_coverage`, and the sidecar health check is the
  node's `version` read. Figures the node does not report are no longer
  shown as zero: the stake ratio, staker pool, total staked and tier lock
  lengths are gone from the Chain Health panel and the Staking page (no
  daemon ever served them), the node's build string is gone (the wallet's
  own node does not share it), and a last block, curve tree, shard profit
  or settlement budget the node has not reported reads "—". The Mining page
  no longer takes an address or a background switch: the node mines to the
  address it was started with, the page shows it, and when the node refuses
  the wallet's mining controls the page says so in the node's words.
- **Blocks are shown by their number.** What the wallet shows people says
  "block" and a block's own number, counted from 0 at genesis, never
  "height": the newest block in the header, Settings and the Chain Health
  panel, where a refresh or rescan synced to, where the persona scan reached,
  when a staked output unlocks, and where a restore starts. A tooltip says
  how blocks are numbered, and Help has "Block number" and "Block count".
  A synced wallet shows its node's block. Two numbers were one off: after a
  refresh the wallet showed the block before the one it had synced to, and
  the persona scan showed the first block it had not scanned.
- **The wallet's own node runs the wallet's network.** It ran mainnet
  whatever the wallet was on, so a testnet wallet's node was not its node.
  The node now starts on the network chosen in Settings (mainnet by
  default), and a switch restarts it on that network, at that network's
  port and, with a configured data directory, in that network's own store.
  While a wallet is open, a switch to another network waits until it is
  closed. Ports and network names come from core; the wallet keeps no table
  of them.
- **The Mining page and Help take chain facts from core.** The coinbase lock
  window is core's constant, named even when the node is down, and so is
  its time: core's target block spacing (`get_chain_constants`), the same
  figure the node reports; the
  page no longer says mined outputs join a "mix ring", since Shekyl has no
  rings.
- **A group payment this wallet cannot spend says which check failed.**
  A receive that belongs to a multisig group and can never be spent keeps
  its own reason: the record is missing, the group is different, the record
  will not open, this wallet's part will not open, the key does not match,
  a member is repeated, or the record does not match the group. Each
  sentence says the output can never be spent and is counted in no balance.
- **An earlier release's wallet file says what to do next.** Opening a
  wallet file made by an earlier release (alpha.11 and before) now says that
  this release cannot open it and that its backup words will not bring it
  back here, and offers "Create a new wallet" on the same screen. That
  screen stays with the other wallets: the warning belongs to the file
  that was refused, and coming back from create returns to it. Before,
  it said only that the files were written by a version this build cannot
  read, and the help line suggested restoring from the 24 words. The Unlock
  page now shows the refusal's own sentence, and reads the kind only to
  choose that next step.
- **Every installer carries core's daemon and Tor.** The `.deb`, `.rpm`,
  AppImage, Windows setup and `.dmg` now carry shekyl-core's gitian-built
  `shekyld` and its pinned Tor, and the wallet starts the daemon with
  `--tor-file` naming that Tor. Before this, the installers carried a daemon
  built on the release runner and no Tor, so the daemon held every own
  transaction and said why only in a log. On macOS, Tor is the
  Foundation's Developer ID-signed build. The release takes core's archives
  from its signed release (a dry run takes a core gitian run by id), checks
  each digest before unpacking, and fails if the bundled daemon cannot pin
  the bundled Tor.
- **Every wallet backs up as 24 words, on every network.** Built against
  shekyl-core's network-identity change (one secret, one derivation): a
  wallet's secret is 32 bytes on every network, shown as 24 BIP-39 English
  words, with no passphrase. Testnet no longer shows a 64-character hex seed:
  creating a testnet wallet shows and confirms the 24 words like any other,
  and restore takes only the 24 words — a hex string is refused on every
  network. `create_wallet` returns `mnemonic` alone (`raw_seed_hex` is gone
  from the result). Restore decodes the phrase before it creates a
  directory or talks to a daemon. A null byte is refused before the
  decoder. Every other refusal is the decoder's own class: an empty
  phrase, a count other than 24 (a 25-word phrase keeps its own sentence),
  a word that is not in the list, or a checksum that does not match. No
  refusal repeats what was typed. The keys are derived under the
  network's name, so the same words on another network open a different,
  empty wallet. Wallet files from earlier releases are refused when opened,
  and their words derive different keys under this release.
- **The wallet's daemon check is an exact identity match.** The wallet
  refuses a daemon whose network is not its own before writing a wallet
  file; there is no fakechain policy left to set.

## [3.1.0-alpha.11] - 2026-10-26

Paired with shekyl-core `v3.1.0-alpha.11`: `release.yml` clones that tag for
the bundled `shekyld` and the Engine path-deps.

- **Delete the bundled daemon's data directory before first start.**
  shekyl-core alpha.11 is a wipe: its daemon reads its data directory as
  given and never finds alpha.10's store, so a kept directory starts a second
  chain beside the old one. The testnet genesis and network id are unchanged,
  so the daemon syncs the same chain again.
- **The wallet starts its daemon in the daemon's configuration grammar.**
  shekyl-core alpha.11 retired the flags the wallet passed
  (`--rpc-bind-ip`, `--rpc-bind-port`, `--restricted-rpc`,
  `--non-interactive`). The wallet now asks for one view listener on
  loopback and no admin listener, the access it had before. This wallet
  release needs that daemon, and the alpha.10 wallet cannot start it.
- **The bundled daemon no longer freezes.** On alpha.10 the daemon's P2P
  layer could deadlock when a dialed link closed at the wrong moment, after
  which it stopped answering the wallet. shekyl-core alpha.11 fixes it.

- **Every dependency is at its current release.** The frontend test runner is
  vitest 5 (clearing two mock-registry advisories); Tauri moves to 2.12 on
  both its JS and Rust halves; the Rust lock takes the fixes for tokio's,
  anyhow's and event-listener's soundness advisories and drops two unused
  crates; the CI actions run on their current majors. Building the wallet
  needs Node 22.22.2 or later on the 22 line, 24.15.0 or later on the 24
  line, or Node 26; npm refuses to install on anything else.

- **Linux releases include an `.rpm` for Fedora, RHEL and openSUSE.** The
  wallet's version now carries its pre-release as `3.1.0+alpha.N`, a form
  every package format accepts; the release keeps its `v3.1.0-alpha.N` name,
  and the sidebar shows that name. The installation guide no longer
  describes an MSI package, which no release has shipped.

- **A sent transaction is reported as accepted by your node.** It used to
  say "submitted", which claimed more than the node had done: your node
  holds a transaction it cannot yet send over Tor and retries on its own.
  Showing that held state is the GUI sync lane's `GS-3`.

- **Your stake shows work still outstanding, and how it ended.** A stake,
  reward claim, return of staking funds, or stake release that has not
  finished yet appears under "In progress", and the last ending of each
  appears under "Recently ended", in the wallet's own words. Nothing on
  that list identifies which staking identity it belongs to. Both lists show
  for any open wallet, not only a staking one, so a first stake that never
  landed still says why after the wallet stops staking. A record with an
  end date shows the block by which it is decided; it does not say whether
  funds are set aside, because a zero-fee reward claim sets none aside and
  the wallet's read cannot yet tell the two apart.
- **A wallet file written before this change does not open.** shekyl-core's
  send journal now records what a send paid as a typed destination (an
  address, or this wallet funding its own staking persona) instead of an
  address string, so the wallet file format moved (send journal 5, wallet
  ledger 22; shekyl-core#1122). There is no migration. Move that wallet's
  files aside and create the wallet again from its seed; the old file stays
  unreadable. Nothing on screen changes.

## [3.1.0-alpha.10] - 2026-10-15

Paired with shekyl-core `v3.1.0-alpha.10`: `release.yml` clones that tag for
the bundled `shekyld` and the Engine path-deps.

- **Every network restarted from a new genesis.** shekyl-core regenerated
  all three genesis blocks for this release, so the network this wallet's
  daemon joins is a new chain with a new network id. A wallet's alpha.9
  history and balances do not exist on it, and the bundled daemon's alpha.9
  data cannot be carried forward on any network: delete the daemon's data
  directory before first start.
- **The bundled daemon starts without Tor and now says so.** shekyl-core's
  Linux packages carry the pinned Tor bundle from this release; this wallet's
  installers do not carry it yet, so the sidecar `shekyld` logs "No Tor was
  found" at start and runs clearnet-only, as it did before without saying.
- **The emission-era badge is gone from Chain Health.** The daemon's
  `get_info` no longer reports `emission_era`, so the wallet no longer reads
  or shows it. Emission progress is unchanged.
- **Dependencies, for published advisories:** `rustls` 0.23.45 to 0.23.46
  (four RUSTSEC advisories, one a post-quantum downgrade), `quinn-proto`
  0.11.16 to 0.11.19 (five RUSTSEC advisories), `source-map-js` 1.2.1 to
  1.2.2 (GHSA-68fv-2mgg-jv7q).
- **Windows is built as an NSIS installer only**, the format that has
  always shipped; the build instructions now say so.

Paired with shekyl-core's shard-view branch (wallet contract 0.11.0,
`docs/design/SHARD_VIEW_FETCH.md`).

### Changed

- **Shard cards are drawn from a real fetch.** The Shards page's lazy render
  is now the contract's `get_shard_view` (a contract adapter; the
  `get_shard_render` shell command is gone): the wallet's daemon fetches the
  shard's archival body from a holder, verifies it, and answers the view
  (`ShardView`, with `close_height` and the SV-D1 view hash — a fold over
  the archival bytes, not the challenge hash); the GUI draws candidate.v1
  locally. The three contract refusals are each a card state: still open
  (`SHARD_STILL_OPEN`), could not be retrieved this time
  (`SHARD_UNAVAILABLE`, with a retry that does not toggle selection), and
  not offered by this daemon (`SHARD_VIEW_NOT_OFFERED`). A reply for a
  different shard, or a hash that is not 32 bytes, is a protocol violation
  and is never drawn or cached. The GUI's own `request_archival_shard`
  daemon call and `ShardRenderResponse` are deleted.

## [3.1.0-alpha.9] - 2026-10-05

Paired with shekyl-core `v3.1.0-alpha.9`: `release.yml` clones that tag for
the bundled `shekyld` and the Engine path-deps.

### Added

- **Stake funding, return, release, and collect.** The Staking page can fund a stake (`stake_in`, confirmed through the same reservation the Send page owns), return staking funds (`drain`), release the bond (the button says Release; the command is `unstake`), and collect the released collateral. If the chain moves during review, the wallet releases that reservation and shows the new figures before it asks to confirm; a rebuild that fails does not claim the figures were replaced. A fund of zero is refused before a reservation is made. Drain and release share one sealed receipt (`BROADCAST`, or `ALREADY_IN_CHAIN` with a height). Collect answers `SWEPT` — what moved, what remains, and whether another stake still holds funds — or `NOTHING_LEFT`, which carries no amounts.
- **Proofs and message signing.** New Proofs and Sign pages call `get_tx_proof`, `check_tx_proof`, `get_reserve_proof`, `check_reserve_proof`, `sign_message`, and `verify_message`. A payment check carries each output, the received total, and the confirmation count. A proof that parses but does not check out is `valid: false` and is shown as a failure. `verify_message` succeeds only when the signature matches (`verified: true`); a mismatch, a damaged paste, and an unknown scheme are errors. Editing a field clears a check or a signature result that no longer applies, and a proof that finishes after that edit does not replace what was typed.
- **Wallet care.** Settings can change the password, refresh, and rebuild history (rebuild asks first). Refresh can report that the chain reorganized; a rebuild cannot, because it is not a rewind. Transactions can store a note, abandon a send, and open one transfer by the id the history list shows. A pasted id may use either hex case or surrounding space; the wallet folds it to the lowercase spelling history emits, and a non-hex character is still refused. Changing the password asks for the new one twice and uses the same eight-character floor as creating a wallet; the command also refuses a null byte or a password past the existing length cap. Abandon asks before it stops tracking a send. Look up on a row fills that row's id, and the amount is shown in SKL.

### Changed

- **A payment link's request id rides the send.** `build_pending_tx` takes
  the pasted link's `rid` (the contract's new `TxRecipient.rid`, shekyl-core
  same-named branch) and the engine echoes it in the payment's encrypted
  label, so the payee's wallet can attribute the receive: core's tests prove
  the label is written and recovered as `Request(rid)`, and that a recovered
  id matches a stored request; no single test yet crosses payer to payee.
  An address edited by hand answers no request. A `rid` the label
  cannot carry is refused as invalid input, never dropped to a sentinel.
- **`get_transfers` takes the contract's last two filters.** `since_height`
  keeps rows mined at or after a height (a send not yet on chain stays), and
  `attribution` narrows receives by how they matched a payment request and
  excludes every send — wallet-rpc's semantics, projected in
  `transfer_history.rs` where the command now lives beside its DTOs (rule
  227). The Transactions page offers **From block** and a **Request** menu
  that leaves with the Sent tab.
- **`AtomicUnitsString` is shekyl-units'.** The Tauri edge's newtype moved to
  `shekyl_units::AtomicUnitsString`, the same one wallet-rpc serializes;
  `wire.rs` is deleted and bare `u64` amounts from daemon RPC enter through
  `AtomicUnits::from_raw` at the edge.
- **`get_balance` is the contract's `GetBalanceResult`.** The DTO
  (`src-tauri/src/balance.rs`) is a projection of engine-core's
  `BalanceView` (`StakeFacade::balance_view`, shekyl-core #894), the same
  view wallet-rpc serializes: `liquid`, `unlocked`, `pending`,
  `unspendable`, and `staked` / `claimable_rewards`, which are absent — never
  `"0"` — when the wallet's sealed staking state cannot be read. The
  session's dual-truth `balance()` (a `staked` hard-wired to zero) is gone;
  the engine's reviewed sum of the two bonded legs replaces it, and the
  Staking page still shows the legs. A closed wallet is an error the card
  renders as dashes with the engine's message and a retry, not a fabricated
  zero balance. The Balance Card headlines `liquid`, binds **Available** to
  `unlocked`, shows Pending / Staked / Rewards, an Unspendable line (at
  dust precision) only when there is one, and **Unavailable** for absent
  staking figures.
  `commands.rs` ceiling locked at 586.
- **Review round on #30.** `createdWalletFromWire` fails closed by presence
  and by network: an arm that is present but empty is a contract violation,
  not a missing arm, and the handle's network chooses the one encoding
  allowed (`mnemonic` on mainnet/stagenet, `raw_seed_hex` on testnet). The
  new wallet's address read (`components/wallet/CreatedWalletAddress`) and
  the transfer history's fetch / poll / retry / fail-closed rendering
  (`components/transactions/TransactionHistory`) are panels the pages
  compose (rule 227); `Transactions.tsx` is the filter controls.
- **The lifecycle results are the contract's.** `create_wallet`,
  `open_wallet` and `restore_wallet` return the contract's `WalletHandle`
  (name, the envelope's own capability `FULL`, network as
  `MAINNET | TESTNET | STAGENET`) under `wallet`. `restore_height_hint`
  follows wallet-rpc: omitted on create, on a restore from genesis, and on
  a cache-hit open; present for a higher restore floor and when open
  rebuilt the ledger (`OpenedEngine::Restored`, including a zero floor).
  A restore height that does not fit the keys file's `u32` is refused.
  `create_wallet` adds the backup exactly once — `mnemonic` or
  `raw_seed_hex`, never both. The page treats those as two arms: a 24-word
  phrase, or a 64-character hex seed confirmed by re-entry. The address
  comes from `get_primary_address`; a failed read is shown, not a blank
  address. The lifecycle commands live in `src-tauri/src/lifecycle.rs`
  (rule 227; `commands.rs` ceiling locked at 640).
- **`get_transfers` takes the contract's filters and projects attribution.**
  `direction` and `state` deserialize as the contract enums (the
  `since_height` watermark and the attribution filter have no page here
  and are not taken). The Transactions page keeps each list with the query
  that produced it, so a new filter shows loading rather than the previous
  rows, and an empty filter says nothing matched. Incoming rows carry
  `attribution` as one arm per kind; outgoing rows omit it.

### Changed

- **The command surface speaks the wallet contract's vocabulary.** The
  four `RENAME` rows the command-surface gate ledgered are retired by
  renaming, with the contract's parameters and result shapes:
  `get_address(account, index) → string` is `get_primary_address() →
  { address }` (no index: Shekyl has no subaddresses); `get_transactions
  (offset, limit) → rows` is `get_transfers() → { transfers }` whose rows are
  the contract's `Transfer` (`tx_hash`, `block_height` absent when not on
  chain, `direction: INCOMING | OUTGOING`, `state: PENDING | CONFIRMED |
  SPENT | UNSPENDABLE | FAILED | DROPPED | ABANDONED`, with
  `unspendable_reason` present exactly on `UNSPENDABLE`);
  `import_wallet_from_seed(name, seed, password, restore_height)` is
  `restore_wallet(name, password, mnemonic, restore_height)`, and the
  context method takes that same order; `activate_staker(password,
  selected_shard_count)` is `stake(password)` — the contract takes a
  posture, never a shard set, so the selection neither crosses the wire
  nor is described on the activation card, and the "not open yet"
  refusal names shard assignment. The startup fossil
  `init_wallet_rpc` is `ensure_wallet_dir`, which is all it ever did.
  `scripts/ci/command_surface.conf` carries no `RENAME` row.
- **Every atomic amount on the Tauri edge is a decimal string.**
  `Balance`, `DrainBalance.spendable`, the three `StakingView` legs,
  `StakedOutputView.amount`, the transfer rows' `amount` / `fee`, and the
  daemon-facing figures the wallet renders as SKL — `ChainHealth`'s
  `total_burned` / `staker_pool_balance` / `last_block_reward` /
  `total_staked`, `MiningStatus.block_reward`,
  `ShardCoverageList.budget_atomic` — join the send edge on
  `wire::AtomicUnitsString`; the frontend types them `string` and renders
  with `formatSkl`. The FOLLOWUPS entry "Atomic amounts serialized as JS
  `number`" is resolved.

### Added

- **Payment requests — the contract's receiving surface** (`create_payment_request`,
  `list_payment_requests`, `parse_uri`; `src-tauri/src/receiving.rs`, over the
  same Engine calls as wallet-rpc). Shekyl has no subaddresses; a request is
  local bookkeeping with an opaque `rid` on the `shekyl:` link. The label is
  written onto that link. Create and the list both return the URI
  `format_request_uri` builds from the stored row, so showing the link again
  does not reassemble it. The contract's freeform `make_uri` is not registered:
  nothing in the GUI composes a link from loose fields. The Receive page
  composes a request form (amount, label, optional expiry as a duration), the
  created link as QR and text, and the request list with its states (Awaiting
  payment / Paid / Expired / Cancelled). Paying the link does not yet mark the
  request paid. On the Send page a pasted `shekyl:` link is parsed in Rust
  (`parse_uri`) and fills the address and amount; Review waits until that
  parse settles. Amounts are decimal strings throughout, shown at full
  precision on the request list. Tests on both pages.
- **The command surface is gated** (`scripts/ci/check_command_surface.sh`,
  with its own negative controls in `test_check_command_surface.sh`, both in
  CI). Three legs, mirroring shekyl-core's wallet-RPC liveness gate at the
  Tauri edge: every command in `generate_handler![...]` is a wallet-contract
  adapter (its name is SPECIFIED in `wallet_rpc.yaml`) or declared in
  `scripts/ci/command_surface.conf` as `SHELL`, `RENAME <method>` or
  `COMPOSITE <methods>`; every registered command is invoked from frontend
  source and every invoked name is registered; no registered command's tail
  is an unconditional `Err(...)` or `return Err(...)`. The `RENAME` rows are
  the vocabulary-drift ledger slice (d) retires. `COMPOSITE` is the reviewed
  claim that `get_staking_view` projects `staking_info`, `get_staked_balance`,
  and `get_staked_outputs`. Policy: `.cursor/rules/228-command-surface.mdc`.

### Removed

- **Import from private keys.** `import_wallet_from_keys` validated a
  Monero-shaped spend/view key pair and then returned "not available on the
  Engine backend" — a registered refusal behind a live tab. A Shekyl wallet's
  hybrid post-quantum keys are derived from the recovery phrase, and the
  contract's `restore_wallet` takes a mnemonic only; the command, its key
  validator, the Private Keys tab and the context method are gone. The
  Import page also no longer collects a BIP-39 passphrase it never sent, and
  no longer listens on the `wallet-progress` event nothing emitted (its
  stage list showed steps that never happened); it now shows one honest
  restoring state. `create_wallet` and `import_wallet_from_seed` no longer
  take the Wallet2 mnemonic-language selector the Engine discarded.
  `ImportWallet.test.tsx` covers the remaining path.

### Fixed

- **A testnet wallet could not be restored.** `create_wallet` hands a testnet
  wallet its 32-byte raw seed as hex (`seed_language: "raw32"`), but the
  Import page accepted only 24 words and the session's restore called the
  BIP-39 path, which refuses testnet outright. Restore is now network-governed
  exactly as creation is: `validate_seed_backup` and
  `EngineSession::restore_from_backup` (`master_seed_from_backup`, the inverse
  of `generate_seed_material`) take the phrase on mainnet/stagenet and the
  64-hex seed on testnet — the contract's `restore_wallet` — and the page
  accepts either shape, leaving the network's choice to Rust. Covered in
  `validate.rs` and `ImportWallet.test.tsx`.
- **The command-surface gate's two blind spots** (Copilot on #27): a string
  literal that is not a command name (`invoke("get-balance")`) was invisible
  to the consumer leg — every literal is now read and one that fails the name
  grammar is an `UNREG` finding; and the stub leg judged the last physical
  line, so a rustfmt-wrapped `Err(format!(...))` ending in `))` passed — it
  now judges the last statement that opens at the fn's top-level indent.
  Both have negative controls.
- **The Send flow built a full transaction on every keystroke pause, and the
  fee the user saw was never the fee that shipped.** `estimate_fee` ran the
  complete build — selection, `AssembleTx`, FCMP++ proving, signing,
  reservation — on a 500 ms typing debounce, then discarded it; on the Pi 4
  floor that is seconds of proving per pause, holding the engine lock against
  balance polling. `transfer` then built *again*, so the confirmed fee belonged
  to a discarded transaction, and a submit-time `ContentChanged` was resubmitted
  with nobody re-consenting. Replaced by the contract's own three-step shape
  and names in `send.rs`: `get_default_fee_priority` (the daemon's tier quote
  for the canonical shape, fetched once per page — weight × rate, never a
  proof), `build_pending_tx` (Review: built once, exact fee shown),
  `submit_pending_tx` (Confirm, with the reviewed `content_gen`) and
  `discard_pending_tx` (Cancel, leaving the page, closing the window). A
  content change discards and rebuilds so the user re-confirms figures they can
  read; ambiguous or still-pending submits keep their reservation and are never
  discarded by the page, and a failed discard keeps the reservation owned and
  visible rather than forgotten. The three fee tiers (FL-R17) are
  user-selectable. Every atomic amount on this boundary is a decimal string
  (`AtomicUnitsString`), parsed losslessly with `parseSkl` and rendered on the
  review card at full 9-decimal precision, so a fee or amount above 2^53 is
  never rounded at the Tauri edge and two reservations one atomic unit apart
  never display alike. The page composes `FeeTierPicker` and `ReviewCard`
  panels (rule 227).
  `transfer`, `estimate_fee` and the dead `transfer_stage` progress UI (no
  Rust emitter existed) are deleted.

### Security

- **No resident copy of the recovery phrase.** `EngineSession` kept a second,
  never-zeroized `String` of the mnemonic for the whole session, solely so a
  `get_seed` command nothing called could hand it out. `create_wallet` already
  returns the phrase once, in its result. The field, `get_seed`,
  `take_create_mnemonic` and `seed_unavailable_message` are deleted.
- **Webview shell authority removed.** `capabilities/daemon.json` granted the
  renderer `shell:allow-spawn`/`allow-kill`/`allow-stdin-write`. The bundled
  `shekyld` is spawned from Rust, and the frontend does not install the shell
  plugin, so this was dead authority. Deleted; the sidecar is unaffected.
- **Seed copy is mitigated, not removed.** The copy button stays (denying it
  only pushes users to photograph the screen). `copy_to_clipboard` writes the
  phrase, keeps only a digest, and arms the clear itself: 60 s later, when
  the create page is left, and when the window is destroyed. A clear forgets
  the digest only when the clipboard has changed or the OS clear succeeds. A
  failed read or clear leaves the digest tracked so the expiry task can
  retry. The page timer only hides the notice. The webview has no clipboard
  capability.

### Changed

- **Multisig Rust surface is compiled out by default.** The commands and the
  arbitrary-path file shuttle compile only with `--features multisig`
  (`src-tauri/src/multisig.rs`). That code is in flight — there is no Engine
  port yet — not dead. The frontend is one bundle: it always contains the
  page, reads `get_feature_flags`, and keeps the nav entry, route content,
  Help section, and glossary terms hidden until Rust reports the feature.
  The route stays registered so a loading flag cannot fall through to the
  catch-all.

- **Gallery profit as a decimal string.** `list_shards` emits
  `expected_profit_atomic` as a decimal string of atomic units (not a JSON
  number). The gallery sums and formats with BigInt so values above 2^53
  stay exact. Remaining balance DTOs are still JSON numbers (see
  `docs/FOLLOWUPS.md`).

- **Live shard gallery.** The Shards page lists daemon coverage
  (`get_archival_shard_coverage`) in join-scarcity order; equal-scarcity
  ties are shuffled. Click toggles a session-only selection (not a network
  assignment). Identity PNGs load lazily via `request_archival_shard`
  (`shard_id` only); the GUI never fetches shard bodies. Until the daemon
  wires holder draw / SOCKS, that RPC is a typed miss and the card
  fail-closes without dropping the list. Empty frozen coverage is an
  honest empty; a coverage fault does not fall back to fixtures. A
  truncated coverage JSON is a fault, not an empty gallery. Session picks
  that leave coverage are dropped. The gallery mounts a window of cards
  (`Show more`) rather than one observer per frozen row.

### Fixed

- **Archival render identity.** `get_shard_render` refuses a
  `request_archival_shard` reply whose `shard_id` does not match the
  request, so a stale or swapped archive cannot be cached or shown under
  the requested id.

- **Linux release rustdoc `--ignored` trap.** After the daemon and Tauri
  bundles succeeded, `cargo test --release -- --ignored` still compiled
  rustdoc examples marked ` ```ignore ` (`validate_wallet_name`'s
  call-site sketch). The fence is now `text`; the release step is
  `--lib --bins --tests -- --ignored` so it only runs ignored unit /
  integration tests.

- **Linux release rustup race.** `release.yml` ran `make depends -j`
  before installing Rust, so parallel CMake cargo processes raced to
  fetch 1.94.0 into `~/.rustup/downloads/` and died (`could not rename
  ...partial`). The job now installs `dtolnay/rust-toolchain@1.94.0`
  (matching `src-tauri/rust-toolchain.toml` and shekyl-core) before any
  daemon cmake / `make depends`. Same order as core CI.

- **Windows release clone of shekyl-core.** `release.yml` pinned core with
  `"${SHEKYL_CORE_REF}"`, which PowerShell does not expand. The Windows
  job cloned `--branch ""` and died (`fatal: Remote branch  not found`).
  The pin is now `${{ env.SHEKYL_CORE_REF }}` (Actions-interpolated) and
  the step runs under `bash` on every runner.

### Changed

- **Branch topology matches shekyl-core.** `main` advances only by merge
  commit from `dev`. The April 2026 duplicate-history split is closed:
  `main` merges `dev` taking dev's tree; `main`'s unique SHAs remain as
  first-parent history (append-only). Subsequent release tags sit on the
  dev→main merge commit. `v3.1.0-alpha.8` stays on dev `7d209ad`
  (already signed and pushed).

### Removed

- Eleven registered commands with no caller: `get_seed`, `refresh_wallet`,
  `restart_daemon`, `shutdown_wallet_rpc` (a duplicate of `close_wallet`),
  `get_curve_tree_info`, `get_tier_yields`, and the four Wallet2 scanner
  stubs, which returned an unconditional refusal — a registered refusal is
  not an absent feature.

## [3.1.0-alpha.8] - 2026-09-10

> Pairs with shekyl-core `v3.1.0-alpha.8`
> (`d8f0f24b03b3a0cb1bf846e7228da20eb2dd6480`). Distinct from the April
> 2026 MSVC-cycle heading of the same version string, retained below as
> history.
>
> The bundled `shekyld` is built from that tag (matching-tag pin in
> `release.yml`). It speaks the pre-Noise Levin p2p cut: handshake,
> compact-block relay, and IBD work between homogeneous alpha.8 nodes.
> Do not mix with Monero or pre-B5/I1 Shekyl peers; drop any old
> `p2pstate.bin`. NoiseNN is the next core cut (alpha.9), not this one.
>
> `ci.yml` / `codeql.yml` still track shekyl-core `dev`.

### Changed

- **Release workflow pins shekyl-core by matching tag.**
  `.github/workflows/release.yml` clones `v3.1.0-alpha.8` instead of
  `dev`, so replaying this wallet tag rebuilds the same daemon sidecar
  and the same Engine path-deps. Closes the FOLLOWUPS pin item (reversion
  criterion 2: core published a matching `v3.1.0-alpha.N` tag).

- **Daemon identity check (VC-4).** Opening, creating, restoring, or
  re-opening a wallet now uses `DaemonClient::verifying` — the same
  constructor wallet-RPC uses — so the daemon must prove it is this
  network, this RPC contract, this rule set, and this genesis before any
  Engine request. Create and restore run that handshake **before**
  `Engine::create` writes the file, so a mismatch never leaves a wallet
  on disk without its one-shot recovery phrase. Open still fail-closes
  the session after attach. A daemon that is merely unreachable still lets
  an existing file open (offline). There is no fakechain / regtest
  opt-in.

- **npm dependency refresh.** Took current majors/minors that the toolchain
  already supports: `lucide-react` 0.577 → 1.31 (all in-use icons still
  export), TypeScript ~5.9 → ~6.0.3 (within `typescript-eslint` peer
  `<6.1.0`), ESLint 9 → 10 + `@eslint/js` 10 + `eslint-plugin-react-hooks`
  7.1.1, `@types/node` 24 → 26, `jsdom` 29 → 30, `@tauri-apps/plugin-opener`
  pin to `^2.5.4`. `vitest.config.ts` now imports `./vite.config.ts` with an
  extension (Vite's upcoming native config loader). **Node pin:**
  `.nvmrc` 22.22.0 → **24.19.0** (current LTS) so `audit.yml`
  (`node-version-file`) matches what `ci.yml` / `release.yml` get from
  `lts/*`; audit action bumped to `setup-node@v5` + npm cache. Held back:
  TypeScript 7 (typescript-eslint peer still `<6.1.0`).
  React Compiler lint rules newly folded into hooks `recommended`
  (`set-state-in-effect`, `purity`) stay off — they fire on intentional
  Tauri IPC poll patterns; enabling them is a separate cleanup.

### Added

- **"Your stake" panel on the Staking page (GUI-PR3b).** Active stakers now
  see their staked balance and outputs, projected from the core
  `Engine::staking_read_view` (WI-RPC-1) — the one authoritative aggregation
  over the sealed persona-scan / pending-post records. The three balance legs
  render as distinct figures, never summed (rule 82): **Bonded (confirmed)**,
  **Bonded (pending)** (sealed posts not yet on chain), and **Rewards
  (unspent)**. Each unspent staked output lists its slot, amount, and unlock
  height, with the persona-scan sync frontier below. Tauri command
  `get_staking_view` fails closed like the core read: a corrupt or
  version-mismatched staking seal is an explicit fault message, never an
  empty "nothing staked" panel. Deleted with it: the claim-era
  `get_staking_info` placeholder (fabricated empty list) and the three
  staked-output scanner stubs (`get_scanner_staked_outputs` /
  `get_scanner_claimable_stakes` / `get_scanner_unstakeable_outputs`) —
  `get_staking_view` is their Engine-native replacement.

### Changed

- **Composition discipline for staking/drain projections.** Wire DTOs live in
  dedicated modules (`staking_view`, `drain_balance`) with a single
  serializable type per surface — no identity hop through `commands.rs`.
  The "Your stake" UI is `components/staking/YourStakePanel` with one load
  discriminant (not dual booleans). File-size CI ratchet
  (`scripts/ci/check_file_size_ratchet.sh`) and rule
  `227-composition-decomposition.mdc` lock the greenfield module ceiling.

- **Adapted to shekyl-core send-journal/ledger drift (PR-SJ-1b, PR-SJ-3).**
  Balance now reads through core `WalletLedgerExt::balance` (journal-composed:
  an in-flight send counts in total, never unlocked); incoming-row pending
  status derives from the journal's in-flight spend locks (the persisted
  ledger field was retired upstream); and the Transactions list gains a
  distinct **Abandoned** status for sends the user told the wallet to stop
  tracking (never collapsed into Dropped; a late confirmation still flips it
  to Confirmed).

- **Sent transactions appear in Transactions history (PR-SJ-2 GUI
  enablement).** `transfer_history` merges the Engine send journal with
  receive-ledger rows so outgoing payments show with realized fee and a
  distinct status per lifecycle arm — **Pending**, **Confirmed**,
  **Failed** (daemon refused; never mined), **Dropped** (wallet stopped
  waiting; funds spendable again), plus receive-side **Spent**. Arms never
  collapse (rule 82). Projection mirrors wallet-rpc PR-SJ-2 (one row per
  receive output, same order key, typed status; newest-first for the UI;
  inclusion height absent until on chain). Closes the GUI half of the
  send-journal W-D surface landed in `shekyl-core` PR-SJ-1/#414 +
  PR-SJ-2/#420. The Transactions page polls every 15s (and on window focus)
  so status advances without remount, surfaces load failures with a retry
  action instead of an empty list (rule 82), and unit-tests the arms.

- **Drainable (P) balance on the Staking page (DS-PR-3 PR-B;
  `ARCHIVAL_DRAIN_SEND_FD2.md` §1).** The active-staker panel now shows the
  aggregate spendable `P` figure a drain could send, read from the core
  `Engine::drain_balance_aggregate` accessor (DS-PR-3 PR-A) — anchored to the
  same send-path reference a real drain proves against, not raw tip. Tauri
  command `get_drain_balance` returns a two-shape result that keeps the core
  distinction alive across the boundary (rule 82): a transient anchor-lag renders
  **"Syncing…"** (never a zero), and a non-transient read fault renders **"—"**
  (never a fabricated zero) — only a genuine `ready` result shows an SKL value.
  Aggregate-only by construction: no reward decomposition crosses the surface
  (F-D1 trust boundary). Requires the DS-PR-3 PR-A engine-core accessor.

- **Staker activation (GUI-PR3).** Staking page can activate an archival
  staker on the Engine backend: password re-auth → optional first-stake
  intent reopen → `Engine::first_stake`. Bond post is sealed as
  `pending_dispatch` (not broadcast on this call). Tauri commands:
  `activate_staker`, `get_staker_status`. Errors map funding / in-flight /
  already-staked refusals to clear UI text.

- **Engine send lifecycle (GUI-PR2).** `transfer` on the Engine backend builds
  and submits a pending tx (`build_pending_tx_async` → `submit_pending_tx_async`,
  `FeePriority::Standard`). CT-5d `ContentChanged` is resubmitted once with the
  advanced `content_gen`. `estimate_fee` builds then discards a pending tx for a
  real fee. `get_transactions` projects ledger receive outputs as incoming
  rows grouped by transaction.

- **Pure-Rust Engine wallet session (GUI-PR1).** New `engine_session` module
  embeds `shekyl-engine-core::Engine` directly (create / open / close /
  refresh / balance / primary address / BIP-39 restore). Tauri command:
  `refresh_wallet`. Engine files use `{name}.wallet` + `{name}.wallet.keys`.
  Create returns a BIP-39 mnemonic on mainnet/stagenet (raw hex on testnet).
  Mid-session seed display is intentionally unavailable (seed dropped at open).

### Fixed

- **The wallet-startup failure message no longer tells users to install
  something that does not exist.** On an `init_wallet_rpc` failure the UI said
  "Make sure shekyl-engine-rpc is installed and accessible" — naming a crate
  that has been deleted from `shekyl-core`, and implying a separate installable
  wallet service. There is none: the wallet runs in-process as
  `shekyl-engine-core::Engine`, and that command's only failure mode is
  preparing the wallet directory (permissions, or a path that exists as a
  file). The message now says the wallet is part of the app and points at the
  actionable remedy — choose a different wallet folder in Settings (rule 82).
  The specific cause continues to be surfaced verbatim from the backend, which
  already returns path-free, cause-specific strings.

### Changed

- **Documentation retired alongside the `shekyl-engine-rpc` deletion in
  `shekyl-core`.** The architecture docs still described `wallet_bridge.rs` and
  a C++ `wallet2` FFI backend as *current*, two migrations after both were
  deleted (GUI-PR1 moved the wallet onto the in-process Engine; `shekyl-core`
  then deleted the crate). Corrected to the real shape — `engine_session.rs`
  embedding `shekyl-engine-core::Engine`, refresh via `Engine::start_refresh`,
  scan state owned by the Engine rather than a GUI-held mutex — across
  `README.md`, `CONTRIBUTING.md`, `docs/WALLET_STARTUP.md` (architecture,
  open/close flow, concurrency model), `docs/GUI_SECURITY.md`, and
  `src-tauri/binaries/README.md`. Two `FOLLOWUPS.md` entries are closed as done
  (the `WALLET_REWRITE_PLAN.md` umbrella C++-dependency deletion target, and the
  `STAGE_1_PR_4` "GUI's local sync loop is replaced" item) and the multisig
  Cargo-feature gap is restated, since that feature named no code even when the
  dep existed. `BIP39_GUI_PREP.md`'s integration checklist is marked superseded:
  it routed through `wallet2_ffi` symbols that `shekyl-core` declined to add.
  `.gitignore` drops the `shekyl-engine-rpc-*` sidecar pattern for a binary that
  can no longer exist. CHANGELOG history is left as written.

- **CI now runs the backend unit tests.** The `ci.yml` step that previously
  only compiled the Rust tests (`cargo check --tests`, executing nothing) now
  runs them (`cargo test`) — all backend unit tests execute on every push/PR.
  Sidecar-dependent integration tests are marked `#[ignore]` (none exist yet)
  and run only in the release build (`release.yml`) after the real `shekyld`
  sidecar is compiled, via `cargo test --release -- --ignored`. Convention
  documented in `CONTRIBUTING.md`.

- **Engine is the sole wallet backend.** The transitional Wallet2 /
  `shekyl-engine-rpc` path and the `SHEKYL_ENGINE_BACKEND` flag are removed;
  `wallet_bridge` and the `get_engine_backend` / `set_engine_backend` commands
  are gone. Every wallet lifecycle and money command now runs only on the
  Engine. Features that lived solely on Wallet2 (import-from-keys, PQC
  multisig, scanner freeze/thaw + `get_scanner_*`) stay registered but return
  an honest "not available on the Engine backend" error until they are ported.
  Retired claim-era dead code (`stake` / `claim_rewards` commands,
  `validate_tier`) is deleted.

- **Transaction history projects send-journal outgoing rows** (see Added
  above). Receive-side rows are one output each (change included as
  incoming); spent outputs are labeled Spent, not re-projected as fabricated
  outgoing debits. Never-mined / unsettled rows sort to the top of the
  newest-first list.

- **Staking honesty mode (GUI-PR0).** Claim-era tier lock / claim-rewards UX is
  removed from the Staking page. The page now explains archival staking
  (activate → fund persona → hold shards → later unbond/drain), shows
  network-wide daemon stats only, and (with GUI-PR3) offers staker activation
  on the Engine backend while funding / unbond / drain remain pending.
  `get_balance` no longer reports a claim-era staked total; the Engine does
  not yet compute a personal `staked` total (Stage 3), so it reads zero as an
  honest "not yet available". Help center and `USER_GUIDE.md` restated to
  match. **shekyl-core pin:** `cf375a786` (dev tip, 2026-07-18 — stake
  activation entry PR #336). Product default: principal-focused desktop UX
  (not full operator node in-app).

- **BIP-39 prep (GUI only).** User-facing copy, import validation, and docs now
  describe a **24-word recovery phrase** (BIP-39 English) instead of a
  25-word legacy seed. Import rejects 25-word phrases client-side with a clear
  message. Optional passphrase field on import (UI only; wired in the
  follow-up integration PR). Info banners note that full create/restore requires
  an updated Shekyl core build.

### Note

- Functional mainnet create and BIP-39 restore are **not** complete until
  shekyl-core ships `wallet2_ffi_create_wallet_from_bip39` and BIP-39 restore
  FFI and the gui-wallet integration PR lands. See
  `docs/design/BIP39_GUI_PREP.md`.
- Archival staker activation / funding / drain require the Engine backend
  (GUI-PR1+) and are intentionally not faked in this release.

## [3.1.0-alpha.5] - 2026-05-19

> Resync against `shekyl-core/dev` after the April 26 scanner-state
> migration. alpha.4 does **not** compile against current
> `shekyl-core/dev` (`shekyl_scanner::WalletState` /
> `shekyl_scanner::sync::run_sync_loop` were retired upstream); alpha.5
> swaps the GUI's scanner bridge to the new `(LedgerBlock,
> LedgerIndexes)` shape, broadens filename sanitization to be the
> single source of truth, and persists the custom wallet directory
> across launches. The bundled `shekyld` carries upstream's DAA LWMA-1
> Phase 4 and RandomX v2 Phase 1 wiring; neither changes the daemon
> JSON-RPC contract the GUI reads.
>
> **shekyl-core pinned at `fe0457737`** (dev tip, 2026-05-19). The
> `release.yml` workflow still tracks `dev` per the alpha-cadence
> decision; pinning by tag is deferred to beta cadence (see
> `FOLLOWUPS.md`).

### Fixed

- **Build against current `shekyl-core/dev`.** `shekyl-scanner` retired
  `WalletState` and `sync::run_sync_loop` in upstream commit
  `252d942d2` (2026-04-26). The GUI's `wallet_bridge.rs` was the only
  consumer, and continued referencing the removed surface — alpha.4
  no longer compiles against current core. alpha.5 migrates to the
  forward shape (`(LedgerBlock, LedgerIndexes)` tuple per
  `shekyl-engine-rpc::ScannerState::LiveLedger`) and replaces
  `run_sync_loop` with a thin in-process loop in `wallet_bridge.rs`.
  Behavioural contract unchanged: same daemon polling cadence (5s
  when at-tip), same reorg detection (parent-hash compare → fork
  walk → `LedgerIndexes::handle_reorg`), same `scanner-progress`
  Tauri event after each block.

### Changed

- **Scanner bridge migrated to `(LedgerBlock, LedgerIndexes)`.**
  `WalletBridge.scanner_state` is now
  `Arc<TokioMutex<(LedgerBlock, LedgerIndexes)>>` — the same shape
  core uses internally. All scanner-backed query commands
  (`get_scanner_balance`, `get_scanner_staked_outputs`,
  `get_scanner_claimable_stakes`, `get_scanner_unstakeable_outputs`,
  `get_scanner_height`, `scanner_freeze`, `scanner_thaw`) updated to
  destructure the tuple and use the methods that landed on
  `LedgerBlock` (read-only queries) and `LedgerIndexes`
  (mutating-and-spend ops). `scanner_freeze` / `scanner_thaw` now
  route through `LedgerIndexes::{freeze,thaw}_by_key_image`, which
  hold the indexes side immutably and mutate the ledger.

- **`wallet_name::sanitize` is now the single source of truth for
  filename policy.** Previously sanitize only handled whitespace and
  `validate_wallet_name` separately rejected path separators, null
  bytes, and leading dots. The split led to two policy authorities
  that could (and did, in cross-platform edge cases) disagree.
  alpha.5 broadens `sanitize` to the full filesystem-safe
  transformation:

  - Any character outside `[A-Za-z0-9_\-.]` plus Unicode letters is
    replaced with `_`.
  - Runs of `_` (originally present or produced by the replacement
    pass) collapse to a single `_`.
  - Leading / trailing `_`, `.`, and whitespace are trimmed (so
    `..hidden` → `hidden`, `wallet.` → `wallet`).

  `validate_wallet_name` now only checks "not empty" (catches the
  all-forbidden-chars input → empty sanitize output case) and
  "under `MAX_WALLET_NAME_LEN`". Path-policy tests moved from
  `validate.rs` to `wallet_name.rs`; a new proptest
  (`sanitize_output_is_filesystem_safe`) asserts the post-sanitize
  alphabet across arbitrary `\PC{0,500}` inputs. The dual-search
  fallback on `open_wallet` is retained for one more release so
  pre-alpha.5 wallets keep opening; see `FOLLOWUPS.md`.

- **`get_wallet_dir` returns `{ dir, fallback_from? }` instead of a
  bare string.** When the persisted custom wallet directory is
  unreachable at startup (permission denied, target-is-a-file,
  symlink to a missing target), the app silently falls back to the
  platform default and surfaces the original path in
  `fallback_from`. The Advanced disclosure renders an amber warning
  banner using this field; explicit `set_wallet_dir` or
  `reset_wallet_dir` clears it. The TypeScript context exposes
  `walletDirFallbackFrom: string | null` for component consumers.

### Added

- **Persistent custom wallet directory** via
  `gui-config.json`. Stored under the platform's per-app config
  directory (`~/.config/org.shekyl.wallet/gui-config.json` on Linux,
  `~/Library/Application Support/org.shekyl.wallet/gui-config.json`
  on macOS, `%APPDATA%\org.shekyl.wallet\gui-config.json` on
  Windows), the file persists the user's chosen wallet directory
  across launches. Failures are silent and recoverable: a missing,
  malformed, or future-schema file falls back to the platform
  default without error. Writes are atomic
  (`*.tmp` + `rename`), best-effort, and logged at `warn!` on
  failure. Schema is `{ "schema_version": 1, "wallet_dir_override":
  "..." | null }` — additive future fields use `#[serde(default)]`.

- **`gui_config` Rust module** (`src-tauri/src/gui_config.rs`)
  exposes `load()`, `save(&GuiConfig)`, and
  `resolve_wallet_dir(default_dir) -> ResolvedWalletDir`. Tests use
  path-injected variants (`load_from_path`, `save_to_path`,
  `resolve_wallet_dir_in`) so they don't touch the developer's real
  config dir and don't mutate process env vars (deprecation-warned
  in Rust 1.83+).

- **Bundled `shekyld` carries shekyl-core's May-window consensus
  work** (no GUI behaviour change, listed here for traceability):

  - **DAA LWMA-1 Phase 4** (atomic cutover landed in core
    `PR #53`). New mainnet difficulty algorithm targeting 120-second
    blocks. The `mining_status.block_target` and `get_info.target`
    RPC fields are pinned to `120`; `daemon_rpc.rs` already models
    those fields correctly, so the GUI displays the new target
    without code changes.
  - **RandomX v2 Phase 1** (build-wiring only, core `PR #54`). The
    bundled daemon now compiles against the RandomX v2 source tree
    via a Git submodule; no consensus change yet. `release.yml`
    already passes `--recurse-submodules`; local developer
    workflows pulling against a sibling `../shekyl-core` clone
    need a one-time
    `git submodule update --init --recursive`.

### Build notes

- New direct dependencies on shekyl-core path crates:
  `shekyl-rpc`, `shekyl-oxide`, `shekyl-crypto-pq`. These are
  required for the in-process sync loop (`Rpc` trait, `Input`
  enum, `KeyImage` wrapper); previously the scanner re-exports
  carried them transitively. Adding direct deps surfaces the
  workspace path in `Cargo.toml` review.
- `shekyl-scanner` no longer needs its `rust-scanner` feature flag
  (the scanner crate retired the feature in core commit
  `252d942d2`). The `rust-scanner` feature on **`shekyl-engine-rpc`**
  survives because it still gates the scanner-crate import; the GUI
  enables it on `shekyl-engine-rpc` only.
- `thiserror = "1"` added as a direct dep (already transitive) for
  the local `SyncError` enum in `wallet_bridge.rs`.

## [3.1.0-alpha.4] - 2026-04-18

> **alpha.3 is broken on Windows.** Wallet creation produced a mixed-
> separator path (`C:\Users\…\Shekyl/My Wallet.keys`) that Windows
> refused, so alpha.3 could not create or open wallets on Windows at
> all. alpha.4 fixes this; anyone who tried alpha.3 on Windows should
> upgrade directly and discard any partial wallet directory.

### Fixed

- **Windows wallet-file path corruption.** On Windows, creating a wallet
  named "My Wallet" produced the path
  `C:\Users\<user>\...\Shekyl/My Wallet.keys` — correct directory
  separators for the profile prefix, a POSIX `/` for the join, and an
  unescaped space in the filename. Path construction has been moved
  from the C++ `wallet2_ffi` layer (which previously carried
  `wallet_dir` state and concatenated strings manually) into a new Rust
  module `src-tauri/src/wallet_name.rs` that uses `PathBuf::join`, so
  the host separator is always correct. User-supplied names are
  sanitized (`"My Wallet"` → `"My_Wallet"`) before ever touching disk.
  Addresses the alpha.3 field report; bugfix only, no consensus change.

- **Dependency-Audit CI workflow now runs on `dev`.** The scaffolded
  trigger referenced a `develop` branch that has never existed in this
  repo, so direct pushes to `dev` silently skipped the audit. The lag
  showed up concretely in the alpha.2 → alpha.3 cycle: RustSec indexed
  RUSTSEC-2026-0098 and -0099 within hours of tagging alpha.2 and we
  only caught it on the next scheduled run. Retargeting the workflow
  closes that window.

### Added

- **`wallet_name` Rust module** (`src-tauri/src/wallet_name.rs`)
  centralising wallet-filename policy:
  - `sanitize()` — trims, collapses internal whitespace, replaces with
    underscores; idempotent.
  - `build_wallet_path()` — `PathBuf::join` wrapper so callers can't
    accidentally hand-concatenate separators.
  - `ensure_dir_exists()` — `mkdir -p` via `std::fs::create_dir_all`
    with a user-safe error message that does not echo the input path
    back (preserves the no-secret-leakage posture asserted in
    `validate` tests).
- **`validate::validate_wallet_path()`** — rejects empty paths, paths
  over `MAX_WALLET_PATH_LEN` (4096 bytes), paths containing null
  bytes, and paths with no filename component. Covered by proptest
  entry `validate_wallet_path_never_panics`.
- **Dual-search on `open_wallet`.** If the user types a wallet name
  with spaces, the backend first tries the sanitized
  (`"My_Wallet"`) filename and falls back to the raw
  (`"My Wallet"`) filename so pre-alpha wallets created before the
  sanitizer shipped still open. Tracked for deletion in
  `FOLLOWUPS.md` after one minor release.
- **Custom wallet directory.** New Tauri commands `set_wallet_dir`,
  `reset_wallet_dir`, `get_wallet_dir` and context methods
  `setCustomWalletDir`, `resetWalletDir`, `refreshWalletDir` let users
  move the wallet folder off the platform default (e.g. onto an
  encrypted volume). `set_wallet_dir` runs `mkdir -p` on the chosen
  path and refreshes the wallet-file list.
- **"Advanced: wallet file location" disclosure** on the Create,
  Import, and Unlock screens. Collapsed by default so the happy-path
  user never has to think about filesystem layout; advanced users
  open the disclosure to see the current directory and pick a
  different folder via the native `tauri-plugin-dialog` picker.
- **`tauri-plugin-dialog` v2** added to `src-tauri/Cargo.toml` and
  registered in `lib.rs`. Capability `default.json` gains
  `dialog:default`, `dialog:allow-open`, `dialog:allow-save` so the
  frontend can invoke `open({ directory: true })` without a custom
  permission grant.
- **Shared `CollapsibleSection` component** extracted from
  `pages/Help.tsx` to `components/CollapsibleSection.tsx`. Supports
  both controlled (Help, one-panel-at-a-time) and uncontrolled
  (Advanced disclosure) modes.

### Changed

- **`wallet_bridge::init` no longer takes `wallet_dir`.** Paired with
  the shekyl-core change that removes `wallet_dir` state from
  `wallet2_ffi`. The `filename` parameter on `create_wallet`,
  `open_wallet`, `restore_deterministic_wallet`, and
  `generate_from_keys` is now `wallet_path` — the Rust caller is
  responsible for joining, sanitizing, and validating.
- **`init_wallet_rpc` ensures the default wallet directory exists**
  on startup via `wallet_name::ensure_dir_exists`, matching the
  mkdir-p behaviour users expect from `monero-wallet-rpc --wallet-dir`.

## [3.1.0-alpha.3] - 2026-04-18

### Security

- **Bump `rustls-webpki` from `0.103.10` to `0.103.12`** (transitive via
  `rustls` → `reqwest` → `tauri`) to pick up fixes for two advisories
  disclosed 2026-04-14:
  - [RUSTSEC-2026-0098](https://rustsec.org/advisories/RUSTSEC-2026-0098):
    `rustls-webpki` accepted malformed X.509 name constraints that could
    allow a crafted certificate chain to bypass name-constraint
    verification.
  - [RUSTSEC-2026-0099](https://rustsec.org/advisories/RUSTSEC-2026-0099):
    denial-of-service via unbounded recursion during certificate path
    building.

  `rustls-webpki` is used only for outgoing HTTPS from the GUI shell
  (Tauri/reqwest), not by the bundled `shekyld` daemon or any on-chain
  verification path. Neither advisory is reachable by connecting to a
  malicious server the user did not initiate a request to, but "the PR
  isn't green" is a hard rule — alpha.2 shipped with a cargo-audit
  failure and is deleted accordingly.

### Changed

- **Deleted `v3.1.0-alpha.2` release and tag.** The alpha.2 release
  build produced working artifacts on Linux/macOS/Windows, but the
  corresponding `dev` branch audit went red within hours of the tag
  push when RustSec indexed the two `rustls-webpki` advisories. We
  don't ship binaries behind a known-red audit, even in alpha. Same
  pattern as the alpha.1–alpha.14 cleanup: if the tag isn't green, it
  doesn't stay tagged.
- `src-tauri/Cargo.toml`, `package.json`, `src-tauri/tauri.conf.json`,
  `src-tauri/Cargo.lock` all bumped to `3.1.0-alpha.3`.

## [3.1.0-alpha.2] - 2026-04-18 [DELETED]

> Tag and release deleted 2026-04-18 — see alpha.3 Security notes. The
> entry below is retained as engineering history for the version-reset
> event; it is not a shipped release.

### Changed

- **Version reset to match shekyl-core.** Prior alpha cycle (alpha.1
  through alpha.14) burned 14 tags debugging the Windows/vcpkg/Boost
  build chain; alpha.14 was the first to produce working artifacts on
  all three platforms (Linux, macOS, Windows). The `v3.1.0-alpha.1`
  through `v3.1.0-alpha.14` GitHub releases and tags have been deleted
  to align GUI wallet versioning with shekyl-core, which is now at
  `v3.1.0-alpha.2`. The changelog entries below are retained as
  engineering history — the vcpkg-decoration and environment-variable
  pitfalls are exactly the kind of thing a future maintainer hitting a
  similar problem will want to find.
- `src-tauri/Cargo.toml`, `package.json`, `src-tauri/tauri.conf.json`,
  `src-tauri/Cargo.lock` all updated to `3.1.0-alpha.2`.

### Added

- `docs/FOLLOWUPS.md` entry: pin `shekyl-core` checkout to the matching
  tag in `release.yml` before any release labeled reproducible. Target
  alpha.4. Current behavior (clone `shekyl-core` dev) is acceptable for
  alpha cadence but makes released `shekyld` binaries non-reproducible
  from the GUI wallet tag alone.

## [3.1.0-alpha.14] - 2026-04-17

### Fixed

- Windows build: match vcpkg's MSVC-decorated Boost filenames. The
  vcpkg x64-windows-static triplet installs Boost as
  `boost_system-vc145-mt-x64-1_90.lib` (toolset-threading-arch-version),
  not `boost_system.lib`. alpha.13 diagnostics confirmed the 48-file
  vcpkg lib listing: OpenSSL/sodium are plain (`libssl.lib`,
  `libcrypto.lib`, `libsodium.lib`) but Boost is decorated.
  `src-tauri/build.rs` now scans the vcpkg lib directory and accepts
  either the plain `{name}.lib` or any decorated `{name}-*.lib`,
  passing the discovered stem verbatim to rustc.
- Removed `protobuf` from the Windows static link list. It is only
  used by the Trezor backend, which is disabled on Windows
  (`-DUSE_DEVICE_TREZOR=OFF`), and is not installed via vcpkg.

## [3.1.0-alpha.13] - 2026-04-17

### Fixed

- Windows release workflow: actually propagate `VCPKG_INSTALLATION_ROOT`
  into later steps. alpha.11/12 tried to pass it via
  `${{ env.VCPKG_INSTALLATION_ROOT }}` in the tauri-action step, but
  that expression resolves against the workflow's `env` context (empty
  for this var) rather than the runner's OS environment, so the
  variable was silently overwritten with an empty string. The vcpkg
  search path then became `/installed/x64-windows-static/lib`, which
  does not exist, and every vcpkg static library was skipped. Fix:
  the "Install Windows build dependencies" step now writes
  `VCPKG_INSTALLATION_ROOT=$env:VCPKG_INSTALLATION_ROOT` into
  `$GITHUB_ENV` so subsequent steps (and their `env:` blocks) see
  the real value.

## [3.1.0-alpha.12] - 2026-04-17

### Fixed

- Windows build: handle alternate vcpkg library naming for OpenSSL,
  libsodium, and protobuf. `src-tauri/build.rs` now probes both the
  `lib`-prefixed and bare forms (`libssl`/`ssl`, `libcrypto`/`crypto`,
  `sodium`/`libsodium`, `libprotobuf`/`protobuf`) and links whichever
  is present in the vcpkg lib directory. alpha.11 fixed Boost but
  failed at the next step because vcpkg 1.90's OpenSSL port uses
  different names than were hard-coded.
- `src-tauri/build.rs`: dump the vcpkg lib directory contents as
  `cargo:warning` lines so future naming mismatches are diagnosable
  from CI logs without guesswork.

## [3.1.0-alpha.11] - 2026-04-17

### Fixed

- Windows build: pass `VCPKG_INSTALLATION_ROOT` through to the Tauri build
  step so the Rust linker can find vcpkg-installed Boost static libraries.
  The C++ daemon build already discovered Boost via the vcpkg toolchain
  file, but `src-tauri/build.rs` did its own linking and failed with
  `could not find native static library boost_system` when the env var
  was not inherited.
- `src-tauri/build.rs`: emit an explicit `cargo:warning` when
  `VCPKG_INSTALLATION_ROOT` is unset on Windows, and skip Boost libraries
  whose `.lib` file does not exist at the expected vcpkg path (handles
  header-only components gracefully).

## [3.1.0-alpha.10] - 2026-04-17

### Fixed

- shekyl-core: broke circular include dependency in daemon headers
  (`core.h`, `p2p.h`, `rpc.h`) by moving constructor/destructor bodies
  to `.cpp` files, eliminating the Windows daemonizer include chain that
  caused persistent MSVC C2039/C2061 errors.
- shekyl-core: removed the entire `daemonizer/` layer (Windows service,
  POSIX fork). `shekyld` and `shekyl-wallet-rpc` now run in foreground
  only, with OS service managers handling backgrounding.
- shekyl-core: fixed `ARCH_ID` case mismatch that prevented RandomX JIT
  compilation on MSVC (uppercase `AMD64` vs lowercase `amd64` check).
- shekyl-core: fixed C/C++ linkage mismatch in `blocks.cpp` for
  generated `.c` symbols (missing `extern "C"`).
- shekyl-core: added missing `#include <windows.h>` to `math_helper.h`
  for `FILETIME` type (exposed by GCC 15 `-Wtemplate-body`).

## [3.1.0-alpha.9] - 2026-04-16

### Fixed

- Made all shekyl-core daemon headers self-contained for MSVC: added
  missing includes to `protocol.h` (6), `p2p.h` (2), `daemon.h` (2),
  and `rpc.h` (2). This batch fix resolves the remaining MSVC C2061 /
  C2065 errors that surfaced one-at-a-time across alphas 5-8.

### Changed

- shekyl-core MSVC CI now builds `--target daemon wallet` (was
  `--target wallet` only), matching this repo's release workflow. Future
  MSVC regressions will be caught in shekyl-core CI, not here.

## [3.1.0-alpha.8] - 2026-04-16

### Fixed

- Fixed MSVC build error in daemon's `rpc.h`: the header used `t_core`,
  `t_p2p`, and `daemon_args` without including the headers that define
  them. GCC/Clang tolerated this because the includer (`daemon.cpp`) had
  already pulled them in; MSVC does not (C2061, C2065). Added explicit
  includes for `core.h`, `p2p.h`, and `command_line_args.h`.

## [3.1.0-alpha.7] - 2026-04-16

### Fixed

- Fixed two more MSVC build errors surfaced by `--target daemon` pulling
  in the RPC server:
  - `core_rpc_server.cpp`: replaced `#ifdef` inside `MERROR()` macro
    argument (undefined behavior, C2059 on MSVC) with a literal function
    name string.
  - `abstract_tcp_server2.inl`: explicitly capture `handshake` in lambda
    (C3493 on MSVC, same constexpr implicit-capture class as alpha.5).

## [3.1.0-alpha.6] - 2026-04-16

### Changed

- Release workflow: macOS and Windows CMake builds now use
  `--target daemon wallet` instead of building the entire tree. Only the
  sidecar binary and wallet libraries are needed; skipping debug utilities,
  blockchain utilities, etc. saves build time and avoids compiling
  unrelated code that may have platform-specific issues.

## [3.1.0-alpha.5] - 2026-04-16

### Fixed

- Implemented missing `wallet2_ffi_get_scanner_keys` C++ FFI function in
  shekyl-core. The function was declared in the Rust FFI bindings and called
  by the GUI wallet's sync loop but had no C++ implementation, causing
  `Undefined symbols` linker errors on all platforms.
- Fixed three MSVC compilation errors in shekyl-core that blocked the
  Windows release build:
  - C3493: explicit lambda capture of constexpr local in `core_rpc_server.cpp`
  - C2065: replaced `__PRETTY_FUNCTION__` with `__FUNCSIG__` on MSVC
  - C2039: SFINAE-constrained `network_address` template constructor to
    prevent MSVC from eagerly instantiating it with incompatible types

## [3.1.0-alpha.3] - 2026-04-16

### Added

- Bundled `shekyld` daemon as a Tauri sidecar. The installer now ships a
  complete node+wallet package; users no longer need to install `shekyld`
  separately.
- `DaemonManager`: auto-start daemon on wallet launch, health-check
  polling, graceful shutdown on exit. Detects external daemons and defers
  to them when already running.
- Advanced daemon setting: "Keep daemon running after wallet closes"
  toggle (default: off). Persisted to `{app_config_dir}/daemon.json`.
- Daemon status indicator on the Settings page (managed/external/offline).
- Tauri commands: `daemon_status`, `restart_daemon`, `get_daemon_settings`,
  `set_daemon_settings`.
- `capabilities/daemon.json` for shell sidecar permissions.
- Release CI builds `shekyld` on all three platforms (Linux, macOS,
  Windows) and places it for Tauri bundling.

### Fixed

- Release workflow: replaced deleted `--target wallet_api` CMake target
  with an unqualified build so Windows artifacts are actually produced.
- Linux release artifact upload: steps now fail loudly when `.deb` or
  `.AppImage` is missing, instead of silently succeeding with no upload.
- Fixed 10 lint errors in multisig scaffolding (unused imports, unused
  state setters, type mismatches between page state and component props).
- Replaced inline `Date.now()` calls in `FailureAlerts` render path with
  a `nowSecs` prop to satisfy the React purity lint rule.
- Installed missing `@tauri-apps/plugin-dialog` dependency (needed by
  `GroupDescriptor` file import/export).
- Fixed `rust_eh_personality` duplicate symbol linker error on Linux:
  replaced `rustc-link-lib=static=shekyl_ffi` (which bundles libstd
  inside the staticlib) with a normal Cargo dependency on `shekyl-ffi`
  (consumed as rlib, no second libstd).
- Fixed macOS sidecar copy path (`build/src/daemon/shekyld` ->
  `build/bin/shekyld`) to match CMake `RUNTIME_OUTPUT_DIRECTORY`.
- Fixed Windows sidecar copy path (`build\src\daemon\Release\shekyld.exe`
  -> `build\bin\Release\shekyld.exe`) for same reason.
- Removed unused `SHEKYL_SOURCE_DIR` env var from release workflow (no
  longer consumed after shekyl-ffi link strategy change).

### Changed

- Version bumped to 3.1.0-alpha.3 across all three version sources
  (package.json, src-tauri/Cargo.toml, tauri.conf.json).
- CI now runs `npm run build` (Vite production build) after typecheck to
  catch build regressions on every push.

## [3.1.0-alpha.1] - 2026-04-15

First release under the unified Shekyl versioning scheme. The version
jumps from 0.4.0-beta.2 to 3.1.0-alpha.1 to align the software major
version with the Shekyl protocol version at first public release. This
is not a regression from beta to alpha — it is a re-baseline. The
pre-release stage reflects that the combined system (daemon + wallet) has
not yet completed stressnet validation. See `shekyl-core/docs/VERSIONING.md`
for the full versioning scheme.

Software versions follow SemVer independently per repo. The GUI wallet
and shekyl-core are not version-coupled; each declares which protocol
version it requires. This release requires `protocol_version = 3`.

### Added

- V3.1 multisig UI components: FingerprintBadge, ProverView,
  LossAcknowledgment, AddressProvenance, RelayConfig, ViolationAlert,
  SigningDashboard.
- File-based transport for multisig signing (first-class, equal
  prominence with relay transport).
- GroupDescriptor export/import for multisig group backup.
- Failure-mode UX: 6 alert banners for multisig operational failures.
- Address format discipline rule (`65-address-format-discipline.mdc`).

### Changed

- Version scheme: aligned to Shekyl protocol versioning (3.x series).
  All three version sources (package.json, src-tauri/Cargo.toml,
  tauri.conf.json) now report 3.1.0-alpha.1.

## [0.4.0-beta.2] - 2026-04-13

_Last release under the pre-alignment version scheme._
