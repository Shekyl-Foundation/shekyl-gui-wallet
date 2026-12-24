// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

use super::*;
use shekyl_engine_core::ShardChoice;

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
        serde_json::to_value(handle_from(WalletFacts::restored(Capability::Full, 1200))).unwrap();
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
            restore_height: 30,
        })
        .unwrap();
        assert_eq!(created["mnemonic"], words.as_str(), "{network:?}");
        assert_eq!(created["restore_height"], 30, "{network:?}");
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
pub(super) struct ScratchDir(std::path::PathBuf);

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
pub(super) async fn offline(what: &str) -> (ScratchDir, AppState, Arc<DaemonManager>) {
    let dir = ScratchDir(std::env::temp_dir().join(format!(
        "shekyl-gui-{what}-{}-{}",
        std::process::id(),
        engine_session::test_password()
    )));
    std::fs::create_dir_all(&dir.0).unwrap();
    // Its own settings file: a change of network or node is kept
    // there, never in the settings of the account the tests run under.
    let root = crate::account_root::AccountRoot::Ready(dir.0.join("root"));
    let remote = crate::remote_node::offline_for_test(&root, shekyl_engine_core::Network::Testnet);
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

/// The channel door the wallet reads now: the subject of a test whose
/// wallet is pointed at a node on another computer.
async fn channel_door(state: &AppState, node: &DaemonManager) -> crate::node_link::Pointed {
    let crate::daemon_rpc::NodeDoor::Channel(pointed) =
        crate::daemon_rpc::node_door(state, node).await
    else {
        panic!("the subject: a node on another computer");
    };
    pointed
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

/// **A stake checks the password it asks for, with or without the stake
/// engine running.** The Stake card always asks for the wallet's password,
/// so every stake checks it and a wrong one refuses with the wallet still
/// open. First before any stake, when the stake would reopen the wallet
/// for the stake engine; then after a stake with the right password has
/// left the engine running, when the stake goes straight to it (the case
/// the old code accepted any text in). Red edit: drop the
/// `verify_password` call from `EngineSession::stake`, and the second
/// wrong password is not refused for the password.
#[tokio::test(flavor = "multi_thread")]
async fn a_stake_with_a_wrong_password_refuses_with_the_engine_running_or_not() {
    let (_dir, state, node) = offline("stake-password").await;
    let password = engine_session::test_password();
    let wrong = format!("{password}-not");
    let choice = ShardChoice::Amount(shekyl_units::AtomicUnits::from_raw(1));
    let mut eng = state.engine.lock().await;
    let daemon = EngineNode::of(&state, &node).await;
    let wallet_dir = state.wallet_dir().await.unwrap();
    eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("a wallet made offline");

    assert!(!eng.stake_engine_resident().await);
    let refused = eng
        .stake(&wrong, choice.clone())
        .await
        .expect_err("a wrong password refuses before the reopen");
    assert!(
        matches!(refused, engine_session::StakeFault::Local(text) if text == "incorrect password")
    );
    eng.primary_address()
        .await
        .expect("the wallet is still open after the refusal");

    // The right password reopens the wallet with its stake engine. What the
    // stake itself then answers, with no node to answer it, is not this
    // test's subject.
    let first = eng.stake(&password, choice.clone()).await;
    assert!(
        eng.stake_engine_resident().await,
        "a stake with the right password leaves the stake engine running; it answered {first:?}"
    );
    let refused = eng
        .stake(&wrong, choice.clone())
        .await
        .expect_err("a wrong password refuses with the engine running");
    assert!(
        matches!(refused, engine_session::StakeFault::Local(text) if text == "incorrect password")
    );
    assert!(
        eng.stake_engine_resident().await,
        "the refusal leaves the engine running"
    );
    eng.close().await.expect("it closes");
}

/// **Every open runs core's cadence driver, and every close lets it go.**
/// The driver posts a stopped stake's release once its cooldown ends; with
/// none, the collateral stays bonded. A create, an open of the same wallet
/// straight after its close, the stake's reopen with its stake engine, and
/// that staker's own open each leave the driver running, and each close
/// stops it with the stores released, so the next open is not refused.
/// Red edit: wrap an open's engine without the driver (the old bare
/// `Arc::new(RwLock::new(..))`), and the open's check fails.
#[tokio::test(flavor = "multi_thread")]
async fn every_open_runs_the_cadence_driver_and_a_close_lets_it_go() {
    let (_dir, state, node) = offline("cadence").await;
    let password = engine_session::test_password();
    let mut eng = state.engine.lock().await;
    let daemon = EngineNode::of(&state, &node).await;
    let wallet_dir = state.wallet_dir().await.unwrap();
    eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("a wallet made offline");
    assert!(eng.cadence_armed(), "a create runs the driver");

    eng.close().await.expect("it closes");
    assert!(!eng.cadence_armed(), "a close stops the driver");
    eng.open(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("it opens again at once");
    assert!(eng.cadence_armed(), "an open runs the driver");

    // What the stake itself answers, with no node to answer it, is not
    // this test's subject: the reopen it makes is.
    let first = eng
        .stake(
            &password,
            ShardChoice::Amount(shekyl_units::AtomicUnits::from_raw(1)),
        )
        .await;
    assert!(
        eng.stake_engine_resident().await && eng.cadence_armed(),
        "the stake's reopen runs the driver with its stake engine; it answered {first:?}"
    );

    eng.close().await.expect("the staker closes");
    assert!(!eng.cadence_armed(), "a close stops the staker's driver");
    eng.open(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("the staker opens again at once");
    assert!(eng.cadence_armed(), "a staker's open runs the driver");
    eng.close().await.expect("it closes");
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
    let (opened, ()) = tokio::join!(open_wallet_in(&state, &node, "w".into(), password), switch);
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

/// **The height a refresh reports is core's one wallet height.** A wallet
/// restored at height 500 that has scanned nothing stands at 500, its
/// birthday floor, as the tip gate, the CLI and the wallet RPC count it; its
/// scanned count is 0. Red edit: in `wallet_care::synced_height`, return
/// the ledger's `synced_count`.
#[tokio::test(flavor = "multi_thread")]
async fn a_restored_wallet_s_height_is_its_birthday_until_a_scan_passes_it() {
    let (_dir, state, node) = offline("restore-height").await;
    let password = engine_session::test_password();
    let wallet_dir = state.wallet_dir().await.unwrap();
    let daemon = EngineNode::of(&state, &node).await;
    let mut eng = state.engine.lock().await;
    let created = eng
        .create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("a wallet made offline");
    let words = Zeroizing::new(created.backup.into_mnemonic());
    eng.close().await.expect("it closes");
    eng.restore_from_seed(
        &wallet_dir,
        "w2",
        seed_phrase::seed_from_phrase(words.as_str()).unwrap(),
        &password,
        500,
        NetworkType::Testnet,
        &daemon,
    )
    .await
    .expect("the same words restored at a height");
    let shared = eng.shared_engine().expect("the wallet is open");
    // Nothing scanned: the ledger has no tip yet.
    let facts = shared
        .read()
        .await
        .staking_facts()
        .await
        .expect("the ledger answers");
    assert_eq!(facts.ledger_tip, None);
    assert_eq!(
        crate::wallet_care::synced_height(&shared)
            .await
            .expect("a height"),
        500
    );
    drop(shared);
    eng.close().await.expect("it closes");
}

/// **A new wallet's scan starts where core says, and a restored one's where
/// the person says.** On a long chain a created wallet starts at core's
/// `creation_floor`, reports it, and stands there before any scan; with no
/// node to read it starts at genesis. A restore on the same chain with no
/// height given starts at genesis, because a restored wallet has a past. Red
/// edits: create with a restore height of 0; read `creation_floor` in
/// `install_full`, which a restore shares.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_wallet_starts_near_the_tip_and_a_restored_one_does_not() {
    use shekyl_engine_core::{creation_floor, Network};
    use shekyl_rpc_transport::fake_owner::{ChainState, FakeOwner};

    const LONG: u64 = 100_000;
    let long = FakeOwner::holding(Network::Testnet, LONG, ChainState::Synchronized);
    let on_long = EngineNode::Owner(long.target());
    let floor = creation_floor(
        &crate::engine_daemon::make_daemon(&on_long, Network::Testnet)
            .await
            .expect("the node accepts this wallet"),
    )
    .await;
    assert!(
        floor > 0 && u64::from(floor) < LONG,
        "the subject: a chain past the window, floor {floor}"
    );

    let (_dir, state, _node) = offline("create-floor").await;
    let password = engine_session::test_password();
    let wallet_dir = state.wallet_dir().await.unwrap();
    let mut eng = state.engine.lock().await;
    let created = eng
        .create(
            &wallet_dir,
            "new",
            &password,
            NetworkType::Testnet,
            &on_long,
        )
        .await
        .expect("a wallet made on a long chain");
    assert_eq!(created.restore_height, floor);
    let shared = eng.shared_engine().expect("the wallet is open");
    assert_eq!(
        crate::wallet_care::synced_height(&shared)
            .await
            .expect("a height"),
        u64::from(floor),
        "the wallet keeps the height it reported"
    );
    drop(shared);
    let words = Zeroizing::new(created.backup.into_mnemonic());
    eng.close().await.expect("it closes");

    let restored = eng
        .restore_from_seed(
            &wallet_dir,
            "restored",
            seed_phrase::seed_from_phrase(words.as_str()).unwrap(),
            &password,
            0,
            NetworkType::Testnet,
            &on_long,
        )
        .await
        .expect("the same words restored with no height");
    assert_eq!(restored.restore_height_hint, None, "from genesis");
    let shared = eng.shared_engine().expect("the wallet is open");
    assert_eq!(
        crate::wallet_care::synced_height(&shared)
            .await
            .expect("a height"),
        0
    );
    drop(shared);
    eng.close().await.expect("it closes");

    let absent = FakeOwner::absent(Network::Testnet);
    let offline = eng
        .create(
            &wallet_dir,
            "offline",
            &password,
            NetworkType::Testnet,
            &EngineNode::Owner(absent.target()),
        )
        .await
        .expect("a wallet made with no node");
    assert_eq!(offline.restore_height, 0);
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

    let refused = import_for(&state, &node, NetworkType::Testnet, &source)
        .await
        .expect_err("the bundle of the open wallet's node");
    assert_eq!(refused, BUNDLE_CHANGE_WAITS_FOR_CLOSE);
    assert_eq!(std::fs::read(&kept).unwrap(), before, "the bundle it reads");
    assert_eq!(state.link.held_door().await, held);

    let other = import_for(&state, &node, NetworkType::Stagenet, &source)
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
    let applied = import_for(&state, &node, NetworkType::Testnet, &source)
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
    let stale = channel_door(&state, &node).await;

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
    let earlier = channel_door(&state, &node).await;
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
    let stale = channel_door(&state, &node).await;
    state
        .link
        .transport(&stale)
        .await
        .expect("its channel, held before the switch");
    assert!(state.link.held_door().await.is_some());

    point_at(&state, &node, NetworkType::Testnet, None)
        .await
        .expect("with no wallet open the node changes");
    assert_eq!(
        crate::daemon_rpc::node_door(&state, &node).await,
        crate::daemon_rpc::NodeDoor::Own(NetworkType::Testnet)
    );
    assert_eq!(state.link.held_door().await, None, "the switch drops it");
    assert!(matches!(
        state.link.transport(&stale).await,
        Err(Unheld::Moved)
    ));
    assert_eq!(state.link.held_door().await, None, "nothing is held");
}

/// **A wallet started with a kept node whose bundle is gone reads
/// nothing from this computer's node in its place** (finding on
/// #110). The settings keep a node on another computer, and its bundle
/// was removed since. At the start it is still the node the wallet
/// reads: a read says to import the bundle, and no wallet is made
/// against it. Once the bundle is imported again, the read resolves its
/// channel. Red edit: in `remote_node::restore`, take
/// `RemoteNode::named(..).ok()` (the wallet then reads this computer's
/// node).
#[tokio::test(flavor = "multi_thread")]
async fn a_kept_node_whose_bundle_is_gone_is_said_and_never_read_around() {
    use crate::daemon_connection::import_for;
    use crate::remote_node::{bundle_path, no_bundle};
    use shekyl_rpc_client::wire::DaemonStatus;
    use shekyl_rpc_types::kinds::NoParams;

    let dir = ScratchDir(std::env::temp_dir().join(format!(
        "shekyl-gui-kept-gone-{}-{}",
        std::process::id(),
        engine_session::test_password()
    )));
    std::fs::create_dir_all(&dir.0).unwrap();
    let root = crate::account_root::AccountRoot::Ready(dir.0.join("root"));
    let remote = crate::remote_node::offline_for_test(&root, shekyl_engine_core::Network::Testnet);
    let config = dir.0.join("gui-config.json");
    crate::gui_config::Store::at(config.clone())
        .save_connection(NetworkType::Testnet, Some(&remote.input));
    let kept = bundle_path(
        &root.settings_dir().unwrap(),
        shekyl_engine_core::Network::Testnet,
    );
    let operator_copy = dir.0.join("from-operator-again.txt");
    std::fs::rename(&kept, &operator_copy).unwrap();

    let state = AppState::on(
        NetworkType::Testnet,
        crate::gui_config::Store::at(config),
        root,
    );
    *state.wallet_dir.write().await = Some(dir.0.clone());
    let env = crate::daemon_manager::LaunchEnv {
        socket_dir: cfg!(unix).then(|| dir.0.join("s")),
        instance: cfg!(windows).then(|| format!("t{}", std::process::id() % 60_000)),
        service_rendezvous: Some(dir.0.join("services")),
        ..Default::default()
    };
    let node = DaemonManager::new(Ok(dir.0.join("settings")), env);

    assert_eq!(
        state.remote().await.map(|kept| kept.input),
        Some(remote.input.clone()),
        "still the node the person named"
    );
    assert_eq!(
        crate::daemon_rpc::node_call::<DaemonStatus>(&state, &node, NoParams, "the status")
            .await
            .unwrap_err(),
        no_bundle(shekyl_engine_core::Network::Testnet)
    );
    {
        let mut eng = state.engine.lock().await;
        let daemon = EngineNode::of(&state, &node).await;
        let refused = eng
            .create(
                &dir.0,
                "w",
                &engine_session::test_password(),
                NetworkType::Testnet,
                &daemon,
            )
            .await
            .err();
        assert_eq!(
            refused,
            Some(no_bundle(shekyl_engine_core::Network::Testnet)),
            "no wallet is made"
        );
    }

    let applied = import_for(&state, &node, NetworkType::Testnet, &operator_copy)
        .await
        .expect("no wallet open");
    assert!(applied.bundle_imported);
    assert_eq!(applied.remote, Some(remote.input), "the editor shows it");
    state
        .link
        .transport(&channel_door(&state, &node).await)
        .await
        .expect("the channel resolves once the bundle is back");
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
