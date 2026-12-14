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
use std::sync::{Arc, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::engine_daemon::{make_daemon, EngineNode};
use crate::engine_errors::{map_open_err, map_stake_err, open_refusal, OpenRefusal};
use shekyl_crypto_pq::wallet_envelope::KdfParams;
use shekyl_engine_core::{
    BalanceView, CadenceHandle, Capability, CapabilityInput, Credentials, DaemonClient,
    DrainBalanceReadError, Engine, EngineCreateParams, Network, OpenedEngine, PScanHandle,
    ServingStartError, SoloSigner, StakeFacade, StakePosture, TorFile,
};
use shekyl_engine_file::paths::keys_path_from;
use shekyl_engine_file::SafetyOverrides;
use shekyl_units::AtomicUnits;
use tokio::sync::RwLock;
use tracing::warn;
use zeroize::Zeroizing;

use crate::drain_balance::DrainBalance;
use crate::seed_phrase::{self, SeedBackup, WalletSeed};
use crate::staking_view::StakingView;
use crate::state::NetworkType;
use crate::transfer_history::{self, IncomingFact, TransferRow};

mod catch_up;
mod stake_reopen;

/// Shared Engine handle (same shape as wallet-rpc `SharedEngine`).
pub type SharedEngine = Arc<RwLock<Engine<SoloSigner>>>;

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

/// The open wallet's background tasks, the same pair as wallet-rpc's.
///
/// The cadence driver is core's (`ENGINE_CADENCE_DRIVER.md`): it posts a
/// stopped stake's release once its cooldown ends, carries the serving host,
/// and runs the submit and pending-outcome legs. The persona scan is the
/// staker's. Dropping a handle only cancels its task; [`Self::shutdown`]
/// waits for each to exit, the driver first, so serving is down before the
/// engine is taken back.
#[derive(Default)]
struct OpenTasks {
    cadence: Option<CadenceHandle>,
    pscan: Option<PScanHandle>,
}

impl OpenTasks {
    async fn shutdown(self) {
        if let Some(cadence) = self.cadence {
            cadence.shutdown().await;
        }
        if let Some(pscan) = self.pscan {
            pscan.shutdown().await;
        }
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
    /// Chain scan started when the wallet opened.
    catch_up: catch_up::CatchUp,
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
            catch_up: catch_up::CatchUp::new(),
        }
    }

    /// The shared engine, for work that must not hold the session's outer
    /// mutex across a proof: callers clone this, drop the session lock, and
    /// take the engine's own read guard (the same shape as wallet-rpc).
    pub fn shared_engine(&self) -> Option<SharedEngine> {
        self.engine.clone()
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
    /// not mint words the person never sees.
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
                restore_height: 0,
                seed,
            })
            .await?;
        // The backup goes out once, in the create response. The session
        // keeps no copy. The daemon was asked before the seed was drawn.
        // The scan continues after this returns.
        Ok(CreatedSession {
            backup,
            facts: WalletFacts::created(capability),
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
    /// and before catch-up, so they do not sit in memory through refresh.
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
        let (shared, tasks) = wrap_and_start_tasks(engine, &self.tor_file()).await?;
        self.remember_open(&name, base, network, &daemon_node, shared, tasks);
        // Same as open: the page returns now. Waiting here is the freeze
        // on a long chain, and the window thread cannot close through it.
        self.begin_catch_up().await;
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
        // wallet is already open. Opening it again is that wallet.
        if self.name.as_deref() == Some(name) {
            if let Some(shared) = &self.engine {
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

        let (shared, tasks) = wrap_and_start_tasks(engine, &self.tor_file()).await?;
        self.remember_open(name, base, engine_net, daemon_node, shared, tasks);
        // The page opens now. The scan keeps going, and the header says
        // syncing while the node, or this wallet, is still catching up.
        // Waiting here held the session lock for the whole scan, and the
        // window's close runs on the UI thread and waits for that lock, so
        // the desktop reported the wallet as not responding.
        self.begin_catch_up().await;
        Ok(facts)
    }

    /// Persist and close the open Engine wallet. Returns once the wallet's
    /// stores have closed their files, so the wallet can be reopened at
    /// once (shekyl-core `CURVE_TREE_CLIENT.md` §11).
    pub async fn close(&mut self) -> Result<(), String> {
        // Cancel a catch-up still running and wait until it has released
        // the engine. The wait is the current batch, not the rest of the
        // chain. The window thread does not run this: it hides and returns,
        // and the runtime does the rest (`release_window`).
        self.finish_catch_up().await;
        let Some(shared) = self.engine.take() else {
            self.clear_open();
            return Ok(());
        };
        std::mem::take(&mut self.tasks).shutdown().await;
        let lock = Arc::try_unwrap(shared)
            .map_err(|_| "cannot close: wallet engine still in use by another task".to_string())?;
        let engine = lock.into_inner();
        tokio::task::block_in_place(|| engine.persist_for_close()).map_err(map_open_err)?;
        engine.release().await;
        self.clear_open();
        Ok(())
    }

    /// Archival staker status for the Staking page.
    pub async fn staker_status(&self) -> Result<StakerStatus, String> {
        let shared = self
            .engine
            .as_ref()
            .ok_or_else(|| "No wallet is open".to_string())?;
        let g = shared.read().await;
        let staking = &g.ledger().staking;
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

    /// The contract's `stake { amount, password }` (`SINGLE_STAKE_ENTRY.md`
    /// SV-Q1): optional credentialed intent reopen →
    /// [`StakeFacade::stake`], which funds the cursor persona, plans
    /// its bond and sends the funding. The bond post is sent at its due
    /// block (`state: pending_dispatch`). Posture is always `Market`; the
    /// desktop wallet offers no path to name `SupportCompleteTree`.
    pub async fn stake(
        &mut self,
        password: &str,
        amount: AtomicUnits,
    ) -> Result<StakeOutcome, String> {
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
        self.verify_password(&password_z).await?;

        let slot = {
            let g = shared.read().await;
            if g.capability() != Capability::Full {
                return Err("staking requires a full-capability wallet".into());
            }
            // Always the monotone cursor: a stake funds a new persona, even
            // while an earlier one serves or cools down (SV-Q6).
            let slot = g.ledger().staking.monotone_current_slot_from_record();
            slot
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
        // Core fills the persona body store from the engine's own daemon
        // before it posts (WSS-Q4, RT-W12), through the client the wallet
        // opened with. Its first call is the fee snapshot, before any bond
        // record is written: a peer check latched since refuses it without
        // a dial.
        let outcome = StakeFacade::stake(shared, slot, amount, StakePosture::Market)
            .await
            .map_err(map_stake_err)?;

        Ok(StakeOutcome::from(outcome))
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

    /// The Tor named when the app started, else discovery.
    fn tor_file(&self) -> TorFile {
        self.tor_file
            .get()
            .cloned()
            .unwrap_or_else(TorFile::discover)
    }

    /// Start the catch-up and return. The scan runs on [`Self::catch_up`].
    async fn begin_catch_up(&mut self) {
        self.catch_up.begin(self.engine.clone()).await;
    }

    /// Cancel the catch-up, if one is running, and wait until its task
    /// has released the engine.
    pub(crate) async fn finish_catch_up(&mut self) {
        self.catch_up.finish().await;
    }

    /// The wallet's own scan is still running.
    pub(crate) fn is_catching_up(&self) -> bool {
        self.catch_up.is_running()
    }

    /// The scan finished by refusing the node. The status read then closes
    /// the wallet the same way a lock does.
    pub(crate) async fn catch_up_refused_identity(&mut self) -> bool {
        self.catch_up.refused_identity().await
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
    /// Small synchronous file I/O on the staking leg, hence `block_in_place`.
    pub async fn balance_view(&self) -> Result<BalanceView, String> {
        let shared = self
            .engine
            .as_ref()
            .ok_or_else(|| "No wallet is open".to_string())?;
        let g = shared.read().await;
        tokio::task::block_in_place(|| g.stake().balance_view()).map_err(|e| e.to_string())
    }

    /// F-D2 aggregate drainable-`P` read (DS-PR-3 PR-B; `ARCHIVAL_DRAIN_SEND_FD2.md`
    /// §1 layer 1). Mirrors [`Self::refresh`]'s arc-clone shape: clone the engine
    /// arc and drive the self-arc accessor [`StakeFacade::drain_balance_aggregate`],
    /// which anchors the same send-path reference a real drain proves against.
    ///
    /// Preserves the core two-armed [`DrainBalanceReadError`] split on the
    /// shared wire type [`DrainBalance`] (rule 82): transient `Unanchorable`
    /// → `Syncing` (UI "syncing", never a zero); non-transient `State` →
    /// `Err(String)` (UI "—", never a fabricated zero). A non-staker /
    /// unscanned wallet is an honest `Ready { spendable: 0 }`.
    pub async fn drain_balance(&self) -> Result<DrainBalance, String> {
        let shared = self
            .engine
            .clone()
            .ok_or_else(|| "No wallet is open".to_string())?;
        match StakeFacade::drain_balance_aggregate(shared).await {
            Ok(spendable) => Ok(DrainBalance::Ready {
                spendable: spendable.into(),
            }),
            Err(DrainBalanceReadError::Unanchorable { detail }) => Ok(DrainBalance::Syncing {
                detail: detail.to_string(),
            }),
            Err(DrainBalanceReadError::State { detail }) => Err(format!("drain balance: {detail}")),
        }
    }

    /// WI-RPC-1 staking read: staked-balance breakdown + unspent staked
    /// outputs, projected from [`StakeFacade::staking_read_view`] — the one
    /// authoritative aggregation over the sealed pscan / pending-post
    /// records (never the `bonded_slots` hint).
    ///
    /// Mirrors `shekyl-wallet-rpc`'s `read_view_under_guard`: hold the engine
    /// read guard, run the sealed-file opens through
    /// [`tokio::task::block_in_place`] (envelope KDF + AEAD + postcard decode
    /// are synchronous work the tokio worker must not absorb), and **fail
    /// closed** — a corrupt or version-mismatched seal is an `Err(String)`,
    /// never an empty view, so a staker is never shown "nothing staked" over
    /// a bad seal. The deadlock caveat on the core method (no live
    /// `LedgerReadGuard` across the call) is satisfied here: only the outer
    /// tokio engine lock is held.
    ///
    /// Projection to the wire DTO lives in [`crate::staking_view`] — this
    /// method is open-guard + core call only.
    pub async fn staking_view(&self) -> Result<StakingView, String> {
        let shared = self
            .engine
            .as_ref()
            .ok_or_else(|| "No wallet is open".to_string())?;
        let g = shared.read().await;
        let view = tokio::task::block_in_place(|| g.stake().staking_read_view())
            .map_err(|e| format!("staking view: {e}"))?;
        Ok(StakingView::from(view))
    }

    /// Project receive ledger + send journal into a transaction list.
    ///
    /// See [`transfer_history`] for the PR-SJ-2 projection rules.
    pub async fn list_transfers(&self) -> Result<Vec<TransferRow>, String> {
        let shared = self
            .engine
            .as_ref()
            .ok_or_else(|| "No wallet is open".to_string())?;
        let g = shared.read().await;
        let ledger = g.ledger();
        // PR-SJ-1b: the F14 awaiting-confirmation state is journal-derived on
        // demand (the persisted TransferDetails field was retired); derive the
        // lock map once and thread it through the incoming projection.
        let locks = ledger.spend_locks();
        let incoming = ledger
            .ledger
            .transfers()
            .iter()
            .map(|td| IncomingFact::from_details(td, &locks));
        transfer_history::merge_transfer_history(incoming, &ledger.send_journal.rows)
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

/// The contract's `StakeResult`: the funding was sent and the bond is
/// planned; its post is sent at its due block.
#[derive(Debug, Clone, serde::Serialize)]
pub struct StakeOutcome {
    pub slot: u32,
    /// The funding send's transaction id, hex.
    pub funding_tx: String,
    pub state: &'static str,
}

impl From<shekyl_engine_core::StakeOutcome> for StakeOutcome {
    fn from(o: shekyl_engine_core::StakeOutcome) -> Self {
        Self {
            slot: o.p_slot,
            funding_tx: o.funding_tx.to_string(),
            state: "pending_dispatch",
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
}

/// Wrap the engine with core's cadence driver ([`Engine::into_shared`]),
/// then start a staker's persona scan and serving host, or abort the open.
/// The same choreography as wallet-rpc's `wrap_and_start_tasks`.
///
/// The driver runs for every wallet: it posts a stopped stake's release
/// once its cooldown ends, so without it the collateral stays bonded and
/// `collect_unstaked` finds nothing to collect. The scan reads through the
/// engine's own daemon: a stake is signed when it comes due, and signing
/// fills the shards the bond owes from it (RT-W12). A staker whose scan
/// cannot load, or whose serving host cannot be configured, does not open
/// (fail-closed: holdings not served accrue misses toward a slash). The
/// tasks are shut down and the stores released, so the aborted open can be
/// retried.
async fn wrap_and_start_tasks(
    engine: Engine<SoloSigner>,
    tor_file: &TorFile,
) -> Result<(SharedEngine, OpenTasks), String> {
    let (shared, cadence) = engine.into_shared(tor_file);
    let pscan = match arm_staker_scan(&shared).await {
        Ok(handle) => handle,
        Err(e) => {
            warn!(
                error = %e,
                "staker P-scan failed to start; aborting open (fail-closed)"
            );
            let tasks = OpenTasks {
                cadence: Some(cadence),
                pscan: None,
            };
            release_uninstalled(shared, tasks).await;
            return Err(format!(
                "staker P-scan failed to load; open aborted (fail-closed): {e}"
            ));
        }
    };
    match StakeFacade::start_serving_if_staker(shared.clone(), tor_file).await {
        Ok(Some(handle)) => cadence.adopt_serving(handle),
        // `None`: nothing to serve. `AlreadyRunning`: the driver's first
        // tick started it and parked the handle itself.
        Ok(None) | Err(ServingStartError::AlreadyRunning) => {}
        Err(e) => {
            warn!(
                error = %e,
                "the stake's serving host could not start; aborting open (fail-closed)"
            );
            let tasks = OpenTasks {
                cadence: Some(cadence),
                pscan,
            };
            release_uninstalled(shared, tasks).await;
            return Err(format!(
                "the stake's serving host could not start; open aborted (fail-closed): {e}"
            ));
        }
    }
    let tasks = OpenTasks {
        cadence: Some(cadence),
        pscan,
    };
    Ok((shared, tasks))
}

/// Re-arm the tasks after a close that did not finish. The wallet stays
/// open whatever starts: the cadence driver always does
/// ([`Engine::start_cadence`]), and a scan or serving host that cannot
/// start is logged, the driver's serving leg trying again at the next block.
async fn restart_tasks(shared: &SharedEngine, tor_file: &TorFile) -> OpenTasks {
    let cadence = Engine::start_cadence(shared, tor_file).await;
    let pscan = match arm_staker_scan(shared).await {
        Ok(handle) => handle,
        Err(e) => {
            warn!(error = %e, "failed to re-arm P-scan while restoring open wallet");
            None
        }
    };
    serve_or_leave_it_to_the_driver(shared, &cadence, tor_file).await;
    OpenTasks {
        cadence: Some(cadence),
        pscan,
    }
}

/// Start a staker's serving host where a failure must not close the
/// wallet: the driver's serving leg tries again at the next block.
async fn serve_or_leave_it_to_the_driver(
    shared: &SharedEngine,
    cadence: &CadenceHandle,
    tor_file: &TorFile,
) {
    match StakeFacade::start_serving_if_staker(shared.clone(), tor_file).await {
        Ok(Some(handle)) => cadence.adopt_serving(handle),
        Ok(None) | Err(ServingStartError::AlreadyRunning) => {}
        Err(e) => warn!(
            error = %e,
            "the stake's serving host did not start; the cadence driver tries again at the \
             next block"
        ),
    }
}

/// The session's node, then the staker scan. It signs a stake at its due
/// block from the engine's own daemon (RT-W12).
///
/// `Ok(None)` is a wallet that is not staking. `Err` is the scan's start
/// error. The caller decides whether the wallet stays open. A refusal
/// latched at the node is met by the scan's own calls, without a dial.
async fn arm_staker_scan(shared: &SharedEngine) -> Result<Option<PScanHandle>, String> {
    StakeFacade::start_pscan_if_staker(shared.clone())
        .await
        .map_err(|e| e.to_string())
}

/// The session's node, then the on-demand scan under first-stake intent.
///
/// `Err` is the scan's start error. The caller keeps the wallet open and
/// the next activation retries the scan. A refusal latched at the node is
/// met by the scan's own calls, without a dial.
async fn arm_intent_scan(shared: &SharedEngine) -> Result<PScanHandle, String> {
    Engine::start_pscan(shared.clone())
        .await
        .map_err(|e| e.to_string())
}

/// Release an engine this session is not keeping, after its tasks have
/// exited. Awaited so a later open is not refused as locked.
async fn release_uninstalled(shared: SharedEngine, tasks: OpenTasks) {
    tasks.shutdown().await;
    match Arc::try_unwrap(shared) {
        Ok(lock) => lock.into_inner().release().await,
        Err(still_shared) => {
            warn!("engine still shared after its open was aborted; dropping it without waiting");
            drop(still_shared);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The serving host's Tor is the bundled file when there is one, and
    /// discovery otherwise. A path core refuses names nothing.
    #[test]
    fn the_serving_tor_is_the_bundled_file_or_discovery() {
        let none = TorFileCell::default();
        name_serving_tor(&none, None);
        assert!(none.get().is_none(), "no bundled Tor is discovery");

        let refused = TorFileCell::default();
        name_serving_tor(&refused, Some(PathBuf::from("tor")));
        assert!(refused.get().is_none(), "a relative path names nothing");

        let bundled = TorFileCell::default();
        let file = std::env::current_exe().expect("the test binary is a file");
        name_serving_tor(&bundled, Some(file.clone()));
        let named = format!("{:?}", bundled.get().expect("the bundled file is named"));
        assert!(
            named.contains(&*file.to_string_lossy()),
            "the named Tor is the bundled file: {named}"
        );
    }

    #[test]
    fn engine_wallet_base_appends_wallet_suffix() {
        let p = engine_wallet_base(Path::new("/tmp/wallets"), "Alice");
        assert_eq!(p, PathBuf::from("/tmp/wallets/Alice.wallet"));
    }
}
