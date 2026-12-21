// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! A close that cannot finish, and the app's own close: each leaves the
//! wallet in one known state, open as it was or closed.

use super::tests::offline;
use super::*;
use shekyl_engine_core::ShardChoice;

/// **A close that another task still holds leaves the wallet open, as it
/// was.** A send's proof or a stake being signed holds a clone of the
/// engine outside the session guard; a close then cannot take the engine
/// back. The wallet stays open with its cadence driver running and the open
/// flags still set, the miner still moved to it, and once the other task
/// lets go the close finishes and the stores are released, so the wallet
/// opens again at once. Red edit: the old close, which took the engine and
/// stopped its tasks before the refusal and dropped both, and the session
/// is left with no wallet while the stores stay held.
#[tokio::test(flavor = "multi_thread")]
async fn a_close_another_task_holds_leaves_the_wallet_open_as_it_was() {
    let (_dir, state, node) = offline("close-held").await;
    let password = engine_session::test_password();
    {
        let mut eng = state.engine.lock().await;
        let daemon = EngineNode::of(&state, &node).await;
        let wallet_dir = state.wallet_dir().await.unwrap();
        eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
            .await
            .expect("a wallet made offline");
        eng.close().await.expect("it closes");
    }
    open_wallet_in(&state, &node, "w".into(), password.clone())
        .await
        .expect("the wallet opens");
    let address = node.open_wallet().await.expect("the miner is moved to it");

    let held = state
        .engine
        .lock()
        .await
        .shared_engine()
        .expect("the wallet is open");
    let refused = close_wallet_in(&state, &node)
        .await
        .expect_err("a held engine cannot be closed");
    assert!(refused.contains("it is still open"), "{refused}");
    {
        let eng = state.engine.lock().await;
        assert!(eng.is_open(), "the refused close keeps the wallet");
        assert!(
            eng.cadence_armed(),
            "the refused close starts the driver again"
        );
        eng.primary_address()
            .await
            .expect("the wallet still answers");
    }
    assert!(
        *state.wallet_open.read().await,
        "the flags follow the wallet"
    );
    assert_eq!(state.wallet_name.read().await.as_deref(), Some("w"));
    assert_eq!(node.open_wallet().await, Some(address));

    drop(held);
    assert!(close_wallet_in(&state, &node)
        .await
        .expect("it closes once let go"));
    assert!(!*state.wallet_open.read().await);
    assert_eq!(node.open_wallet().await, None);
    {
        let eng = state.engine.lock().await;
        assert!(!eng.is_open() && !eng.cadence_armed());
    }
    open_wallet_in(&state, &node, "w".into(), password)
        .await
        .expect("the stores were released: it opens again at once");
    assert!(close_wallet_in(&state, &node).await.expect("it closes"));
}

/// **A refused node closes the wallet that met it, and no other.** The status
/// read asks core without the session guard, so the wallet it asked about
/// can be closed and another opened before the answer. The second wallet
/// stays open; a refusal of the second closes it. Red edit: drop the `holds`
/// check in `close_refused_wallet`.
#[tokio::test(flavor = "multi_thread")]
async fn a_refusal_closes_only_the_wallet_it_was_read_for() {
    let (_dir, state, node) = offline("close-refused").await;
    let password = engine_session::test_password();
    {
        let mut eng = state.engine.lock().await;
        let daemon = EngineNode::of(&state, &node).await;
        let wallet_dir = state.wallet_dir().await.unwrap();
        eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
            .await
            .expect("a wallet made offline");
    }
    let open_now = || async {
        let shared = state.engine.lock().await.shared_engine();
        Arc::downgrade(&shared.expect("a wallet is open"))
    };
    let first = open_now().await;
    assert!(close_wallet_in(&state, &node).await.expect("it closes"));
    open_wallet_in(&state, &node, "w".into(), password)
        .await
        .expect("it opens again, on an engine of its own");

    assert!(!close_refused_wallet(&state, &node, &first)
        .await
        .expect("nothing to close"));
    assert!(state.engine.lock().await.is_open(), "the open one stays");

    let second = open_now().await;
    assert!(close_refused_wallet(&state, &node, &second)
        .await
        .expect("the refused one closes"));
    assert!(!state.engine.lock().await.is_open());
    assert!(!*state.wallet_open.read().await);
}

