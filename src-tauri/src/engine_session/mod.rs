// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Pure-Rust Engine wallet session (GUI-PR1).
//!
//! Embeds [`shekyl_engine_core::Engine`] directly — no `wallet2_ffi`.
//! Mirrors the embedder choreography in `shekyl-wallet-rpc` lifecycle
//! (create / open / close / P-scan wrap) without the HTTP JSON-RPC layer.
//! The 24-word spelling of a seed lives in [`crate::seed_phrase`]. This
//! session installs the 32 bytes and never parses the words.
//!
//! Wallet files use the Engine envelope pair:
//! `{name}.wallet` + `{name}.wallet.keys` under the configured wallet dir.

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, Weak};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::at_tip::GatedError;
use crate::engine_daemon::{make_daemon, EngineNode};
use crate::engine_errors::{map_ledger_stopped, map_open_err, open_refusal, OpenRefusal};
use shekyl_crypto_pq::wallet_envelope::KdfParams;
use shekyl_engine_core::{
    creation_floor, BalanceView, BalanceViewError, Capability, CapabilityInput, Credentials,
    DaemonClient, Engine, EngineCreateParams, LedgerStopped, Network, OpenedEngine,
    ServeSocketPlace, ServingOptions, ShardChoice, SoloSigner, StakeError, StakeFacade,
    StakeOutcome, StakeRequest, StakingReadError, TorFile,
};
use shekyl_engine_file::paths::keys_path_from;
use shekyl_engine_file::SafetyOverrides;
use tokio::sync::RwLock;
use tracing::warn;
use zeroize::Zeroizing;

use crate::seed_phrase::{self, SeedBackup, WalletSeed};
use crate::staking_view::StakingView;
use crate::state::NetworkType;
use crate::transfer_history::{self, IncomingFact, TransferRow};

mod close;
mod stake_reopen;
mod tasks;

use tasks::{wrap_and_start_tasks, OpenTasks};

/// Shared Engine handle (same shape as wallet-rpc `SharedEngine`).
pub type SharedEngine = Arc<RwLock<Engine<SoloSigner>>>;

/// A name for one open engine that does not keep it open: a close takes the
/// engine back whoever holds one.
pub(crate) type WeakEngine = Weak<RwLock<Engine<SoloSigner>>>;

/// The Tor a stake's serving host runs, named once when the app starts:
/// the bundled one, or none, and then core discovers one (`TorFile`).
pub(crate) type TorFileCell = Arc<OnceLock<TorFile>>;

/// Name the bundled Tor for every serving host this run starts. With none
/// bundled the cell stays unset and core discovers one, as the node does.
/// The launcher names only a bundled file it found, so core refuses one
/// only if it went in between; that is said, and discovery stands.
pub(crate) fn name_serving_tor(cell: &TorFileCell, bundled: Option<PathBuf>) {
    let Some(path) = bundled else {
        return;
    };
    match TorFile::from_option(Some(path)) {
        Ok(tor_file) => {
            if cell.set(tor_file).is_err() {
                warn!("the serving host's Tor was already named; the first stands");
            }
        }
        Err(refused) => warn!(%refused, "the bundled Tor is not named for serving"),
    }
}

/// In-process Engine session for the desktop wallet.
pub struct EngineSession {
    engine: Option<SharedEngine>,
    tasks: OpenTasks,
    tor_file: TorFileCell,
    name: Option<String>,
    /// Engine file base (`…/{name}.wallet`) for credentialed reopen.
    base_path: Option<PathBuf>,
    network: Option<Network>,
    daemon_node: Option<EngineNode>,
}

/// A password for a test's throwaway wallet, drawn fresh for each one and
/// never printed.
#[cfg(test)]
pub(crate) fn test_password() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

impl EngineSession {
    pub fn new() -> Self {
        Self::with_tor_file(TorFileCell::default())
    }

    /// A session whose serving host runs the Tor `tor_file` is set to when
    /// the app starts, before any wallet opens.
    pub(crate) fn with_tor_file(tor_file: TorFileCell) -> Self {
        Self {
            engine: None,
            tasks: OpenTasks::default(),
            tor_file,
            name: None,
            base_path: None,
            network: None,
            daemon_node: None,
        }
    }

    /// The shared engine, for work that must not hold the session's outer
    /// mutex across a proof: callers clone this, drop the session lock, and
    /// take the engine's own read guard (the same shape as wallet-rpc).
    pub fn shared_engine(&self) -> Option<SharedEngine> {
        self.engine.clone()
    }

