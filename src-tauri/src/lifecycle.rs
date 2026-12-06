// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Wallet lifecycle — `create_wallet`, `open_wallet`, `close_wallet`,
//! `restore_wallet` — under the wallet contract's names and result shapes.
//! A feature module (rule 227) over `EngineSession`, which does the opening.
//!
//! Every call that leaves a wallet open returns the contract's
//! `WalletHandle` and nothing else: the address is read from
//! `get_primary_address`, its one source. `restore_height_hint` follows
//! wallet-rpc — omitted on create, on a restore from genesis, and on a
//! cache-hit open; present for a higher restore floor and for an open that
//! rebuilt the ledger (`OpenedEngine::Restored`, including a zero floor).
//! `create_wallet` adds the backup exactly once — `mnemonic`, the seed's 24
//! BIP-39 words, on every network — and the session keeps no copy of it.

use std::sync::Arc;

use serde::Serialize;
use shekyl_engine_core::Capability;
use tauri::State;
use zeroize::Zeroizing;

use crate::daemon_manager::DaemonManager;
use crate::engine_daemon::EngineNode;
use crate::engine_errors::OpenRefusal;
use crate::engine_session;
use crate::seed_phrase;
use crate::state::{AppState, NetworkType};
use crate::validate;
use crate::wallet_name;

/// The contract's `WalletHandle`: returned by every lifecycle call that
/// leaves a wallet open. Informational, not a bearer token.
#[derive(Debug, Clone, Serialize)]
pub struct WalletHandle {
    /// Wallet file stem within the wallet directory.
    pub name: String,
    /// `CapabilityMode` — the envelope's own capability, never inferred.
    pub capability: &'static str,
    /// `MAINNET | TESTNET | STAGENET`.
    pub network: &'static str,
    /// Present when a restore used a floor above genesis, or when open rebuilt
    /// the ledger. Omitted on create, on a genesis restore, and on a cache-hit open.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restore_height_hint: Option<u64>,
}

/// `open_wallet` / `restore_wallet`: the contract's `OpenWalletResult` /
/// `RestoreWalletResult`. No address here — `get_primary_address` is the
/// one source for it.
#[derive(Debug, Serialize)]
pub struct OpenedWallet {
    pub wallet: WalletHandle,
}

/// `create_wallet`: the contract's `CreateWalletResult`. Backup material is
/// returned exactly once: `mnemonic`, the seed's 24 BIP-39 words, the same
/// encoding on every network.
#[derive(Debug, Serialize)]
pub struct CreatedWallet {
    pub wallet: WalletHandle,
    pub mnemonic: String,
}

/// The contract's spellings for a handle.
pub mod contract {
    pub const CAPABILITY_FULL: &str = "FULL";
    pub const NETWORK_MAINNET: &str = "MAINNET";
    pub const NETWORK_TESTNET: &str = "TESTNET";
    pub const NETWORK_STAGENET: &str = "STAGENET";
}

fn network_str(network: NetworkType) -> &'static str {
    match network {
        NetworkType::Mainnet => contract::NETWORK_MAINNET,
        NetworkType::Testnet => contract::NETWORK_TESTNET,
        NetworkType::Stagenet => contract::NETWORK_STAGENET,
    }
}

fn capability_str(capability: Capability) -> &'static str {
    match capability {
        Capability::Full => contract::CAPABILITY_FULL,
    }
}

/// The handle for a wallet the session just opened. Infallible: the facts
/// were taken from the engine before it was published as open.
fn wallet_handle(
    name: String,
    network: NetworkType,
    facts: &engine_session::WalletFacts,
) -> WalletHandle {
    WalletHandle {
        name,
        capability: capability_str(facts.capability),
        network: network_str(network),
        restore_height_hint: facts.restore_height_hint,
    }
}

/// `restore_wallet`'s floor, as the keys file stores it (`u32`).
///
/// Omitted and `0` both scan from genesis. A height above `u32::MAX` is
/// refused, matching wallet-rpc, so the file never stores a truncated floor.
fn restore_floor(restore_height: Option<u64>) -> Result<u32, String> {
    match restore_height {
        None => Ok(0),
        Some(height) => u32::try_from(height).map_err(|_| {
            "Restore height is outside the range the wallet file can store".to_owned()
        }),
    }
}