/// **A gated read has only a wallet that passed the gate.** The gate waits
/// without the session lock, so the wallet it passed can close and another
/// open before the read takes the session; that one passes the gate too
/// before the read has it. Red edit: return the session in
/// `open_at_tip_with` when any wallet is open, without the `holds` check.
#[tokio::test(flavor = "multi_thread")]
async fn a_gated_read_has_only_a_wallet_that_passed_the_gate() {
    let (_dir, state, node) = offline("gate-reopen").await;
    let password = engine_session::test_password();
    {
        let mut eng = state.engine.lock().await;
        let daemon = EngineNode::of(&state, &node).await;
        let wallet_dir = state.wallet_dir().await.unwrap();
        eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
            .await
            .expect("a wallet made offline");
    }
    assert!(close_wallet_in(&state, &node).await.expect("it closes"));
    open_wallet_in(&state, &node, "w".into(), password.clone())
        .await
        .expect("the wallet opens");

    let mut gated = Vec::new();
    let open = crate::at_tip::open_at_tip_with(&state, |shared| {
        gated.push(Arc::downgrade(&shared));
        let reopen = gated.len() == 1;
        let (state, node, password) = (&state, &node, password.clone());
        async move {
            drop(shared);
            if reopen {
                assert!(close_wallet_in(state, node).await.expect("it closes"));
                open_wallet_in(state, node, "w".into(), password)
                    .await
                    .expect("it opens again, on an engine of its own");
            }
            Ok::<(), shekyl_wallet_contract::error::WalletRpcError>(())
        }
    })
    .await
    .expect("the wallet open now passes");
    assert_eq!(gated.len(), 2, "the wallet opened meanwhile was gated");
    assert!(
        open.session().holds(&gated[1]),
        "the read has the one that passed"
    );
    assert!(!open.session().holds(&gated[0]));
    drop(open);
    assert!(close_wallet_in(&state, &node).await.expect("it closes"));
}