    /// The open engine, borrowed for a read under the session lock.
    pub(crate) fn engine(&self) -> Option<&SharedEngine> {
        self.engine.as_ref()
    }

    /// Whether `engine` is the one open now. The `Weak` keeps its address
    /// from being used again, so another wallet's engine never matches.
    pub(crate) fn holds(&self, engine: &WeakEngine) -> bool {
        self.engine
            .as_ref()
            .is_some_and(|open| std::ptr::eq(Arc::as_ptr(open), engine.as_ptr()))
    }

    /// The open wallet's network, `None` with no wallet open.
    pub fn open_network(&self) -> Option<Network> {
        self.network
    }

    pub fn is_open(&self) -> bool {
        self.engine.is_some()
    }

    /// Whether the open wallet reads a node on another computer on
    /// `network`, the node that network's bundle names.
    pub(crate) fn reads_bundle_of(&self, network: Network) -> bool {
        matches!(
            &self.daemon_node,
            Some(EngineNode::Channel {
                pointed: crate::node_link::Pointed {
                    door: crate::node_link::Door::Remote(_, on),
                    ..
                },
                ..
            }) if *on == network
        )
    }

    /// Whether the open wallet's engine reads over the held channel. It
    /// holds a clone of it, fixed when it opened, which only
    /// [`crate::node_link::NodeLink::reopen`] moves.
    pub(crate) fn reads_channel(&self) -> bool {
        matches!(&self.daemon_node, Some(EngineNode::Channel { .. }))
    }

    /// Create, restore, and open share this refusal so the wording stays one sentence.
    fn reject_if_open(&self) -> Result<(), String> {
        if self.is_open() {
            Err("A wallet is already open".into())
        } else {
            Ok(())
        }
    }

    fn remember_open(
        &mut self,
        name: &str,
        base: PathBuf,
        network: Network,
        daemon_node: &EngineNode,
        shared: SharedEngine,
        tasks: OpenTasks,
    ) {
        self.engine = Some(shared);
        self.tasks = tasks;
        self.name = Some(name.to_owned());
        self.base_path = Some(base);
        self.network = Some(network);
        self.daemon_node = Some(daemon_node.clone());
    }

    /// Every caller has shut the tasks down first, waiting for them to
    /// exit. The reset here is for a session that held none.
    fn clear_open(&mut self) {
        self.engine = None;
        self.tasks = OpenTasks::default();
        self.name = None;
        self.base_path = None;
        self.network = None;
        self.daemon_node = None;
    }

    /// Create a fresh Engine wallet: a 32-byte seed from the OS RNG, handed
    /// out once as its 24 BIP-39 words — the same on every network.
    ///
    /// The daemon is asked before the seed is drawn. A refused daemon must
    /// not mint words the person never sees. The scan starts at core's
    /// [`creation_floor`]: nothing was paid to this wallet before it existed.
    pub async fn create(
        &mut self,
        wallet_dir: &Path,
        name: &str,
        password: &str,
        network: NetworkType,
        daemon_node: &EngineNode,
    ) -> Result<CreatedSession, String> {
        self.reject_if_open()?;
        let base = reserve_new_wallet(wallet_dir, name)?;
        let password = Zeroizing::new(password.as_bytes().to_vec());
        let engine_net = map_network(network);
        let daemon = make_daemon(daemon_node, engine_net).await?;
        let restore_height = creation_floor(&daemon).await;
        let (seed, backup) = seed_phrase::generate()?;
        let capability = self
            .install_full(FullWalletInstall {
                name: name.to_owned(),
                base,
                password,
                network: engine_net,
                daemon_node: daemon_node.clone(),
                daemon,
                creation_timestamp: unix_now_secs(),
                restore_height,
                seed,
            })
            .await?;
        // The backup goes out once, in the create response. The session
        // keeps no copy. The daemon was asked before the seed was drawn.
        // The scan continues after this returns.
        Ok(CreatedSession {
            backup,
            facts: WalletFacts::created(capability),
            restore_height,
        })
    }

    /// Install a seed [`crate::seed_phrase::seed_from_phrase`] already decoded.
    /// The session never sees the words.
    #[allow(clippy::too_many_arguments)]
    pub async fn restore_from_seed(
        &mut self,
        wallet_dir: &Path,
        name: &str,
        seed: WalletSeed,
        password: &str,
        restore_height: u32,
        network: NetworkType,
        daemon_node: &EngineNode,
    ) -> Result<WalletFacts, String> {
        self.reject_if_open()?;
        let base = reserve_new_wallet(wallet_dir, name)?;
        let password = Zeroizing::new(password.as_bytes().to_vec());
        let engine_net = map_network(network);
        let daemon = make_daemon(daemon_node, engine_net).await?;
        let capability = self
            .install_full(FullWalletInstall {
                name: name.to_owned(),
                base,
                password,
                network: engine_net,
                daemon_node: daemon_node.clone(),
                daemon,
                creation_timestamp: unix_now_secs(),
                restore_height,
                seed,
            })
            .await?;
        Ok(WalletFacts::restored(capability, restore_height))
    }