#[tauri::command]
pub async fn create_wallet(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    name: String,
    password: String,
) -> Result<CreatedWallet, String> {
    // Sanitize first (collapses whitespace, replaces spaces with '_') so
    // the on-disk name is filesystem-friendly regardless of what the
    // user typed.
    let sanitized = wallet_name::sanitize(&name);
    validate::validate_wallet_name(&sanitized)?;
    validate::validate_password(&password)?;

    // The session guard: the network, its wallet directory and the node are
    // read inside it, the directory from the same read of the network.
    let mut eng = state.engine.lock().await;
    let network = state.network().await;
    let wallet_dir = state.wallet_dir_on(network).await?;
    wallet_name::ensure_dir_exists(&wallet_dir)?;
    let daemon = EngineNode::of(&state, &node).await;
    let created = eng
        .create(&wallet_dir, &sanitized, &password, network, &daemon)
        .await?;
    publish_open(&state, &node, &eng, &sanitized).await;
    let wallet = wallet_handle(sanitized, network, &created.facts);
    Ok(CreatedWallet {
        wallet,
        mnemonic: created.backup.into_mnemonic(),
    })
}

#[tauri::command]
pub async fn open_wallet(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    filename: String,
    password: String,
) -> Result<OpenedWallet, OpenRefusal> {
    open_wallet_in(&state, &node, filename, password).await
}

/// A wallet was opened: the state says so, and the node's manager is told
/// its address, which a running miner is moved to beside the open and
/// never inside it (Rick, 2026-11-17; `DaemonManager::wallet_is`). Called
/// inside the session guard, which `eng` is, so the manager hears of opens
/// and closes in the order they happened: an open told late would move
/// the miner back to a wallet since closed.
async fn publish_open(
    state: &AppState,
    node: &Arc<DaemonManager>,
    eng: &engine_session::EngineSession,
    name: &str,
) {
    *state.wallet_open.write().await = true;
    *state.wallet_name.write().await = Some(name.to_owned());
    if let Ok(address) = eng.primary_address().await {
        node.wallet_is(Some(address)).await;
    }
}

/// `open_wallet`'s body, on the state and the node's manager, so a test
/// can drive it.
pub(crate) async fn open_wallet_in(
    state: &AppState,
    node: &Arc<DaemonManager>,
    filename: String,
    password: String,
) -> Result<OpenedWallet, OpenRefusal> {
    validate::validate_password(&password)?;

    let sanitized = wallet_name::sanitize(&filename);
    validate::validate_wallet_name(&sanitized)?;

    // The session guard: the network, its wallet directory and the node are
    // read inside it, the directory from the same read of the network.
    let mut eng = state.engine.lock().await;
    let network = state.network().await;
    // A directory not made yet holds no wallet; an open makes none.
    let wallet_dir = state.wallet_dir_on(network).await?;

    if !engine_session::engine_wallet_exists(&wallet_dir, &sanitized) {
        return Err(format!(
            "no wallet found for '{sanitized}' (expected {sanitized}.wallet.keys)"
        )
        .into());
    }

    let daemon = EngineNode::of(state, node).await;
    let facts = eng
        .open(&wallet_dir, &sanitized, &password, network, &daemon)
        .await?;
    publish_open(state, node, &eng, &sanitized).await;
    Ok(OpenedWallet {
        wallet: wallet_handle(sanitized, network, &facts),
    })
}

#[tauri::command]
pub async fn close_wallet(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
) -> Result<bool, String> {
    close_wallet_in(&state, &node).await
}

/// `close_wallet`'s body, on the state and the node's manager, so a test
/// can drive it.
pub(crate) async fn close_wallet_in(
    state: &AppState,
    node: &Arc<DaemonManager>,
) -> Result<bool, String> {
    // The session guard, held until the manager has been told.
    let mut eng = state.engine.lock().await;
    let close_result = if eng.is_open() {
        eng.close().await
    } else {
        Ok(())
    };
    // Clear the open flags even if close errored, so the UI reflects the
    // teardown; the close error is then surfaced rather than swallowed.
    *state.wallet_open.write().await = false;
    *state.wallet_name.write().await = None;
    // No wallet is open for a running miner to be moved to.
    node.wallet_is(None).await;
    drop(eng);
    close_result?;
    Ok(true)
}