/// **A close whose save cannot land leaves the wallet open, as it was.**
/// The state file is written whole and renamed into place; a directory
/// standing where it goes refuses that rename, for any account, root
/// included. The close is refused with the wallet open and its driver
/// running; once the way is clear the close saves, finishes, and the
/// wallet opens again at once. Red edit: drop the reinstate on the save's
/// refusal, and the session is left with no wallet.
#[tokio::test(flavor = "multi_thread")]
async fn a_close_whose_save_cannot_land_leaves_the_wallet_open_as_it_was() {
    let (_dir, state, node) = offline("close-save").await;
    let password = engine_session::test_password();
    let mut eng = state.engine.lock().await;
    let daemon = EngineNode::of(&state, &node).await;
    let wallet_dir = state.wallet_dir().await.unwrap();
    eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("a wallet made offline");

    let state_file = engine_session::engine_wallet_base(&wallet_dir, "w");
    assert!(state_file.is_file(), "the subject: the wallet's state file");
    std::fs::remove_file(&state_file).unwrap();
    std::fs::create_dir(&state_file).unwrap();
    std::fs::write(state_file.join("in-the-way"), b"").unwrap();

    let refused = eng
        .close()
        .await
        .expect_err("a save that cannot land refuses the close");
    assert!(refused.contains("it is still open"), "{refused}");
    assert!(eng.is_open(), "the refused close keeps the wallet");
    assert!(
        eng.cadence_armed(),
        "the refused close starts the driver again"
    );

    std::fs::remove_dir_all(&state_file).unwrap();
    eng.close()
        .await
        .expect("the save lands once the way is clear");
    eng.open(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("the stores were released: it opens again at once");
    eng.close().await.expect("it closes");
}

/// **A stake whose close another task holds keeps the wallet open, as it
/// was.** The stake's reopen closes the wallet the way every close does,
/// so a held engine refuses the stake with the wallet still open, its
/// driver running, and no stake engine yet; once the other task lets go
/// the next stake reopens it with its stake engine. Red edit: the old
/// reopen, which shut the tasks down and dropped the engine on the refusal,
/// and the session is left with no wallet.
#[tokio::test(flavor = "multi_thread")]
async fn a_stake_whose_close_another_task_holds_keeps_the_wallet_open() {
    let (_dir, state, node) = offline("stake-held").await;
    let password = engine_session::test_password();
    let choice = ShardChoice::Amount(shekyl_units::AtomicUnits::from_raw(1));
    let mut eng = state.engine.lock().await;
    let daemon = EngineNode::of(&state, &node).await;
    let wallet_dir = state.wallet_dir().await.unwrap();
    eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("a wallet made offline");

    let held = eng.shared_engine().expect("the wallet is open");
    let refused = eng
        .stake(&password, choice.clone())
        .await
        .expect_err("a held engine cannot be closed to stake");
    assert!(
        matches!(
            refused,
            engine_session::StakeFault::Local(ref text) if text.contains("could not close to stake")
        ),
        "{refused:?}"
    );
    assert!(eng.is_open(), "the refused stake keeps the wallet");
    assert!(
        eng.cadence_armed(),
        "the refused stake starts the driver again"
    );
    assert!(!eng.stake_engine_resident().await);

    drop(held);
    // What the stake itself then answers, with no node to answer it, is
    // not this test's subject: the reopen it makes is.
    let second = eng.stake(&password, choice.clone()).await;
    assert!(
        eng.stake_engine_resident().await && eng.cadence_armed(),
        "once let go the stake reopens with its stake engine; it answered {second:?}"
    );
    eng.close().await.expect("it closes");
}

/// **An unlock of the wallet already open checks its password.** A close
/// that could not finish leaves the wallet open, and the unlock form is
/// what the person sees next; an open of that same wallet is an unlock and
/// asks for the same password, a wrong one refused as an open refuses it.
/// Red edit: return the open wallet without the check (the old same-name
/// return), and any text unlocks it.
#[tokio::test(flavor = "multi_thread")]
async fn an_unlock_of_the_open_wallet_checks_its_password() {
    let (_dir, state, node) = offline("unlock-open").await;
    let password = engine_session::test_password();
    let wrong = format!("{password}-not");
    let mut eng = state.engine.lock().await;
    let daemon = EngineNode::of(&state, &node).await;
    let wallet_dir = state.wallet_dir().await.unwrap();
    eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("a wallet made offline");

    let refused = eng
        .open(&wallet_dir, "w", &wrong, NetworkType::Testnet, &daemon)
        .await
        .expect_err("a wrong password does not unlock the open wallet");
    assert_eq!(
        refused.kind,
        crate::engine_errors::OpenRefusalKind::WrongPassword
    );
    assert!(eng.is_open(), "the refusal leaves the wallet open");
    eng.open(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("its password unlocks it");
    eng.close().await.expect("it closes");
}

/// **The app's own close always closes.** The app is ending, so the
/// shutdown close never keeps the wallet open: with no other holder it
/// saves and releases the stores, and the wallet opens again at once; with
/// a task still holding the engine it saves through a read guard and the
/// session holds no wallet after. Red edit: close the window with the
/// user's close (the old `release_window`), and the held engine's close is
/// refused, the wallet kept open while the app exits unsaved.
#[tokio::test(flavor = "multi_thread")]
async fn the_app_s_own_close_always_closes() {
    let (_dir, state, node) = offline("shutdown").await;
    let password = engine_session::test_password();
    let mut eng = state.engine.lock().await;
    let daemon = EngineNode::of(&state, &node).await;
    let wallet_dir = state.wallet_dir().await.unwrap();
    eng.create(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("a wallet made offline");

    eng.close_for_shutdown().await;
    assert!(!eng.is_open() && !eng.cadence_armed());
    eng.open(&wallet_dir, "w", &password, NetworkType::Testnet, &daemon)
        .await
        .expect("the stores were released: it opens again at once");

    let held = eng.shared_engine().expect("the wallet is open");
    eng.close_for_shutdown().await;
    assert!(!eng.is_open(), "a held engine is still closed for the app");
    assert!(!eng.cadence_armed());
    drop(held);
}