    /// Shared tail of create and restore, once a [`WalletSeed`] exists.
    ///
    /// The seed and the password are dropped after `Engine::create` returns
    /// and before the wallet is shared, so they do not sit in memory while
    /// the sync leg scans.
    async fn install_full(&mut self, install: FullWalletInstall) -> Result<Capability, String> {
        let FullWalletInstall {
            name,
            base,
            password,
            network,
            daemon_node,
            daemon,
            creation_timestamp,
            restore_height,
            seed,
        } = install;
        let engine = {
            let creds = Credentials::password_only(password.as_slice());
            let create_params = EngineCreateParams {
                base_path: &base,
                credentials: &creds,
                network,
                capability: CapabilityInput::Full { seed: &seed },
                creation_timestamp,
                restore_height_hint: restore_height,
                kdf: KdfParams::default(),
                overrides: SafetyOverrides::none(),
            };
            tokio::task::block_in_place(|| Engine::<SoloSigner>::create(create_params, daemon))
                .map_err(map_open_err)?
        };
        drop(seed);
        drop(password);
        let capability = engine.capability();
        let (shared, tasks) = wrap_and_start_tasks(engine, &self.serving_options()).await?;
        // Same as open: the page returns now, and the sync leg the wrap
        // started scans the chain.
        self.remember_open(&name, base, network, &daemon_node, shared, tasks);
        Ok(capability)
    }

    /// Open an existing Engine wallet. The refusal carries its sentence and
    /// a kind, so a caller tells an earlier release's file and a wrong
    /// password from every other failure without reading the words.
    pub async fn open(
        &mut self,
        wallet_dir: &Path,
        name: &str,
        password: &str,
        network: NetworkType,
        daemon_node: &EngineNode,
    ) -> Result<WalletFacts, OpenRefusal> {
        // The page was reloaded, or Unlock was clicked again, while this
        // wallet is already open. Opening it again is that wallet, behind
        // the same password an open of it asks for: a close that could not
        // finish leaves the wallet open, and the unlock form is the next
        // thing the person sees, so this is an unlock and it is checked as
        // one.
        if self.name.as_deref() == Some(name) {
            if let Some(shared) = self.engine.clone() {
                let password = Zeroizing::new(password.as_bytes().to_vec());
                self.verify_password(&password)
                    .await
                    .map_err(|refused| refused.to_open_refusal())?;
                let engine = shared.read().await;
                return Ok(WalletFacts::opened(
                    engine.capability(),
                    OpenedLedger::Loaded,
                ));
            }
        }
        self.reject_if_open()?;

        let base = engine_wallet_base(wallet_dir, name);
        if !keys_path_from(&base).exists() {
            return Err(String::from("Wallet file not found").into());
        }

        let password = Zeroizing::new(password.as_bytes().to_vec());
        let engine_net = map_network(network);
        let daemon = make_daemon(daemon_node, engine_net).await?;
        let creds = Credentials::password_only(password.as_slice());

        let opened = tokio::task::block_in_place(|| {
            Engine::<SoloSigner>::open_full(
                &base,
                &creds,
                engine_net,
                daemon,
                SafetyOverrides::none(),
            )
        })
        .map_err(open_refusal)?;

        // Loaded omits the hint. Restored reports `from_height`, including zero.
        let (engine, ledger) = match opened {
            OpenedEngine::Loaded(engine) => (engine, OpenedLedger::Loaded),
            OpenedEngine::Restored {
                wallet,
                from_height,
            } => (wallet, OpenedLedger::Rebuilt { from_height }),
        };
        let facts = WalletFacts::opened(engine.capability(), ledger);

        let (shared, tasks) = wrap_and_start_tasks(engine, &self.serving_options()).await?;
        // The page opens now. The sync leg the wrap started scans the chain
        // on the cadence driver, never under the session lock, and the
        // header says syncing while the wallet is behind the node
        // (`get_wallet_status`).
        self.remember_open(name, base, engine_net, daemon_node, shared, tasks);
        Ok(facts)
    }

