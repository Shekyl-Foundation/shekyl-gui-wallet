# GUI sync lane — `GS-`

**Status:** LIVING CONTRACT — the GUI's contract with shekyl-core's wire,
artifacts and rulings. Round 0 read at core `dev` `32cfa46cf` (merge of
#1150) and `feat/tsr-inc3-lifecycle` `bb774a6` (#1151), GUI `dev`
`479fa1e` (merge of #45) and `docs/tor-installer-and-status` `1cc7e91`
(#47). `GS-Q1`…`GS-Q5` ruled by Rick 2026-10-22, `GS-Q6` 2026-11-08. Family
`GS-` (`GS-F` findings, `GS-Q` questions, `GS-0`… GUI increments, `GS-C1`…
core increments) is registered in core's `IMPLEMENTATION_INDEX.md` §2.
Code anchors below resolve at the read SHAs.

**Charter.** The GUI is the primary wallet for most users. This lane keeps it
on core's current contract: it consumes core's wire, artifacts and rulings
as they land, and it never carries a private copy of a core fact. The first
slice is Tor, because the GUI today ships a daemon whose transactions can
sit held with nothing said.

---

## 1. Ground truth

| Fact | Anchor |
| --- | --- |
| The GUI's installers carry `shekyld` and no tor. The release job builds `shekyld` on the runner with make/cmake and copies it into `src-tauri/binaries/`; nothing stages `tor/` or `tor-licenses/` | GUI `.github/workflows/release.yml:160-250`; `tauri.conf.json` `externalBin` is `shekyld` only |
| The sidecar is spawned with no listener argument: `--config-file none --network <network>`, `--clearnet-listen none` unless inbound is on, the bundled `--tor-file`. The wallet and its engine read it over its owner's leg; the daemon has no admin listener (RT-W12), and the view listener is off by default | GUI `src-tauri/src/daemon_manager.rs` `sidecar_args` |
| The view preset has no Status part and refuses the admin paths, mining among them | core `rust/shekyl-daemon-rpc/src/server.rs:658-669` (`SPECIFIED_ADMIN_ONLY_PATHS`); GUI `daemon_rpc.rs:298-344` calls `/start_mining`, `/stop_mining`, `/mining_status` |
| No same-user socket or pipe exists in the daemon. RT-15 is ruled; RT-W10, which builds it, is "not authorized" | core `RPC_CHANNEL.md` §13; no `UnixListener` or named-pipe server in `shekyl-daemon-rpc` |
| The supervisor's typed read (`Status`, `OwnTx`, `ManagedTorFix`, `Cause`, `render`) exists only on the increment-3 branch, in-process, in `shekyl-tor-control-client`. Nothing serves it on the RPC wire; `InfoHealth` has no Tor boolean | core `feat/tsr-inc3-lifecycle` `rust/shekyl-tor-control-client/src/supervisor/posture.rs`; `dev` `rust/shekyl-rpc-types/src/info.rs:114-133` |
| The supervisor's Health is the link: `health = shown == Usable` | branch `supervisor/core/mod.rs:379` |
| The relay holds an own transaction when the hidden-address session class is empty, or the epoch's pin is exhausted, and the pool retries on its short grid | core `rust/shekyl-relay/src/graph/mod.rs:273-278`, `hidden_slot.rs:20-24`; `src/cryptonote_protocol/levin_notify.cpp:1211-1219` |
| The GUI reports a submit verdict of `Accepted` as "Transaction submitted." | GUI `src/pages/Send.tsx:61-64` |
| Stop: `SIGTERM`, sleep 2 s, `SIGKILL` unconditionally, by raw PID; Windows `taskkill /F` at once | GUI `daemon_manager.rs:219-235` |
| A clean stop is what writes Tor's directory cache back (`TSR-Q8`); a kill writes nothing | core `TOR_SUPERVISOR.md` §1 `TSR-Q8`, §12 increment 3b |
| Start: anything answering HTTP on the port is taken as an external daemon; "ready" is any HTTP reply; `height: 0` is hard-coded | GUI `daemon_manager.rs:92-99`, `188-199`, `211-217` |
| The GUI has its own reply types for the daemon wire | GUI `daemon_rpc.rs` (contra core RK-D1, `RPC_WIRE.md` *Carried decisions*) |
| Core records the GUI as unable to decode `get_info` on dev | core `docs/FOLLOWUPS.md` ("The GUI wallet cannot decode the daemon's `get_info` reply"), `DAEMON_RPC_KV_GET_INFO.md` §5.1 |
| The GUI repo has zero Tor, onion or clearnet code or UI | `rg -i 'tor\b|onion|clearnet' src src-tauri/src` |

## 2. Findings

**GS-F1 (high). The GUI's daemon has no Tor.** TB-2 makes it start, hold
its own transactions and announce why, into a log the GUI demotes to
`debug`/`warn` under `target: "shekyld"` and never shows. Every GUI user
today is in the `RestoreManaged` row of the posture table without knowing
it.

**GS-F2 (high). A held send is reported as sent.** `Accepted` is true (the
transaction is in the node's pool) and the pool will retry, but the person
reads "submitted" and walks away while the transaction waits for a Tor
that, per GS-F1, is not there. This is the silent hold.

**GS-F3 (high, core). `OwnTx::AddressHiding` can be shown while the relay
is holding.** `own_tx` reads the link (`Shown::Usable`). The relay holds on
a different fact: no outbound session that hides our address
(`HiddenClass::Empty`), or an exhausted epoch pin. After a Tor boot the
link is usable seconds before any onion peer is handshaken. Two sources for
one fact ("can this node originate now"), and the projection reads the
wrong one. `TSR-Q4`'s own wording, "this node can originate over an
address-hiding connector now", is the relay's fact, not the link's. Ruled a
defect (`GS-Q3`).

**GS-F4 (high, core + GUI). No path carries Status to the GUI.** Three
links are missing:
1. *Serve*: nothing puts the supervisor's read on the RPC wire.
2. *Name*: the RW round names the fields, in Part C, landing with the
   post-flip rename.
3. *Reach*: the GUI's leg is the view listener, which has no Status.
   RT-15's same-user socket or pipe is RT-W10's to build and is not
   authorized. Core's `TSR-Q12`, `TOR_SUPERVISOR.md` §11 and its FOLLOWUPS
   row for the RW naming are corrected to say so (`GS-C4`).

**GS-F5 (medium-high). Every GUI stop is a kill, so every GUI boot is a
cold Tor bootstrap.** 2 s then `SIGKILL` (and `taskkill /F` on Windows)
means the directory cache is never written back. The GUI user, the one who
most needs a fast start, gets the floor device's cold tail every time (p99
127 s, max 381 s, `TSR-M1`) instead of the seeded start of a few seconds.
The raw-PID kill can also hit an unrelated process if the daemon already
exited and the PID was reused. On Windows a console-less child receives no
ctrl event, so the daemon has no graceful trigger at all from the GUI. If
the GUI crashes, the daemon is orphaned holding the data-home lock.

**GS-F6 (medium). The start is a ladder.** "Something answered on the port,
so it is external" is the fallback RT-15 forbids: a stale daemon, another
network's daemon or any HTTP service becomes the GUI's node, silently.
Readiness and `height: 0` are sentinels.

**GS-F7 (medium). The fixes are not actionable.** The posture table offers
`Operator`, `ClearnetOn`, `ClearnetOnly`. The GUI has no Tor or clearnet
setting and does not own a config for its daemon, so even a rendered
message would name acts the person cannot take.

**GS-F8 (medium). Wire debt.** Own reply types (RK-D1); `get_info`
undecodable on dev; the Mining page calls admin-only paths on a view-only
listener (dead in the shipped alpha.10 GUI); the health probe uses REST
`GET /get_info`, which RW-Q2 retires; the RW rename is "paired with the GUI
repository's change" and the GUI is not positioned to pair.

## 3. Questions and rulings (Rick, 2026-10-22)

**GS-Q1 — How does the GUI reach its own daemon's owner grant?** Status,
the host-only stop, and mining all need the owner grant. The only leg that
gives it, RT-W10's same-user socket or pipe with its rendezvous, is unbuilt
and unauthorized; re-enabling the plaintext admin listener hands every
local account mining, bans and stop (why GUI #41 removed it).
*Ruled:* the owning connection first, then RT-W10. The GUI starts `shekyld`
with one end of a connected socket pair (an inherited handle on Windows) as
its owner connection, the mechanism the daemon already uses for Tor
(`TSR-Q7`, `__OwningControllerFD`): authenticated by construction, no path
and no rendezvous to squat, the owner grant, and closing it is the clean
stop on every platform, Windows included; parent death closes it, so a
crashed GUI cannot orphan the daemon. It is RT-15's same-user leg with
inheritance instead of a rendezvous. RT-W10's same-user leg follows for
every other same-user client (`shekyl-cli` beside a GUI-run node; a node
that outlives the GUI), queued in the RPC lane. Core increment `GS-C3`.

**GS-Q2 — What does "keep the daemon running after the wallet closes"
become?** Under the owning connection the sidecar's life is the GUI's; a
node that outlives the GUI is a run-as-me or service node (RT-16), found
through its rendezvous.
*Ruled:* the setting stays where it is and answers "not yet implemented"
loudly until RT-W10 lands.

**GS-Q3 — Which fact does `OwnTx` project (GS-F3)?**
*Ruled:* a defect, not a question. `OwnTx` and Health project the relay's
own hop-0 verdict for a local origin (hidden class non-empty and the epoch
pin not exhausted); nothing else is the fact. Fixed in core (`GS-C1`); the
link stays the cause and the phase.

**GS-Q4 — Who serves Status on the wire, and when relative to the RW
rename?** The rename lands after the flip; the GUI cannot wait for it to
stop the silent hold.
*Ruled:* core serves the supervisor read now as the Tor part of `get_info`'s
Status (owner grant) and Health's one boolean, with the posture types and
`render` moved out of `shekyl-tor-control-client` into `shekyl-rpc-types`
(RK-D1: the wire's one definition; the GUI does not link a Tor launcher to
get words). Built to RW-Q2…RW-Q4's conventions now; the names enter Part C's
census and the rename renames them like everything else. The GUI's
`get_info` decode waits for the daemon exactly as the CLI's does; that is
not a GUI defect. Core increment `GS-C2`.

**GS-Q5 — Where do the GUI's daemon and Tor come from?** The release job
rebuilds `shekyld` on GitHub runners, outside gitian, so the GUI ships a
different binary from core's tag and skips TB-6/TB-7/TB-13.
*Ruled:* the GUI's daemon and Tor come from gitian, like every build: the
installers consume core's gitian release archive for each target
(`shekyld`, `tor/`, `tor-licenses/`, staged and pin-verified by
`tor_bundle.py`) and verify its digest before unpacking. The Engine
path-deps still compile against the same core tag.

**GS-Q6 — How is a signed Tor made available to the GUI's installers, and
what form does the macOS pin take?** Raised by `GS-Q5`'s ruling: the Expert
Bundle is not code-signed on macOS or Windows.
*Ruled (Rick, 2026-11-08: "it ships with a signed macOS TOR"):* every
installer carries Tor, the `.dmg` included, and the signed Tor is core's
TB-11 (shekyl-core #1167). Both macOS targets are pinned at 15.0.26 with the
Foundation's Developer ID-signed `tor` and `libevent` (release
`tor-macos-15.0.26-signed`). Each macOS row of `config/tor_pins.json` holds
two digest sets: `files`, the signed bytes that ship and that the daemon
checks at every spawn, and `upstream`, Tor's own, which `tor_bundle.py` ties
to them. `gitian-osx.yml` stages the signed files into the macOS archive and
signs nothing. The GUI takes `tor/` from that archive and never re-signs it:
re-signing changes the bytes, and the pin refuses them. Linux and Windows
carry Tor's own bytes as pinned.

## 4. Design for the slice

- **Tor in the installers (TB-12, GS-F1).** Each installer carries core's
  `tor/` (exactly the pinned files: TB-7 part 3 allows nothing else in that
  directory, so it is its own Tauri resource directory) and
  `tor-licenses/`. The GUI passes `tor-file` naming the resolved resource
  path explicitly, one mechanism on every platform, rather than relying on
  beside-the-executable (Tauri puts `externalBin` and resources in
  different places per platform). The pin is still checked at every spawn.
  Every platform, macOS included (`GS-Q6`): the `.dmg` takes the signed
  `tor/` from core's macOS archive as it is.
- **One target, one stop (GS-F5, GS-F6).** The GUI's target is "this
  computer" or an explicit node, never a probe ladder. At start it dials
  "this computer": nothing there, and it launches its own node; a failed
  peer check is a hard stop, said whole and never retried. The node is
  launched through core's `shekyl-spawn` holding its owning connection
  (`GS-Q1`), and is held by its child handle, never a raw PID.
  - *The GUI's exit* closes the owning connection and does not wait. The
    node stops cleanly on its own; nothing kills it at exit, and a GUI that
    dies closes the connection the same way.
  - *A relaunch* (a network switch, a miner's address, a found node's
    replacement) shuts down the GUI's writing half and keeps reading. The
    node holds its end until its process exits (core IG-Q106), so end of
    stream means the node is gone, its data directory unlocked; the next
    node starts on that read. There is no stop timeout. The page shows
    "Stopping the node…" with a Force stop button throughout, and Force
    stop is the only kill (Rick, 2026-11-17).
  - *A node of this account already running on the network* is found and
    not adopted: no call of the wallet's goes to it. The GUI says so and
    offers "Stop it and start the wallet's own": `daemon_stop` over the
    owner's leg, then the normal launch. Until the wallet engine's calls
    move to the owner's leg (core RT-W10 step 5), the engine never uses a
    listener on a node the GUI did not launch (Rick, 2026-11-17).
  - *A data directory still held after that stop.* The wallet's own start
    is refused with `config.data-dir.locked` while another process holds
    the directory. The start is retried after 500 ms, then twice as long
    each time, up to 4 s. While it waits, the notice names the directory
    and says the node that was stopped still holds it, and offers "Stop
    waiting": that ends the wait, kills nothing, and leaves the node idle
    with a Retry, which waits again. The wallet never kills a node it did
    not start (Rick, 2026-11-17).
- **One target, no fallback (core RT-15; Rick, 2026-11-18).** With no
  address typed, the wallet reads "this computer" where core's
  `service_channel` resolves the network's rendezvous at that read: the
  owner's leg of the wallet's own node when its path is there, else the
  service's channel. It is never decided from the node's state, which a
  switch of network updates only after the node restarts, and a read of
  one network is never answered by another network's node. The engine's
  own-node door is the owner's leg alone (`DaemonTarget::Owner`), never a
  target core would resolve to a channel outside the held one. A node on another
  computer is read over its channel (core RT-W12, D11): the person imports
  the bundle its operator exported, and types its address and, for an
  onion, the SOCKS proxy; the wallet presents this account's key, whose
  fingerprint and enrollment command Settings shows. A node kept from an
  earlier session stays the node when it can no longer be read (its bundle
  removed): every read, and a wallet's create or open, says why, and the
  wallet never reads this computer's node in its place until the person
  imports the bundle again or names another node. There is no plaintext
  leg: the owner's leg is the account's own socket or pipe, peer-checked
  at every dial, and the wallet's node opens no view listener and has no
  admin listener. A failed peer check, and a service, are latched as a
  refusal. The latch is one per network, core's (`LocalRpc::kept`, RPC_CHANNEL
  RT-15): the node manager holds "this computer"'s one connection, and the
  wallet's own calls, the engine's client (a clone of it) and the start's
  dial all go through it, so a refusal any of them meets refuses every other
  without a dial. The notice reads it ahead of every node state, and no
  state change clears it. Only the latch's keeper clears it, and only when a
  person asks (Rick, 2026-12-10): Start re-checks once, launches nothing
  while the check still fails, and with nothing at the address launches the
  node and lets the check on the ready node decide; "Connect again"
  re-checks and launches nothing. The app's own start, a network switch and
  the relaunches never dial a latched address. Behind the latch, `unstake`
  of a posted stake is refused by its first call (`-29213`), and the
  withdrawal of a planned stake, which calls nothing, goes ahead.
- **One session guard.** The engine session's mutex is held by whatever
  opens or closes a wallet and by whatever changes the network, the node
  address or a node's bundle, from the first read of them to the last write, and the node's
  manager is told of the open or the close inside it. So no wallet opens
  on a network or a node that a change is replacing, and the manager hears
  of opens and closes in the order they happened.
- **An open wallet keeps its node.** The engine keeps the node it was
  opened on for its scans and its sends (one target per client), so a
  change of node with a wallet open is refused in words until the wallet
  is closed, as a change of network is. So is replacing the bundle of the
  node an open wallet reads: the bundle proves which node that is.
  Saving the node already in use is accepted and changes nothing. The node can be named before a wallet is
  open, beside the network ("Change node").
- **One channel, held, never retried.** A node on another computer, and a
  service on this one, are read over one held transport (`node_link.rs`):
  the status reads, the Mining page and the engine share its pool, inside
  the node's sessions per key, which the CLI and the wallet RPC of the
  account share. A refusal of the key (not enrolled, revoked, not the
  bundle's node) is said with the operator's command and is not retried:
  the transport is rebuilt only on a change of node, a new bundle for the
  node it reaches (a door compares the bundle's path, so the import drops
  it), or "Connect again". With a wallet open on the channel, "Connect
  again" reopens it in place (core `WalletChannel::reopen`): the engine
  holds a clone of it from its open, so the pool every clone shares, the
  engine's included, is renewed in place: its idle sessions close, and a
  call already on it closes its session when it ends. With
  none, the transport is dropped and its door is resolved again.
  The wallet asks for every grant, as the other clients do, and the node
  cuts the request to what it enrolled (Rick, 2026-11-26). A call refused
  for a missing grant names the grant and the command that adds it to the
  key's ceiling; the Mining page then asks no more until the person
  connects again.
- **Only a dial that says no node is there starts one.** Every fault of a
  dial of "this computer" is placed by one exhaustive function
  (`standing`), used at the start and while a found node stops: a service
  that came up meanwhile is the `service` state, and nothing is launched
  beside it.
- **Saved is not applied.** The node's arguments are kept with the node it
  was started with. A settings change starts the node again unless the
  living node already runs with the arguments the settings give, so a
  start that failed is tried again when the same value is asked for.
- **A service on this computer.** When "this computer"'s node on the
  network is a service, the wallet starts no node beside it and reads the
  service over its loopback channel with this account's key; until the
  service's operator enrolls the key, the refusal says the command.
- **The miner follows the open wallet** under the lifecycle lock, against
  the wallet open when it runs, so an earlier open's hand-off never moves
  the miner back. If the move fails, the miner is stopped and the node's
  notice says so in any state; a network switch drops the miner's address.
  Start mining is one transaction under the same lock: it reads the wallet
  open when it runs, restarts the node with its address when the node pays
  another, and starts the miner. A node the wallet still holds behind a
  failed check cannot be asked whether it mines, and is never read as "not
  mining": the notice says the miner may still pay the wallet open before.
  On a node address a person typed, the page never promises the open
  wallet's address, whether that node has one set or none.
- **Before a wallet is open**, the node's notice, the network choice and
  the node address sit above the Welcome and Unlock screens, so a found
  node, a failed start, the network a wallet will be made on, or a node
  that refuses the wallet can be dealt with there. The page under them
  scrolls in the height that is left.
- **A start is said when a person can act on it.** The start that follows
  a found node's stop offers "Stop waiting" at once. Any other start is
  unsaid for its first ten seconds and then said with Force stop.
- **The owner's leg holds every grant.** The GUI's own calls (status,
  Tor, mining, the stop) and the engine's go over it: the wallet started
  that node and is its host's administrator. A node address a person typed
  is called over HTTP with whatever it grants.
- **Posture shown, never reworded (TSR-Q12, TSR-Q13).** The GUI reads
  Status on its normal refresh and shows `render(status)` verbatim: a
  persistent posture line in the header whenever `OwnTx` is not
  `AddressHiding`, and the full read in Settings → Network. Against a node
  whose grant withholds Status, it says that it cannot see the node's Tor
  state; it does not show an empty posture.
- **One reading of a send.** The header line, the review card, the verdict
  and the pending list read one value (`tor_status.rs`, `Sends`), from one
  poll (`TorContext`). The value is core's one classification,
  `TorStatus::own_tx_fate` (hidden, held, open network, offline, unknown),
  mapped straight through: the wallet reads no setting, origination or
  carriage of its own (Rick, 2026-11-17). It adds only "withheld", for a
  node that shows no status, and "unread", for a node it could not read.
  Only held promises that a send stays off the open network.
- **Held is a state, not a moment (GS-F2).** Before submit, the review card
  reads `OwnTx`; on `Held` it states the transaction will wait on this node
  until Tor carries it and will not go out over clearnet, and the person
  confirms or waits. After submit, the verdict line says "accepted by your
  node", not "submitted", and what the node's state meant for this send
  when the person confirmed: a later reading is about the node, not this
  send, and is never put to it. Every pending own transaction is shown as held
  for as long as `OwnTx` is `Held`, so a Tor that drops after the check is
  still told. `ClearnetOnly` sends say they went over the open network;
  `Offline` is not sent. Where the wallet cannot tell (an unknown
  condition, a withheld or unreadable state) the card says that it cannot
  say how the transaction will leave, and promises nothing.
- **The wallet's node reads no configuration file.** It is launched with
  `--config-file none` (shekyl-core #1447's `none`): the command line and the
  daemon's defaults alone, so the node means the same on every machine,
  and a service install's `/etc/shekyl/shekyld-<network>.toml` (a
  `tor-file`, `clearnet = off`) can never turn the wallet's launch line
  into a refusal. The wallet never writes that file either (Rick,
  2026-11-17, 2026-11-18).
- **One settings change at a time.** The node's settings (`daemon.json`:
  the Tor fix, the clearnet listener, the data directory) are read,
  changed and saved under one lock (`DaemonManager::change_config`), so
  two changes asked for at once never undo each other.
- **The fixes are the person's acts (GS-F7, TSR-Q11).** Settings → Network
  offers exactly the `ManagedTorFix` values in the read, in its order, each
  in core's own sentence for it (`shekyl_tor_status::fix_sentence`). Taking
  one is stored in the GUI's settings and
  passed on the node's launch line, and the node is relaunched; the
  daemon's default configuration file is never written (Rick, 2026-11-17:
  that file is shared with a node the person runs by hand). Nothing is
  pre-selected; `ClearnetOnly` is never a default, a one-click "just work"
  button, or something the GUI does on a timer.
  - A fix is the whole Tor part of the launch line (`tor_fix.rs`): the
    bundled `--tor-file` is named only where a managed Tor runs, since the
    daemon refuses it beside `tor = off` or `operator`.
  - `operator` takes its Tor's SOCKS address in a text field; "name one"
    under `restore-managed` uses the system file chooser. The wallet
    judges neither value: the daemon's refusal is shown in its own words
    (Rick, 2026-11-17).
  - The fix in force is shown from the GUI's own settings, with "Go back
    to the bundled Tor" ("Use the bundled Tor again" under `operator`). It
    works when the node will not start, and when the read offers no fix,
    as it does once Tor is off or an operator's (Rick, 2026-11-17).
  - A miner that was running goes on after the relaunch.
- **Wire debt (GS-F8).** The GUI's reply types are deleted for
  `shekyl-rpc-types` through `shekyl-rpc-client`; mining moves to the owner
  leg; the GUI tracks core `dev` in CI and pairs with the RW rename PR.

## 5. Increments

| # | Repo | Contents | Blocked on |
| --- | --- | --- | --- |
| GS-0 | GUI | This charter; the two Tor rows of GUI #47 replaced by this lane's rows | — |
| GS-C1 | core | `GS-Q3`: `OwnTx` and Health from the relay's hop-0 verdict (shekyl-core #1164) | increment 3 (#1151) |
| GS-C2 | core | `GS-Q4`: Status' Tor part and Health's boolean on `get_info`; posture types and `render` into `shekyl-rpc-types`; a typed reason for `Held` beside a usable link (an exhausted epoch pin, or no address-hiding peer yet), in the shape IG-Q72 rules (core `INPUT_GRAMMAR.md`, draft #1162) | increment 3 (#1151), GS-C1 |
| GS-C3 | core | `GS-Q1`'s leg: the owning connection as an RPC listener kind, owner grant, host-only stop | — |
| GS-C4 | core | Correct `TSR-Q12`, `TOR_SUPERVISOR.md` §11 and core's FOLLOWUPS row for the RW naming: no leg carries Status to the GUI yet | — |
| GS-C5 | core | The chain-wide staking figures: total bonded principal (ESR-8) and the per-block staker inflow (`ARCHIVAL_BUDGET_SCHEDULE.md`), in `daemon_status`'s economics part beside `stake_share`. The GUI shows nothing for them until core's types carry them | the daemon's bond accounting |
| GS-1 | GUI | Installers from core's gitian archives, `tor/`, `tor-licenses/`, `tor-file`, on every platform (`GS-Q6`). Built: `release.yml` job `core-archives` with `scripts/release/core_archive.py` checks each archive's digest before unpacking (the Foundation-signed `SHA256SUMS` on a tag, GitHub's artifact digest for a dry run's gitian run); `DaemonManager` names the bundled Tor with `tor-file`; after bundling, the release reads Tor back out of every installer and checks it against core's pins and the bundled daemon's `--config-verify` (`src-tauri/binaries/README.md`) | The cut: `scripts/release/core-release-ref` at the paired core tag, and for macOS that cut carries core #1310 (TSR-F18), without which the hardened runtime kills the signed `tor` at its first onion proof-of-work |
| GS-2 | GUI | Sidecar lifecycle: one target, child handle, the owning connection's stop, crash safety; the keep-running setting answers "not yet implemented"; the open wallet's address passed as `mine-address` when the GUI launches its node (IG-12: `mine-address` is set only at start, so a node whose miner is running is relaunched when a wallet with another address is opened, and its miner goes on; a node that is not mining is left alone until mining is started, Rick 2026-11-17). Built: the node is launched through `shekyl-spawn` holding its owning connection (`node_launch.rs`), ready on its ready line; the start dials "this computer" first and a node of this account found there is offered for replacement, never adopted, and a data directory still held after its stop is waited out with a growing interval and a "Stop waiting"; the GUI's exit closes the connection without waiting, a relaunch waits for end of stream, and Force stop is the only kill; `tauri-plugin-shell` is gone. the node runs the GUI's network (`--network` at launch); the choice is kept in `gui-config.json` and the node starts on it at launch, so no node runs on another network first, and a fresh install's first start is mainnet (Rick 2026-11-13, 2026-11-17); the node takes no inbound clearnet connection by default (`--clearnet-listen none`); Settings has "Accept incoming connections over clearnet", kept in `daemon.json` and applied by starting the node again (Rick 2026-11-17), a network switch relaunches it on that network's port from core's row and, with a configured data directory, in that network's own store; a switch waits while a wallet of another network is open | — |
| GS-3 | GUI | Posture display, held review/verdict/pending, Settings → Network fixes, daemon config. Built: the header line (`PostureLine.tsx`), the one reading of a send (`tor_status.rs`, `lib/sendWords.ts`), the review statement, the verdict's held and open-network additions, pending sends shown as held, and the fixes with the fix in force (`TorSettings.tsx`, `tor_fix.rs`, `set_tor_fix`) | GS-C1, GS-C2, GS-2 |
| GS-4 | GUI | Wire debt: RK-D1 adoption and the reads (`daemon_status`, `block_header_show`, `curve_show`, `shard_coverage`, the `version` read) through `shekyl-rpc-client`; mining control on the owner's leg, the miner paying the open wallet's address (`mine-address` on the launch line: the node is relaunched when mining starts for an address it does not pay, and when a wallet is opened while its miner is running and pays another's). Built | — |
| GS-5 | GUI | macOS installer Tor: carried by GS-1, by the same mechanism (`GS-Q6`) | As GS-1 |

## 6. Acceptance (real pathways, every platform with an installer)

Install the release-style installer, not a dev build. Then, each observed
in the GUI and in the daemon's log with the same words:
1. Fresh install → Tor bootstraps, the posture line clears, a send goes
   out over Tor and confirms on testnet.
2. Delete `tor/` → "Restarting (held)" with the `RestoreManaged` text; a
   send is reviewed as held and stays held; restore the bundle → it leaves
   and confirms.
3. Block outbound Tor with clearnet on → syncs, holds; the person takes
   `ClearnetOnly` → the send goes, labelled open-network.
4. Kill tor → Restarting, then Usable, same onion.
5. Quit the GUI → clean daemon stop within the bound; the next launch is
   seeded (seconds, not minutes). Kill the GUI → the daemon stops; no
   orphan holds the lock.
6. A transaction accepted while Tor is up but before any onion peer is
   handshaken is shown held until it leaves (GS-F3's falsifier).

## 7. Alpha resync

Until the full wallet adjustment lands, every cut resyncs the GUI with the
core it ships beside. It runs once per cut, not on a calendar, and retires
when that adjustment lands.

1. Early in the cut week, dispatch core's `gitian.yml` with
   `package_dry_run` on the head of `dev`, dispatched from `dev` with the
   commit as `tag`. Never dispatch it from a tag ref: the publish step keys
   on the ref, not the event, so a dispatch from a tag publishes.
2. Run this repo's release dry run (`release.yml`, `core_gitian_run`)
   against that run id. It compiles the GUI against the commit the run
   built and runs the live tests (`live_daemon_tests.rs`, `live_own_node_tests.rs`) against its
   daemon.
3. Fix whatever is red in one GUI resync PR for the cut, and sweep two
   things no build sees:
   - the grant-reach test (`grant_reach_tests.rs`): the GUI's own calls
     against the owner's leg, the engine's `DAEMON_METHODS` against the
     owner's leg and a node on another computer enrolled at the wallet
     preset. A call a leg refuses fails it, except mining, which names its
     missing grant.
   - chain facts written into GUI text (lock windows, block spacing,
     descriptions of mechanisms): each comes from core, never a copy.
4. The CLI's half is in core's tree. Its daemon calls are typed and its
   `--json` is the wire's reply, so it has no vocabulary of its own to
   resync; the sweep checks its human lines' words against core's
   `HEIGHT_SEMANTICS.md` §1.
5. The GUI is tagged beside core. Steps 1 and 2 run again at the freeze.

Caught without the resync: a wire name or shape change breaks the GUI's
build on the core PR that makes it (core's `gui-drift.yml`), and the GUI's
lock is checked against core `dev` daily (`core-drift.yml`).