/// The contract's `restore_wallet`. `mnemonic` is the 24 BIP-39 words.
/// [`seed_phrase::seed_from_phrase`] decodes them before any directory or
/// daemon work; the session installs the resulting seed.
#[tauri::command]
pub async fn restore_wallet(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    name: String,
    password: String,
    mnemonic: String,
    restore_height: Option<u64>,
) -> Result<OpenedWallet, String> {
    // The words are key material: into `Zeroizing` before any other work,
    // and dropped as soon as they are a seed.
    let mnemonic = Zeroizing::new(mnemonic);
    let sanitized = wallet_name::sanitize(&name);
    validate::validate_wallet_name(&sanitized)?;
    let seed = seed_phrase::seed_from_phrase(mnemonic.as_str())?;
    drop(mnemonic);
    validate::validate_password(&password)?;

    let height = restore_floor(restore_height)?;

    // The session guard: the network, its wallet directory and the node are
    // read inside it, the directory from the same read of the network.
    let mut eng = state.engine.lock().await;
    let network = state.network().await;
    let wallet_dir = state.wallet_dir_on(network).await?;
    wallet_name::ensure_dir_exists(&wallet_dir)?;
    let daemon = EngineNode::of(&state, &node).await;
    let facts = eng
        .restore_from_seed(
            &wallet_dir,
            &sanitized,
            seed,
            &password,
            height,
            network,
            &daemon,
        )
        .await?;
    publish_open(&state, &node, &eng, &sanitized).await;
    Ok(OpenedWallet {
        wallet: wallet_handle(sanitized, network, &facts),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn handle_from(facts: engine_session::WalletFacts) -> WalletHandle {
        wallet_handle("alice".into(), NetworkType::Testnet, &facts)
    }

    #[test]
    fn handle_spells_the_contract_and_reports_the_hint_only_when_wallet_rpc_does() {
        use engine_session::{OpenedLedger, WalletFacts};

        let created =
            serde_json::to_value(handle_from(WalletFacts::created(Capability::Full))).unwrap();
        assert_eq!(
            created,
            serde_json::json!({ "name": "alice", "capability": "FULL", "network": "TESTNET" })
        );
        assert!(created.get("restore_height_hint").is_none());

        let genesis =
            serde_json::to_value(handle_from(WalletFacts::restored(Capability::Full, 0))).unwrap();
        assert!(genesis.get("restore_height_hint").is_none());
        let restored =
            serde_json::to_value(handle_from(WalletFacts::restored(Capability::Full, 1200)))
                .unwrap();
        assert_eq!(restored["restore_height_hint"], 1200);

        // A later unlock of that same wallet loaded the state file: the hint
        // is omitted, even though the keys file still stores 1200.
        let loaded = serde_json::to_value(handle_from(WalletFacts::opened(
            Capability::Full,
            OpenedLedger::Loaded,
        )))
        .unwrap();
        assert!(loaded.get("restore_height_hint").is_none());

        // Rebuilding after the state file is lost reports the floor, including zero.
        let rebuilt_genesis = serde_json::to_value(handle_from(WalletFacts::opened(
            Capability::Full,
            OpenedLedger::Rebuilt { from_height: 0 },
        )))
        .unwrap();
        assert_eq!(rebuilt_genesis["restore_height_hint"], 0);
        let rebuilt = serde_json::to_value(handle_from(WalletFacts::opened(
            Capability::Full,
            OpenedLedger::Rebuilt { from_height: 1200 },
        )))
        .unwrap();
        assert_eq!(rebuilt["restore_height_hint"], 1200);

        assert_eq!(network_str(NetworkType::Mainnet), "MAINNET");
        assert_eq!(network_str(NetworkType::Stagenet), "STAGENET");
    }

    #[test]
    fn restore_floor_rejects_a_height_the_keys_file_cannot_store() {
        assert_eq!(restore_floor(None).unwrap(), 0);
        assert_eq!(restore_floor(Some(0)).unwrap(), 0);
        assert_eq!(restore_floor(Some(1200)).unwrap(), 1200);
        assert!(restore_floor(Some(u64::from(u32::MAX) + 1)).is_err());
    }

    #[test]
    fn created_wallet_carries_the_24_words_on_every_network() {
        let facts = engine_session::WalletFacts::created(Capability::Full);
        let words = "word ".repeat(24).trim().to_owned();
        for network in [
            NetworkType::Mainnet,
            NetworkType::Testnet,
            NetworkType::Stagenet,
        ] {
            let created = serde_json::to_value(CreatedWallet {
                wallet: wallet_handle("alice".into(), network, &facts),
                mnemonic: words.clone(),
            })
            .unwrap();
            assert_eq!(created["mnemonic"], words.as_str(), "{network:?}");
            assert_eq!(created["wallet"]["network"], network_str(network));
            assert!(
                created.get("raw_seed_hex").is_none(),
                "no hex backup on any network ({network:?})"
            );
        }
        let wallet = handle_from(facts);
        let opened = serde_json::to_value(OpenedWallet { wallet }).unwrap();
        assert_eq!(opened["wallet"]["name"], "alice");
        assert!(
            opened.get("address").is_none(),
            "the address has one source: get_primary_address"
        );
    }

    /// A directory removed when the test ends, passed or not.
    struct ScratchDir(std::path::PathBuf);

    impl Drop for ScratchDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// A wallet file made by the alpha.11 release (`tests/fixtures/alpha11-wallet`),
    /// opened through the command's own body. It is refused as an earlier
    /// release's file, with the sentence and not a code, and nothing opens.
    /// The daemon is unreachable on purpose: an outage lets open go on to
    /// the file, so the verdict is the file's.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_earlier_releases_wallet_is_refused_in_words_that_point_to_a_new_wallet() {
        let fixture =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/alpha11-wallet");
        let dir = ScratchDir(std::env::temp_dir().join(format!(
            "shekyl-gui-alpha11-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        )));
        std::fs::create_dir_all(&dir.0).unwrap();
        for f in ["alpha11.wallet", "alpha11.wallet.keys"] {
            std::fs::copy(fixture.join(f), dir.0.join(f)).unwrap();
        }
        // The fixture carries its own password (see its README).
        let password = std::fs::read_to_string(fixture.join("password")).unwrap();

        let state = AppState::new();
        *state.wallet_dir.write().await = Some(dir.0.clone());
        state
            .point(
                NetworkType::Testnet,
                Some(crate::remote_node::offline_for_test(
                    &crate::account_root::AccountRoot::Ready(dir.0.join("root")),
                    shekyl_engine_core::Network::Testnet,
                )),
            )
            .await;

        let node = DaemonManager::new(
            Ok(dir.0.join("settings")),
            crate::daemon_manager::LaunchEnv::default(),
        );
        let refused = open_wallet_in(&state, &node, "alpha11".into(), password)
            .await
            .expect_err("an alpha.11 wallet file does not open");

        assert_eq!(refused, OpenRefusal::earlier_release());
        let wire = serde_json::to_value(&refused).unwrap();
        assert_eq!(wire["kind"], "earlier_release");
        assert!(!wire["message"]
            .as_str()
            .unwrap()
            .contains(dir.0.to_str().unwrap()));
        assert!(!*state.wallet_open.read().await);
        assert!(state.wallet_name.read().await.is_none());
    }

    /// A scratch directory, the state on testnet pointed at a node on
    /// another computer that nothing answers for (an outage lets a wallet be
    /// made and opened), its account root in the scratch directory, and a
    /// node's manager that starts nothing.
    async fn offline(what: &str) -> (ScratchDir, AppState, Arc<DaemonManager>) {
        let dir = ScratchDir(std::env::temp_dir().join(format!(
            "shekyl-gui-{what}-{}-{}",
            std::process::id(),
            engine_session::test_password()
        )));
        std::fs::create_dir_all(&dir.0).unwrap();
        // Its own settings file: a change of network or node is kept
        // there, never in the settings of the account the tests run under.
        let root = crate::account_root::AccountRoot::Ready(dir.0.join("root"));
        let remote =
            crate::remote_node::offline_for_test(&root, shekyl_engine_core::Network::Testnet);
        let state = AppState::on(
            NetworkType::Testnet,
            crate::gui_config::Store::at(dir.0.join("gui-config.json")),
            root,
        );
        *state.wallet_dir.write().await = Some(dir.0.clone());
        state.point(NetworkType::Testnet, Some(remote)).await;
        // Its own "this computer", so a change of network here never
        // dials the account's.
        let env = crate::daemon_manager::LaunchEnv {
            socket_dir: cfg!(unix).then(|| dir.0.join("s")),
            instance: cfg!(windows).then(|| format!("t{}", std::process::id() % 60_000)),
            ..Default::default()
        };
        let node = DaemonManager::new(Ok(dir.0.join("settings")), env);
        (dir, state, node)
    }

    /// **The node's manager hears of an open and of a close, inside the
    /// session guard.** A wallet is made, closed, and opened through the
    /// command's body: the manager then holds its address, which a running
    /// miner is moved to; after the close it holds none. Red edits: drop
    /// `node.wallet_is` from `publish_open` (the manager never hears of the
    /// open); drop it from `close_wallet_in` (a closed wallet stays the one
    /// a miner is moved to).
    #[tokio::test(flavor = "multi_thread")]
    async fn the_node_s_manager_hears_of_an_open_and_of_a_close() {
        let (_dir, state, node) = offline("session").await;
        let password = engine_session::test_password();
        let address = {
            let mut eng = state.engine.lock().await;
            let daemon = EngineNode::of(&state, &node).await;
            let wallet_dir = state.wallet_dir().await.unwrap();
            eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
                .await
                .expect("a wallet made offline");
            let address = eng.primary_address().await.expect("its address");
            eng.close().await.expect("it closes");
            address
        };
        assert_eq!(node.open_wallet().await, None);

        open_wallet_in(&state, &node, "w".into(), password)
            .await
            .expect("the wallet opens");
        assert!(*state.wallet_open.read().await);
        assert_eq!(node.open_wallet().await, Some(address));

        assert!(close_wallet_in(&state, &node).await.expect("it closes"));
        assert!(!*state.wallet_open.read().await);
        assert_eq!(node.open_wallet().await, None);
    }

    /// **An open reads its network and that network's folder in one go.**
    /// A wallet made in testnet's folder is opened while the state is on
    /// mainnet, and the network is switched to testnet while the open waits
    /// for the session guard: the open reads the network and its folder
    /// inside the guard, from the same read, and finds the wallet. Red edit:
    /// resolve the folder before taking the guard (the old order), and the
    /// open looks in mainnet's folder and finds nothing.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_open_reads_its_folder_with_its_network_inside_the_guard() {
        let (dir, _, node) = offline("guard").await;
        let root = dir.0.join("root");
        let state = AppState::on(
            NetworkType::Testnet,
            crate::gui_config::Store::none(),
            crate::account_root::AccountRoot::Ready(root.clone()),
        );
        let remote =
            crate::remote_node::offline_for_test(&state.root, shekyl_engine_core::Network::Testnet);
        state
            .point(NetworkType::Testnet, Some(remote.clone()))
            .await;
        let password = engine_session::test_password();
        {
            let mut eng = state.engine.lock().await;
            let daemon = EngineNode::of(&state, &node).await;
            let testnet = state.wallet_dir_on(NetworkType::Testnet).await.unwrap();
            wallet_name::ensure_dir_exists(&testnet).unwrap();
            eng.create(&testnet, "w", &password, NetworkType::Testnet, &daemon)
                .await
                .expect("a wallet made offline");
            eng.close().await.expect("it closes");
        }
        // Mainnet names no node of its own: the testnet node's bundle and
        // key are testnet's.
        state.point(NetworkType::Mainnet, None).await;

        let guard = state.engine.lock().await;
        let st = &state;
        let switch = async move {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            st.point(NetworkType::Testnet, Some(remote)).await;
            drop(guard);
        };
        let (opened, ()) =
            tokio::join!(open_wallet_in(&state, &node, "w".into(), password), switch);
        opened.expect("the open finds the wallet in the folder of the network it reads");
        assert!(close_wallet_in(&state, &node).await.expect("it closes"));
    }

    /// **An open makes no wallet folder.** A network whose folder was never
    /// made holds no wallet: the open says so and leaves no empty
    /// `wallets/<network>` behind, as a start and a switch make none (only a
    /// create or restore makes one). Red edit: make the folder before the
    /// open looks (the old `ensure_dir_exists`), and the folder is left.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_open_makes_no_wallet_folder() {
        let (dir, _, node) = offline("nofolder").await;
        let root = dir.0.join("root");
        std::fs::create_dir_all(&root).unwrap();
        let state = AppState::on(
            NetworkType::Testnet,
            crate::gui_config::Store::none(),
            crate::account_root::AccountRoot::Ready(root.clone()),
        );
        let folder = state.wallet_dir().await.unwrap();
        let refused = open_wallet_in(&state, &node, "w".into(), engine_session::test_password())
            .await
            .expect_err("no wallet in a folder never made");
        assert!(
            serde_json::to_value(&refused).unwrap()["message"]
                .as_str()
                .unwrap()
                .contains("no wallet found"),
            "{refused:?}"
        );
        assert!(!folder.exists(), "{} was made", folder.display());
    }

    /// **A restore under a name in use says what to do and changes nothing;
    /// the same words under another name are the same wallet.** This is the
    /// way back from a file this build cannot read, whose name is still
    /// taken. Red edit: in `reserve_new_wallet`, return the old bare "Wallet
    /// file already exists".
    #[tokio::test(flavor = "multi_thread")]
    async fn a_restore_under_a_name_in_use_says_what_to_do_and_changes_nothing() {
        let (dir, state, node) = offline("restore-name").await;
        let password = engine_session::test_password();
        let wallet_dir = state.wallet_dir().await.unwrap();
        let daemon = EngineNode::of(&state, &node).await;
        let mut eng = state.engine.lock().await;
        let created = eng
            .create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
            .await
            .expect("a wallet made offline");
        let address = eng.primary_address().await.expect("its address");
        let words = Zeroizing::new(created.backup.into_mnemonic());
        eng.close().await.expect("it closes");

        let keys = dir.0.join("w.wallet.keys");
        let before = std::fs::read(&keys).unwrap();
        let refused = eng
            .restore_from_seed(
                &wallet_dir,
                "w",
                seed_phrase::seed_from_phrase(words.as_str()).unwrap(),
                &password,
                0,
                NetworkType::Testnet,
                &daemon,
            )
            .await
            .map(drop)
            .expect_err("the name is taken");
        assert_eq!(refused, engine_session::WALLET_NAME_TAKEN);
        assert_eq!(std::fs::read(&keys).unwrap(), before, "the wallet there");

        eng.restore_from_seed(
            &wallet_dir,
            "w2",
            seed_phrase::seed_from_phrase(words.as_str()).unwrap(),
            &password,
            0,
            NetworkType::Testnet,
            &daemon,
        )
        .await
        .expect("the same words under another name");
        assert_eq!(eng.primary_address().await.expect("its address"), address);
        eng.close().await.expect("it closes");
    }

    /// **With a wallet open, the node it uses does not change under it.**
    /// The open wallet's engine keeps the node it was opened on, so a
    /// change of node is refused in words until the wallet is closed;
    /// saving the node already in use changes nothing and is accepted; a
    /// change of network is refused as before. The connection names the
    /// network, and the node is kept in the settings file for the next
    /// launch. Red edit: in `point_at`, drop the open-wallet check (the node
    /// changes while the engine reads the old one).
    #[tokio::test(flavor = "multi_thread")]
    async fn with_a_wallet_open_the_node_it_uses_does_not_change() {
        use crate::daemon_connection::{point_at, NODE_CHANGE_WAITS_FOR_CLOSE};
        use crate::remote_node::{offline_input, RemoteInput};
        let (dir, state, node) = offline("target").await;
        let password = engine_session::test_password();
        {
            let mut eng = state.engine.lock().await;
            let daemon = EngineNode::of(&state, &node).await;
            let wallet_dir = state.wallet_dir().await.unwrap();
            eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
                .await
                .expect("a wallet made offline");
        }
        let opened_on = state.remote().await;

        let other = RemoteInput {
            endpoint: "127.0.0.1:2".to_owned(),
            socks: None,
        };
        let refused = point_at(&state, &node, NetworkType::Testnet, Some(other.clone()))
            .await
            .expect_err("a change of node under an open wallet");
        assert_eq!(refused, NODE_CHANGE_WAITS_FOR_CLOSE);
        let refused = point_at(&state, &node, NetworkType::Testnet, None)
            .await
            .expect_err("this computer's node is a change too");
        assert_eq!(refused, NODE_CHANGE_WAITS_FOR_CLOSE);
        assert_eq!(state.remote().await, opened_on);

        let same = point_at(&state, &node, NetworkType::Testnet, Some(offline_input()))
            .await
            .expect("the node already in use");
        assert_eq!(same.remote, Some(offline_input()));
        assert_eq!(same.network, "testnet");

        let refused = point_at(&state, &node, NetworkType::Stagenet, Some(offline_input()))
            .await
            .expect_err("another network under an open wallet");
        assert!(refused.contains("Close it before switching"), "{refused}");
        assert_eq!(state.network().await, NetworkType::Testnet);

        close_wallet_in(&state, &node).await.expect("it closes");
        let applied = point_at(&state, &node, NetworkType::Testnet, Some(other.clone()))
            .await
            .expect("with no wallet open the node changes");
        assert_eq!(applied.remote, Some(other.clone()));
        assert_eq!(state.remote().await.map(|n| n.input), Some(other.clone()));
        // The network and the node are kept in the state's own settings file.
        let kept = state.settings.load();
        assert_eq!(kept.startup_network(), NetworkType::Testnet);
        assert_eq!(kept.remote_node.map(|k| k.input), Some(other));
        assert!(dir.0.join("gui-config.json").is_file());
    }

    /// **A replaced bundle is never read through a channel opened with the
    /// old one.** With a wallet open on the node, its bundle is not
    /// replaced: the import is refused in words and the file is unchanged.
    /// Another network's bundle is not that node's, and is imported. With
    /// the wallet closed, the import replaces the bundle and drops the held
    /// channel, so the next read opens one that reads the new bundle. Red
    /// edits: in `import_for`, drop the open-wallet check, or the
    /// `forget_bundle_of`.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_replaced_bundle_is_never_read_through_the_old_channel() {
        use crate::daemon_connection::{import_for, BUNDLE_CHANGE_WAITS_FOR_CLOSE};
        use crate::node_link::Door;
        use shekyl_engine_core::Network;
        let (dir, state, node) = offline("bundle").await;
        let password = engine_session::test_password();
        {
            let mut eng = state.engine.lock().await;
            let daemon = EngineNode::of(&state, &node).await;
            let wallet_dir = state.wallet_dir().await.unwrap();
            eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
                .await
                .expect("a wallet made offline");
        }
        let held = state.link.held_door().await;
        assert!(
            matches!(held, Some(Door::Remote(_, Network::Testnet))),
            "the subject: the open wallet's channel to the node is held"
        );
        let kept =
            crate::remote_node::bundle_path(&state.root.settings_dir().unwrap(), Network::Testnet);
        let before = std::fs::read(&kept).unwrap();
        let source = dir.0.join("replacement.txt");
        std::fs::write(&source, crate::remote_node::bundle_for_test()).unwrap();

        let refused = import_for(&state, NetworkType::Testnet, &source)
            .await
            .expect_err("the bundle of the open wallet's node");
        assert_eq!(refused, BUNDLE_CHANGE_WAITS_FOR_CLOSE);
        assert_eq!(std::fs::read(&kept).unwrap(), before, "the bundle it reads");
        assert_eq!(state.link.held_door().await, held);

        let other = import_for(&state, NetworkType::Stagenet, &source)
            .await
            .expect("another network's bundle");
        assert!(crate::remote_node::bundle_path(
            &state.root.settings_dir().unwrap(),
            Network::Stagenet
        )
        .is_file());
        // The reply is the connection in effect, read whole: the wallet's
        // network and its node, never the imported network's label on them.
        assert_eq!(other.network, "testnet", "the network the wallet is on");
        assert_eq!(
            other.remote,
            state.remote().await.map(|node| node.input),
            "the node it reads"
        );
        assert!(other.bundle_imported, "testnet's bundle");
        assert_eq!(state.link.held_door().await, held, "not that node's");

        close_wallet_in(&state, &node).await.expect("it closes");
        assert_eq!(state.link.held_door().await, held, "closing keeps it");
        let applied = import_for(&state, NetworkType::Testnet, &source)
            .await
            .expect("no wallet open");
        assert!(applied.bundle_imported);
        assert_ne!(std::fs::read(&kept).unwrap(), before, "replaced");
        assert_eq!(
            state.link.held_door().await,
            None,
            "the old bundle's channel"
        );
    }

    /// **A read that began before a change of node never replaces the
    /// channel of the node the wallet opened on since.** A read resolves
    /// its door at the first node; the wallet is pointed at another node
    /// and a wallet opened there; then the read asks the link for its
    /// door. It is refused, and the open wallet's channel stays held, so
    /// the status reads and "Connect again" go on using the engine's pool.
    /// Red edit: in `NodeLink::transport`, drop the refusal of an earlier
    /// generation.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_read_from_before_a_change_of_node_keeps_the_open_wallet_s_channel() {
        use crate::daemon_connection::point_at;
        use crate::node_link::{Door, Unheld};
        use crate::remote_node::RemoteInput;
        use shekyl_engine_core::Network;
        let (_dir, state, node) = offline("stale-read").await;
        let stale = crate::daemon_rpc::channel_door(&state, &node)
            .await
            .expect("the subject: a node on another computer");

        let other = RemoteInput {
            endpoint: "127.0.0.1:2".to_owned(),
            socks: None,
        };
        point_at(&state, &node, NetworkType::Testnet, Some(other.clone()))
            .await
            .expect("with no wallet open the node changes");
        {
            let mut eng = state.engine.lock().await;
            let daemon = EngineNode::of(&state, &node).await;
            let wallet_dir = state.wallet_dir().await.unwrap();
            eng.create(
                &wallet_dir,
                "w",
                &engine_session::test_password(),
                NetworkType::Testnet,
                &daemon,
            )
            .await
            .expect("a wallet made offline");
        }
        let held = state.link.held_door().await;
        assert!(
            matches!(&held, Some(Door::Remote(node, Network::Testnet)) if node.input == other),
            "the open wallet's channel, to the node pointed at since: {held:?}"
        );
        assert_ne!(Some(&stale.door), held.as_ref(), "two nodes");

        assert!(matches!(
            state.link.transport(&stale).await,
            Err(Unheld::Moved)
        ));
        assert_eq!(state.link.held_door().await, held, "still the wallet's");
    }

    /// **A read from a newer pointing than the link has seen is taken up,
    /// and a read from the earlier one is refused after it.** A read can
    /// run between `AppState::point` and the switch's `moved_to`. Red edit:
    /// in `NodeLink::transport`, drop the taking up of a newer generation.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_read_from_a_newer_pointing_is_taken_up() {
        use crate::node_link::{Pointed, Unheld};
        let (_dir, state, node) = offline("newer-read").await;
        let earlier = crate::daemon_rpc::channel_door(&state, &node)
            .await
            .expect("the subject: a node on another computer");
        let newer = Pointed {
            door: earlier.door.clone(),
            generation: earlier.generation + 1,
        };
        state
            .link
            .transport(&newer)
            .await
            .expect("the newer pointing's channel");
        assert!(matches!(
            state.link.transport(&earlier).await,
            Err(Unheld::Moved)
        ));
    }

    /// **A switch to this computer's node refuses a read of the node named
    /// before.** This computer's own node is read over its owner's leg, so
    /// no read after the switch tells the link of it: the switch itself
    /// does. A read that resolved the node on another computer before the
    /// switch is refused, and nothing is held, so no session is kept to a
    /// node the person no longer names. Red edit: in `point_at`, call
    /// `reset` in place of `moved_to`.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_read_from_before_a_switch_to_this_computer_holds_nothing() {
        use crate::daemon_connection::point_at;
        use crate::node_link::Unheld;
        let (_dir, state, node) = offline("stale-to-here").await;
        let stale = crate::daemon_rpc::channel_door(&state, &node)
            .await
            .expect("the subject: a node on another computer");
        state
            .link
            .transport(&stale)
            .await
            .expect("its channel, held before the switch");
        assert!(state.link.held_door().await.is_some());

        point_at(&state, &node, NetworkType::Testnet, None)
            .await
            .expect("with no wallet open the node changes");
        assert_eq!(crate::daemon_rpc::channel_door(&state, &node).await, None);
        assert_eq!(state.link.held_door().await, None, "the switch drops it");
        assert!(matches!(
            state.link.transport(&stale).await,
            Err(Unheld::Moved)
        ));
        assert_eq!(state.link.held_door().await, None, "nothing is held");
    }

    /// **Connecting again with a wallet open keeps the channel its engine
    /// reads, and reopens it; with none, the channel is dropped.** The
    /// engine holds a clone of the held channel from its open, so only a
    /// reopen in place renews the pool it reads; with the wallet closed,
    /// the next read resolves the door again. Red edits: in `reconnect`,
    /// always `reset` (the held channel is dropped under the open wallet),
    /// or always `reopen` (it is kept after the close).
    #[tokio::test(flavor = "multi_thread")]
    async fn connecting_again_keeps_the_open_wallet_s_channel_and_drops_it_after() {
        use crate::daemon_connection::reconnect;
        use crate::node_link::Door;
        use shekyl_engine_core::Network;
        let (_dir, state, node) = offline("reconnect").await;
        let password = engine_session::test_password();
        {
            let mut eng = state.engine.lock().await;
            let daemon = EngineNode::of(&state, &node).await;
            let wallet_dir = state.wallet_dir().await.unwrap();
            eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
                .await
                .expect("a wallet made offline");
        }
        let held = state.link.held_door().await;
        assert!(
            matches!(held, Some(Door::Remote(_, Network::Testnet))),
            "the subject: the open wallet's channel to the node is held"
        );

        reconnect(&state).await;
        assert_eq!(state.link.held_door().await, held, "reopened in place");

        close_wallet_in(&state, &node).await.expect("it closes");
        reconnect(&state).await;
        assert_eq!(state.link.held_door().await, None, "dropped");
    }
}