    /// The open wallet's password check: `password` against the sealed keys
    /// of the handle that is already open, a wrong one refusing with the
    /// wallet still open.
    async fn verify_password(&self, password: &[u8]) -> Result<(), PasswordRefused> {
        // The check reads a snapshot of the sealed bytes from the handle
        // that is already open — no second file read, no lock to take — and
        // the read guard is released before the verify, because verifying
        // runs the full Argon2id KDF and a reopen after it needs sole
        // ownership of the engine. Same shape as `shekyl-wallet-rpc`'s
        // stake choreography.
        let envelope = {
            let shared = self.engine.as_ref().ok_or(PasswordRefused::NotOpen)?;
            let engine = shared.read().await;
            engine.file().sealed_keys_envelope()
        };
        tokio::task::block_in_place(|| envelope.verify_password(password)).map_err(|e| match e {
            shekyl_engine_file::WalletFileError::Envelope(_) => PasswordRefused::Wrong,
            other => PasswordRefused::Unchecked(other.to_string()),
        })
    }

    /// Archival staker status for the Staking page.
    pub async fn staker_status(&self) -> Result<StakerStatus, String> {
        let shared = self
            .engine
            .as_ref()
            .ok_or_else(|| "No wallet is open".to_string())?;
        let g = shared.read().await;
        let staking = g.staking_facts().await.map_err(map_ledger_stopped)?;
        // The count comes from the wallet file, so it is converted, never
        // truncated (rule 44).
        let bonded_slot_count = u32::try_from(staking.bonded_slots.len()).map_err(|_| {
            "The wallet holds more bonded slots than this view can count".to_string()
        })?;
        Ok(StakerStatus {
            staking_enabled: staking.staking_enabled,
            has_stake_engine: g.has_stake_engine(),
            bonded_slot_count,
            has_pscan: self.tasks.pscan.is_some(),
        })
    }

    /// The contract's `stake` on `choice`'s shards (`SINGLE_STAKE_ENTRY.md`
    /// SV-Q1): optional credentialed intent reopen →
    /// [`StakeFacade::stake`], which saves the stake and starts gathering
    /// its shards (`state: gathering`, the keyword `staking_info` uses). It
    /// is funded by itself once they are held, in this session. Posture
    /// is always `Market`; the desktop wallet offers no path to name
    /// `SupportCompleteTree`.
    ///
    /// The engine's [`StakeOutcome`] is returned as core handed it back.
    /// The command maps it, and a [`StakeFault`], onto the wire.
    pub async fn stake(
        &mut self,
        password: &str,
        choice: ShardChoice,
    ) -> Result<StakeOutcome, StakeFault> {
        let shared = self
            .engine
            .clone()
            .ok_or_else(|| "No wallet is open".to_string())?;
        let base = self
            .base_path
            .clone()
            .ok_or_else(|| "Engine session missing wallet path".to_string())?;
        let network = self
            .network
            .ok_or_else(|| "Engine session missing network".to_string())?;
        let daemon_base = self
            .daemon_node
            .clone()
            .ok_or_else(|| "Engine session missing daemon address".to_string())?;
        let name = self
            .name
            .clone()
            .ok_or_else(|| "Engine session missing wallet name".to_string())?;

        let password_z = Zeroizing::new(password.as_bytes().to_vec());
        // Every stake asks for the password, so every stake checks it, a
        // wrong one refusing with the wallet still open. The wallet RPC
        // checks it only when it must reopen; here the card always asks,
        // and a field that accepted any text would say something untrue.
        self.verify_password(&password_z)
            .await
            .map_err(|refused| refused.to_stake_error())?;

        let slot = {
            let g = shared.read().await;
            if g.capability() != Capability::Full {
                return Err("staking requires a full-capability wallet".into());
            }
            // Always the monotone cursor: a stake funds a new persona, even
            // while an earlier one serves or cools down (SV-Q6).
            g.staking_facts().await.map_err(StakeFault::Ended)?.cursor
        };
        let needs_intent_open = !self.stake_engine_resident().await;

        let shared = if needs_intent_open {
            drop(shared);
            self.reopen_with_stake_intent(&base, network, &daemon_base, &name, password_z, slot)
                .await?
        } else {
            drop(password_z);
            shared
        };

        // Market: ordinary archival staking inside the reward market. The
        // desktop wallet is principal-focused, and the other posture
        // (`SupportCompleteTree`) is a permanent, non-earning,
        // unbounded-storage obligation that engine-core documents as never
        // a default and never reachable without a caller naming it — there
        // is no acknowledgment path here for a caller to name it through.
        // Core gathers the shards from the engine's own daemon (WSS-Q4,
        // RT-W12), through the client the wallet opened with. Its first call
        // is the node's shard list, before anything is saved: a peer check
        // latched since refuses it without a dial.
        let outcome = StakeFacade::stake(shared, slot, StakeRequest::Market(choice))
            .await
            .map_err(StakeFault::Refused)?;

        Ok(outcome)
    }

    /// Whether a stake goes straight to the stake engine: the wallet is
    /// open with its stake engine and its persona scan running. Otherwise
    /// [`Self::stake`] reopens the wallet with the stake intent first.
    pub(crate) async fn stake_engine_resident(&self) -> bool {
        let Some(shared) = self.engine.as_ref() else {
            return false;
        };
        shared.read().await.has_stake_engine() && self.tasks.pscan.is_some()
    }

    /// Whether the open wallet's cadence driver is running.
    #[cfg(test)]
    pub(crate) fn cadence_armed(&self) -> bool {
        self.tasks.cadence.is_some()
    }

    /// What the serving host starts with: the Tor named when the app
    /// started, else discovery, and the account's session directory for
    /// the serving socket (`SERVE_TARGET_SOCKET.md` `SH-6`). The GUI names
    /// no socket directory of its own.
    fn serving_options(&self) -> ServingOptions {
        let tor_file = self
            .tor_file
            .get()
            .cloned()
            .unwrap_or_else(TorFile::discover);
        ServingOptions::new(tor_file, ServeSocketPlace::Session)
    }

    pub async fn primary_address(&self) -> Result<String, String> {
        let shared = self
            .engine
            .as_ref()
            .ok_or_else(|| "No wallet is open".to_string())?;
        let g = shared.read().await;
        g.primary_address()
            .encode()
            .map_err(|e| format!("encode address: {e}"))
    }

    /// The engine's one-glance balance (`StakeFacade::balance_view`): the
    /// contract's `get_balance`, projected once in engine-core for this
    /// wallet and wallet-rpc alike. `staking` is `None` when the sealed
    /// staking state could not be read (the degrade arm — absence, never a
    /// fabricated zero); a corrupt staking total is the error. The `staked`
    /// figure is the engine's reviewed sum of the two bonded legs, which stay
    /// distinct on [`Self::staking_view`].
    ///
    /// Small synchronous file I/O on the staking leg, hence
    /// [`off_the_worker`]. A wallet that closed during the read is the
    /// session ended (`WALLET_SESSION_ENDED`), not a corrupt total.
    ///
    /// Read under the guard the tip gate's pass was checked with
    /// ([`crate::at_tip::OpenAtTip::read`]).
    pub(crate) fn balance_view(engine: &Engine<SoloSigner>) -> Result<BalanceView, GatedError> {
        off_the_worker(engine.stake().balance_view()).map_err(balance_refusal)
    }

    /// WI-RPC-1 staking read: staked-balance breakdown + unspent staked
    /// outputs, projected from [`StakeFacade::staking_read_view`] — the one
    /// authoritative aggregation over the sealed pscan / pending-post
    /// records (never the `bonded_slots` hint).
    ///
    /// Mirrors `shekyl-wallet-rpc`'s `read_view_under_guard`: hold the engine
    /// read guard, run the sealed-file opens through [`off_the_worker`]
    /// (envelope KDF + AEAD + postcard decode are synchronous work the tokio
    /// worker must not absorb), and **fail closed** — a corrupt or
    /// version-mismatched seal is an error, never an empty view, so a staker
    /// is never shown "nothing staked" over a bad seal. A wallet that closed
    /// during the read is the session ended (`WALLET_SESSION_ENDED`).
    ///
    /// Projection to the wire DTO lives in [`crate::staking_view`] — this
    /// method is open-guard + core call only.
    ///
    /// Read under the guard the tip gate's pass was checked with
    /// ([`crate::at_tip::OpenAtTip::read`]).
    pub(crate) fn staking_view(engine: &Engine<SoloSigner>) -> Result<StakingView, GatedError> {
        let view = off_the_worker(engine.stake().staking_read_view()).map_err(staking_refusal)?;
        Ok(StakingView::from(view))
    }

    /// Project receive ledger + send journal into a transaction list.
    ///
    /// See [`transfer_history`] for the PR-SJ-2 projection rules. Core reads
    /// the transfers, the send journal and the spend locks in one step, so
    /// they agree with each other. Read under the guard the tip gate's pass
    /// was checked with ([`crate::at_tip::OpenAtTip::read`]).
    pub(crate) async fn list_transfers(
        engine: &Engine<SoloSigner>,
    ) -> Result<Vec<TransferRow>, GatedError> {
        let records = engine.transfer_records().await.map_err(GatedError::ended)?;
        let incoming = records
            .transfers
            .iter()
            .map(|row| IncomingFact::from_received(row, &records.spend_locks));
        Ok(transfer_history::merge_transfer_history(
            incoming,
            &records.sends,
        )?)
    }
}

/// Run an engine read that opens sealed files inline, off the tokio worker:
/// [`tokio::task::block_in_place`] around the read, so the decrypt cannot
/// stall the worker. The read's question to the ledger owner is answered on
/// the owner's own thread meanwhile. Tauri's runtime is multi-threaded, so
/// `block_in_place` never meets its `current_thread` panic. The same helper
/// as the wallet RPC's `off_the_worker`.
fn off_the_worker<T>(read: impl std::future::Future<Output = T>) -> T {
    let runtime = tokio::runtime::Handle::current();
    tokio::task::block_in_place(|| runtime.block_on(read))
}

/// Why the balance could not be read, for the page: a wallet that closed
/// during the read is the session ended (`WALLET_SESSION_ENDED`); a corrupt
/// staking total is its own sentence.
fn balance_refusal(e: BalanceViewError) -> GatedError {
    match e {
        BalanceViewError::LedgerStopped(stopped) => GatedError::ended(stopped),
        other => other.to_string().into(),
    }
}

/// Why the staking view could not be read, for the page: a wallet that
/// closed during the read is the session ended (`WALLET_SESSION_ENDED`);
/// staking records the open could not load are the contract's
/// `STAKE_RECORDS_UNLOADED`, as the wallet RPC answers it, whose fault
/// detail can name a file and so stays in the log; a bad seal is its own
/// sentence, never an empty view.
///
/// Every variant is named: a cause core adds fails this build rather than
/// reaching the page as its raw text.
fn staking_refusal(e: StakingReadError) -> GatedError {
    match e {
        StakingReadError::LedgerStopped(stopped) => GatedError::ended(stopped),
        StakingReadError::RecordsNotLoaded(fault) => GatedError::from_rpc(fault.into()),
        other @ (StakingReadError::File(_)
        | StakingReadError::Codec(_)
        | StakingReadError::Overflow
        | StakingReadError::InvalidHoldings) => format!("staking view: {other}").into(),
    }
}

/// Archival staker status (GUI-PR3).
#[derive(Debug, Clone)]
pub struct StakerStatus {
    pub staking_enabled: bool,
    pub has_stake_engine: bool,
    pub bonded_slot_count: u32,
    pub has_pscan: bool,
}

/// Why [`EngineSession::stake`] did not stake.
///
/// A local check is a sentence and nothing else. An engine refusal stays
/// [`StakeError`], so the command can send the contract's code and data
/// instead of folding them into the sentence.
#[derive(Debug)]
pub(crate) enum StakeFault {
    /// The session's own check. No contract code.
    Local(String),
    /// The engine refused, still the engine's error.
    Refused(StakeError),
    /// The wallet closed while the stake read its staking record: the
    /// session ended (`WALLET_SESSION_ENDED`), as the wallet RPC says it.
    Ended(LedgerStopped),
}

impl From<String> for StakeFault {
    fn from(text: String) -> Self {
        Self::Local(text)
    }
}

impl From<&str> for StakeFault {
    fn from(text: &str) -> Self {
        Self::Local(text.to_owned())
    }
}

/// Why the open wallet's password check did not pass.
#[derive(Debug, PartialEq, Eq)]
enum PasswordRefused {
    /// No wallet was open to check against.
    NotOpen,
    /// The password does not open the wallet.
    Wrong,
    /// The check itself could not run; the password was neither accepted
    /// nor refused.
    Unchecked(String),
}

impl PasswordRefused {
    /// The stake's words for the refusal.
    fn to_stake_error(&self) -> String {
        match self {
            Self::NotOpen => "No wallet is open".to_owned(),
            Self::Wrong => "incorrect password".to_owned(),
            Self::Unchecked(why) => format!("password verification failed: {why}"),
        }
    }

    /// The open's refusal, with its kind: a wrong password is the same
    /// refusal an open of a closed wallet gives.
    fn to_open_refusal(&self) -> OpenRefusal {
        match self {
            Self::Wrong => OpenRefusal::wrong_password(),
            other => OpenRefusal::other(other.to_stake_error()),
        }
    }
}

impl Default for EngineSession {
    fn default() -> Self {
        Self::new()
    }
}

/// Base path `{wallet_dir}/{name}.wallet` for Engine file envelope.
pub fn engine_wallet_base(wallet_dir: &Path, name: &str) -> PathBuf {
    wallet_dir.join(format!("{name}.wallet"))
}

/// True if an Engine wallet keys file exists for `name`.
pub fn engine_wallet_exists(wallet_dir: &Path, name: &str) -> bool {
    keys_path_from(&engine_wallet_base(wallet_dir, name)).exists()
}

pub(crate) fn map_network(n: NetworkType) -> Network {
    n.network()
}

/// A new wallet's name is already a wallet's in this folder. It says what to
/// do, and that the wallet already there is safe: a person restoring a wallet
/// this build cannot read meets this under the old wallet's name.
pub(crate) const WALLET_NAME_TAKEN: &str = "A wallet with this name is already in \
this folder. Choose a different name; the wallet already there is not changed.";

/// Path for a wallet that does not exist yet, and the directory that holds it.
fn reserve_new_wallet(wallet_dir: &Path, name: &str) -> Result<PathBuf, String> {
    let base = engine_wallet_base(wallet_dir, name);
    if keys_path_from(&base).exists() {
        return Err(WALLET_NAME_TAKEN.into());
    }
    std::fs::create_dir_all(wallet_dir)
        .map_err(|e| format!("Failed to create wallet directory: {e}"))?;
    Ok(base)
}

fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Owned inputs to [`EngineSession::install_full`].
///
/// `Engine::create` takes the daemon by value and borrows the seed, the
/// path, and the password. Owning them here keeps that borrow inside one
/// function, with no lifetime threaded through the async calls above it.
struct FullWalletInstall {
    name: String,
    base: PathBuf,
    password: Zeroizing<Vec<u8>>,
    network: Network,
    daemon_node: EngineNode,
    daemon: DaemonClient,
    creation_timestamp: u64,
    restore_height: u32,
    seed: WalletSeed,
}

/// How `open` found the ledger. Decides whether the contract's
/// `WalletHandle.restore_height_hint` is present.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenedLedger {
    /// The state file decoded. The hint is omitted even when the keys file stores one.
    Loaded,
    /// The state file was missing. `from_height` is the keys-file hint, widened.
    /// Zero is still reported: a rebuild from genesis is a rebuild.
    Rebuilt { from_height: u64 },
}

/// Capability and restore-hint presence for a lifecycle call that left a wallet open.
///
/// The hint's presence is the contract's, matching wallet-rpc: omitted on create,
/// omitted when a restore starts at genesis, omitted on a cache-hit open, and
/// present for a higher restore floor or a ledger rebuild.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WalletFacts {
    pub capability: Capability,
    pub restore_height_hint: Option<u64>,
}

impl WalletFacts {
    /// A fresh wallet. The contract omits the hint.
    pub fn created(capability: Capability) -> Self {
        Self {
            capability,
            restore_height_hint: None,
        }
    }

    /// A restore. Genesis (`0`) omits the hint; every higher floor is reported.
    pub fn restored(capability: Capability, height: u32) -> Self {
        Self {
            capability,
            restore_height_hint: (height > 0).then_some(u64::from(height)),
        }
    }

    /// An open. The hint is present only when the ledger was rebuilt.
    pub fn opened(capability: Capability, ledger: OpenedLedger) -> Self {
        let restore_height_hint = match ledger {
            OpenedLedger::Loaded => None,
            OpenedLedger::Rebuilt { from_height } => Some(from_height),
        };
        Self {
            capability,
            restore_height_hint,
        }
    }
}

/// Backup plus the facts `create_wallet` puts on the handle. The backup is
/// moved onto the response and not stored on the session.
pub struct CreatedSession {
    pub backup: SeedBackup,
    pub facts: WalletFacts,
    /// The height the new wallet's scan starts at.
    pub restore_height: u32,
}

#[cfg(test)]
mod tests {
    use super::*;
    use shekyl_wallet_contract::error::WalletRpcError;

    /// A wallet that closes while the balance or the staking view is read
    /// says the session ended, with the wallet RPC's code, never a failed
    /// read the person might retry against a closed wallet. A corrupt total
    /// keeps its own sentence and no code. Red edit: map every error through
    /// its text, as these reads did before the ledger owner.
    #[test]
    fn a_read_the_close_stopped_says_the_session_ended() {
        let ended = Some(WalletRpcError::WalletSessionEnded.code().name());
        assert_eq!(balance_refusal(LedgerStopped.into()).code, ended);
        assert_eq!(staking_refusal(LedgerStopped.into()).code, ended);
        assert_eq!(
            GatedError::from(StakeFault::Ended(LedgerStopped)).code,
            ended
        );

        let corrupt = balance_refusal(BalanceViewError::SealedTotals);
        assert_eq!(corrupt.code, None);
        assert!(
            corrupt.message.contains("corrupt staking state"),
            "{}",
            corrupt.message
        );
        let overflow = staking_refusal(StakingReadError::Overflow);
        assert_eq!(overflow.code, None);
        assert!(
            overflow.message.starts_with("staking view: "),
            "{}",
            overflow.message
        );
    }

    /// Staking records the open could not load reach the page as the
    /// contract's `STAKE_RECORDS_UNLOADED`, with the fault's kind as
    /// `data.cause` and the contract's sentence, as the wallet RPC answers
    /// the same read. The fault's detail, which can name a file, is not
    /// shown. No harness in this app opens a wallet whose records failed to
    /// load, so this is asked of the mapper, as the test above is. Red
    /// edit: drop the `RecordsNotLoaded` arm into the seal-fault text.
    #[test]
    fn records_the_open_could_not_load_are_the_contracts_refusal() {
        use shekyl_engine_core::StakeRecordsFault;
        let detail = "/a/folder/the.wallet.pending";
        for (fault, cause) in [
            (StakeRecordsFault::Unreadable(detail.into()), "unreadable"),
            (StakeRecordsFault::Disagree(detail.into()), "conflicting"),
        ] {
            let contract: WalletRpcError = fault.clone().into();
            let refused = staking_refusal(StakingReadError::RecordsNotLoaded(fault));
            assert_eq!(refused.code, Some("STAKE_RECORDS_UNLOADED"), "{cause}");
            assert_eq!(refused.code, Some(contract.code().name()), "{cause}");
            assert_eq!(
                refused.data,
                Some(serde_json::json!({ "cause": cause })),
                "{cause}"
            );
            assert_eq!(refused.message, contract.message(), "{cause}");
            assert!(!refused.message.contains(detail), "{}", refused.message);
        }
    }

    /// Open hands the engine the Tor named at launch, else discovery, and
    /// the account's session directory (`SERVE_TARGET_SOCKET.md` SH-6).
    /// The desktop wallet names no socket directory of its own.
    ///
    /// This bites against [`EngineSession::serving_options`] handing over a
    /// named directory, or a Tor the launcher did not name. It does not
    /// start a host or bind a socket: the engine does that, and a missing
    /// session directory is its refusal.
    /// Red edit: pass `ServeSocketPlace::Named`, or ignore the named Tor.
    #[test]
    fn the_serving_host_takes_the_named_tor_and_the_session_directory() {
        // Every arm reads the options open builds. The place check lives
        // here so one arm cannot forget it.
        let started = |cell: TorFileCell| {
            let options = EngineSession::with_tor_file(cell).serving_options();
            assert_eq!(
                options.socket_place,
                ServeSocketPlace::Session,
                "the desktop wallet names no socket directory of its own"
            );
            // `TorFile` carries no accessor, so the Tor is its debug form:
            // the same escaping on each side, where a raw path against the
            // escaped one never matches a Windows path's backslashes.
            format!("{:?}", options.tor_file)
        };
        let discover = format!("{:?}", TorFile::discover());

        let none = TorFileCell::default();
        name_serving_tor(&none, None);
        assert_eq!(started(none), discover, "no bundled Tor is discovery");

        let refused = TorFileCell::default();
        name_serving_tor(&refused, Some(PathBuf::from("tor")));
        assert!(refused.get().is_none(), "a path core refuses is not stored");
        assert_eq!(started(refused), discover, "a refused path is discovery");

        let bundled = TorFileCell::default();
        let file = std::env::current_exe().expect("the test binary is a file");
        name_serving_tor(&bundled, Some(file.clone()));
        let expected = TorFile::from_option(Some(file)).expect("the test binary is absolute");
        assert_eq!(
            started(bundled),
            format!("{expected:?}"),
            "the named Tor is the bundled file"
        );
    }

    #[test]
    fn engine_wallet_base_appends_wallet_suffix() {
        let p = engine_wallet_base(Path::new("/tmp/wallets"), "Alice");
        assert_eq!(p, PathBuf::from("/tmp/wallets/Alice.wallet"));
    }
}
