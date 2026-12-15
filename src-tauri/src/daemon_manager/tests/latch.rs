// Copyright (c) 2026, The Shekyl Foundation
// BSD-3-Clause license (see LICENSE)

//! "This computer"'s latch: what a dial there met, who may re-check a
//! latched refusal, and one connection for the wallet and its engine.

use shekyl_rpc_rendezvous::{Held, PresenceFault, Unconfirmed};
use shekyl_rpc_transport::local::LocalFault;

use super::super::latch::standing;
use super::*;

/// **Only a dial that says no node is there lets the wallet start one.**
/// Every fault of core's, each placed: the three that say nothing is there
/// start the wallet's node; a service (serving, or with its channel off)
/// and a failed peer or presence check are the latch's (the page reads
/// them from it, never from the state); a node in another session, one
/// that does not answer, a service that says it is starting or stopping
/// and one that cannot be confirmed now are `failed` with their words, and
/// nothing is started beside any of them. Red edits: in `standing`, read
/// `LocalFault::Service` as `Standing::Nothing`; read
/// `LocalFault::ServiceNotServing` or `LocalFault::ServiceUnconfirmed` as
/// `Standing::Nothing`, and a node is started beside a present service.
#[test]
fn only_a_dial_that_says_no_node_is_there_starts_one() {
    let node = || "testnet".to_owned();
    for fault in [
        LocalFault::NoPlace { node: node() },
        LocalFault::NotRunning { node: node() },
        LocalFault::Stale { node: node() },
    ] {
        assert_eq!(standing(fault), Standing::Nothing);
    }
    for view in [Some("127.0.0.1:12030".parse().unwrap()), None] {
        assert_eq!(
            standing(LocalFault::Service { node: node(), view }),
            Standing::Latched
        );
    }
    assert_eq!(
        standing(LocalFault::PeerCheck("uid 0".to_owned())),
        Standing::Latched
    );
    for fault in [
        PresenceFault::AccessDenied("denied".to_owned()),
        PresenceFault::NotTheService("uid 0 answers".to_owned()),
        PresenceFault::UnknownState("says state 9".to_owned()),
    ] {
        assert_eq!(standing(LocalFault::ServiceCheck(fault)), Standing::Latched);
    }
    assert_eq!(
        standing(LocalFault::ServiceChannelOff { node: node() }),
        Standing::Latched
    );
    for fault in [
        LocalFault::OtherSession,
        LocalFault::ServiceNotServing {
            node: node(),
            held: Held::Starting,
        },
        LocalFault::ServiceNotServing {
            node: node(),
            held: Held::Stopping,
        },
        LocalFault::ServiceUnconfirmed {
            node: node(),
            why: Unconfirmed::QueueFull("a full queue".to_owned()),
        },
        LocalFault::Unreachable("timed out".to_owned()),
    ] {
        let words = fault.to_string();
        assert_eq!(standing(fault), Standing::Blocked(NodeState::Failed(words)));
    }
}

/// "This computer"'s owner's socket in a test manager on testnet.
#[cfg(unix)]
fn owner_socket(dm: &DaemonManager) -> PathBuf {
    dm.target(Network::Testnet)
        .path()
        .expect("a test's own socket")
        .to_path_buf()
}

/// Something at "this computer" that fails the peer check: a file that is
/// not a socket.
#[cfg(unix)]
fn not_a_node(path: &Path) {
    std::fs::write(path, b"not a node").unwrap();
}

/// A stand-in node of this account at `path` that counts the connections
/// made to it and answers none: every dial passes the peer check, and every
/// call made through it fails as a connection error, which latches nothing.
#[cfg(unix)]
struct CountingNode {
    path: PathBuf,
    count: Arc<std::sync::atomic::AtomicUsize>,
    probes: std::sync::atomic::AtomicUsize,
}

#[cfg(unix)]
fn counting_node(path: &Path) -> CountingNode {
    drop(std::fs::remove_file(path));
    let listener = std::os::unix::net::UnixListener::bind(path).unwrap();
    let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counted = Arc::clone(&count);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            drop(stream);
        }
    });
    CountingNode {
        path: path.to_path_buf(),
        count,
        probes: std::sync::atomic::AtomicUsize::new(0),
    }
}

/// The dials made to `node` so far. A dial is complete once it waits in the
/// listener's queue, before the stand-in has taken it, so a dial that sends
/// nothing (a re-check) can return before it is counted. The stand-in takes
/// connections in the order they were made, counts each and drops it: once
/// a probe of our own has been dropped, every dial before it is counted,
/// and the probes are taken off the total.
#[cfg(unix)]
fn dials(node: &CountingNode) -> usize {
    use std::io::Read;
    use std::sync::atomic::Ordering;
    let mut probe = std::os::unix::net::UnixStream::connect(&node.path).unwrap();
    drop(probe.read(&mut [0_u8; 1]));
    let probes = node.probes.fetch_add(1, Ordering::SeqCst) + 1;
    node.count.load(Ordering::SeqCst) - probes
}

/// A manager whose own node is taken as running on testnet, so its calls
/// go to "this computer", launched with `env`.
async fn running_on_testnet(dir: &TestDir, env: LaunchEnv) -> Arc<DaemonManager> {
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), env);
    let mut inner = dm.inner.write().await;
    inner.network = NetworkType::Testnet;
    inner.state = NodeState::Running;
    drop(inner);
    dm
}

/// A status read through the wallet's own call on testnet.
async fn own_status(dm: &DaemonManager) -> Result<(), String> {
    dm.own_call_on::<shekyl_rpc_client::wire::DaemonStatus>(
        NetworkType::Testnet,
        shekyl_rpc_types::kinds::NoParams,
        "the node's status",
    )
    .await
    .map(drop)
}

/// **A failed peer check the engine meets stops the wallet's next call
/// without a dial** (T1a; one latch per target, Rick 2026-12-08). The
/// engine's client is a clone of "this computer"'s one connection: its
/// first read meets something that is not this account's node, and the
/// manager's next call is refused in the same words with no connection
/// made, though a node of this account now answers there. The page says
/// `refused` in those words. Red edit: in `engine_transport`, give the
/// engine a connection of its own
/// (`LocalRpc::new(self.target(network))`).
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn a_refusal_the_engine_meets_stops_the_wallet_s_next_call_without_a_dial() {
    use crate::engine_daemon::{make_daemon, EngineNode};
    let dir = TestDir::new("latch-engine-first");
    let dm = running_on_testnet(&dir, nowhere(&dir.0)).await;
    let socket = owner_socket(&dm);
    not_a_node(&socket);

    let engine = EngineNode::ThisComputer {
        manager: Arc::clone(&dm),
    };
    let Err(words) = make_daemon(&engine, Network::Testnet).await else {
        panic!("a client was built against a failed peer check");
    };
    let count = counting_node(&socket);

    assert_eq!(own_status(&dm).await, Err(words.clone()));
    assert_eq!(
        dials(&count),
        0,
        "the wallet's call dialled a latched address"
    );
    let status = dm.status().await;
    assert_eq!(status.state, "refused", "{status:?}");
    assert_eq!(status.message, Some(words));
}

/// **A failed peer check the wallet's own call meets stops the engine
/// without a dial** (T1b, the reverse of T1a). The manager's status call
/// latches it; the engine's client, built after, is refused in the same
/// words and makes no connection. Red edit: as T1a's.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn a_refusal_the_wallet_meets_stops_the_engine_without_a_dial() {
    use crate::engine_daemon::{make_daemon, EngineNode};
    let dir = TestDir::new("latch-wallet-first");
    let dm = running_on_testnet(&dir, nowhere(&dir.0)).await;
    let socket = owner_socket(&dm);
    not_a_node(&socket);

    let Err(words) = own_status(&dm).await else {
        panic!("a call was answered by a failed peer check");
    };
    let count = counting_node(&socket);

    let engine = EngineNode::ThisComputer {
        manager: Arc::clone(&dm),
    };
    let Err(refused) = make_daemon(&engine, Network::Testnet).await else {
        panic!("a client was built behind the latch");
    };
    assert_eq!(refused, words);
    assert_eq!(dials(&count), 0, "the engine dialled a latched address");
}

/// **A person's "Connect again" re-checks the latch, and a pass clears it
/// for both sides** (T2c, T3a; Rick 2026-12-10, Q2). Behind a latched
/// failed check, a node of this account now answers: "Connect again" makes
/// one dial, which passes, and the wallet's and the engine's next calls
/// each dial it again. Red edit: in `connect_again`, do nothing.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn connect_again_clears_a_latch_whose_re_check_passes_for_both_sides() {
    use crate::engine_daemon::{make_daemon, EngineNode};
    let dir = TestDir::new("latch-connect-again");
    let dm = running_on_testnet(&dir, nowhere(&dir.0)).await;
    let socket = owner_socket(&dm);
    not_a_node(&socket);
    assert!(own_status(&dm).await.is_err());
    let count = counting_node(&socket);
    assert_eq!(dm.status().await.state, "refused");

    dm.connect_again(NetworkType::Testnet).await;
    assert_eq!(dials(&count), 1, "one re-check");
    assert_eq!(dm.status().await.state, "running", "the latch is cleared");

    // The stand-in answers no call: each fails as a connection error,
    // after a dial, and latches nothing.
    assert!(own_status(&dm).await.is_err());
    assert_eq!(dials(&count), 2, "the wallet's call dials again");
    let engine = EngineNode::ThisComputer {
        manager: Arc::clone(&dm),
    };
    assert!(
        make_daemon(&engine, Network::Testnet).await.is_ok(),
        "an unanswered read is not a refusal"
    );
    assert_eq!(dials(&count), 3, "the engine's read dials again");
    assert_eq!(dm.status().await.state, "running");
}

/// **"Connect again" re-checks the network the wallet is pointed at**,
/// not the one the node still runs: during a switch, the page's refusal is
/// the new network's. The node runs testnet; stagenet's latch stands, and
/// a node of this account now answers there. "Connect again" on stagenet
/// makes one dial, which clears stagenet's latch. Red edit: in
/// `connect_again`, re-check the node's network
/// (`self.inner.read().await.network`).
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn connect_again_re_checks_the_network_the_wallet_is_pointed_at() {
    let dir = TestDir::new("latch-pointed");
    let dm = running_on_testnet(&dir, nowhere(&dir.0)).await;
    let stagenet = dm
        .target(Network::Stagenet)
        .path()
        .expect("a test's own socket")
        .to_path_buf();
    not_a_node(&stagenet);
    assert!(dm.dial(NetworkType::Stagenet, Asker::Flow).await.is_err());
    assert!(dm.latched(NetworkType::Stagenet).is_some(), "the subject");
    let count = counting_node(&stagenet);

    dm.connect_again(NetworkType::Stagenet).await;
    assert_eq!(dials(&count), 1, "one re-check, on stagenet");
    assert_eq!(
        dm.latched(NetworkType::Stagenet),
        None,
        "the latch is cleared"
    );
}

/// **A state change never clears the latch** (T4). Latched, the node is
/// taken through `starting` to `running` with no re-check: the page still
/// says `refused`, and a call is refused without a dial, though a node of
/// this account answers. Red edit: in `set_state`, re-check the latch
/// (`self.this_computer(..).1.recheck()`).
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn a_state_change_never_clears_the_latch() {
    let dir = TestDir::new("latch-state");
    let dm = running_on_testnet(&dir, nowhere(&dir.0)).await;
    let socket = owner_socket(&dm);
    not_a_node(&socket);
    let Err(words) = own_status(&dm).await else {
        panic!("a call was answered by a failed peer check");
    };
    let count = counting_node(&socket);

    dm.set_state(NodeState::Starting).await;
    dm.set_state(NodeState::Running).await;
    let status = dm.status().await;
    assert_eq!(status.state, "refused", "{status:?}");
    assert_eq!(own_status(&dm).await, Err(words));
    assert_eq!(dials(&count), 0);
}

/// **On Windows, a latched refusal is one connection for every side**
/// (T5). Something that is not this account's node stands at "this
/// computer": a pipe this account owns at Low integrity, which the peer
/// check refuses once it has opened it, named by the rendezvous record, and
/// counting every connection. The engine's first read, the wallet's status
/// reads and its miner read all meet one latch: one connection in all. A
/// person's "Connect again" is one more, which fails the check again and
/// keeps the latch. The record is in a directory of the test's own, never
/// the account's rendezvous directory: no other test's manager reads or
/// removes it, and the test needs nothing on the host. Red edit: in
/// `engine_transport`, give the engine a connection of its own
/// (`LocalRpc::new(self.target(network))`).
#[cfg(windows)]
#[tokio::test(flavor = "multi_thread")]
async fn on_windows_a_latched_refusal_is_one_connection_for_every_side() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use crate::engine_daemon::{make_daemon, EngineNode};

    let dir = TestDir::new("latch-windows");
    // A record directory of its own: `nowhere` leaves Windows in the
    // account's rendezvous directory, where every other test's manager
    // removes its instance's records when it goes. This test launches no
    // node, so the daemon need not accept the directory.
    let records = dir.0.join("s");
    std::fs::create_dir_all(&records).unwrap();
    let dm = running_on_testnet(
        &dir,
        LaunchEnv {
            socket_dir: Some(records),
            ..nowhere(&dir.0)
        },
    )
    .await;
    let record = dm
        .target(Network::Testnet)
        .path()
        .expect("a test's own record")
        .to_path_buf();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let pipe = format!(
        r"{}{:032x}",
        shekyl_rpc_rendezvous::PIPE_PREFIX,
        (u128::from(std::process::id()) << 96) ^ nanos
    );
    let mut stand_in =
        shekyl_win_sec::OwnerOnlyPipeListener::bind_low_label_for_testing(pipe.clone()).unwrap();
    let count = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&count);
    tokio::spawn(async move {
        while let Ok(connection) = stand_in.accept().await {
            counted.fetch_add(1, Ordering::SeqCst);
            drop(connection);
        }
    });
    let session = shekyl_win_sec::current_logon_sid().unwrap();
    std::fs::write(
        &record,
        shekyl_rpc_rendezvous::Record {
            pipe,
            session: session.as_str().to_owned(),
        }
        .bytes(),
    )
    .unwrap();
    // The stand-in counts a connection on its own task: wait for `at_least`
    // (bounded), then a little longer for any connection beyond it.
    let settled = |at_least: usize| {
        let count = Arc::clone(&count);
        async move {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
            while count.load(Ordering::SeqCst) < at_least && std::time::Instant::now() < deadline {
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            count.load(Ordering::SeqCst)
        }
    };

    let engine = EngineNode::ThisComputer {
        manager: Arc::clone(&dm),
    };
    let Err(words) = make_daemon(&engine, Network::Testnet).await else {
        panic!("a client was built against a failed peer check");
    };
    assert!(
        matches!(
            dm.latched(NetworkType::Testnet),
            Some(shekyl_rpc_client::RpcError::PeerCheck(_))
        ),
        "{words}"
    );
    for _ in 0..3 {
        assert_eq!(own_status(&dm).await, Err(words.clone()));
    }
    assert_eq!(
        dm.own_call::<shekyl_rpc_client::wire::MineStatus>(
            shekyl_rpc_types::kinds::NoParams,
            "the node's miner"
        )
        .await
        .map(drop),
        Err(words.clone())
    );
    assert_eq!(settled(1).await, 1, "one connection for the latch");

    dm.connect_again(NetworkType::Testnet).await;
    assert_eq!(settled(2).await, 2, "and one for the person's re-check");
    assert_eq!(dm.status().await.state, "refused");
}

/// **Only a person's Start re-checks a latched refusal; the app's own
/// start never dials it** (Rick, 2026-12-10, Q2). The app's start meets a
/// failed check: the latch holds it, the node stays idle, nothing is
/// launched. A node of this account then answers there. The app's start
/// again makes no dial and launches nothing; a person's Start makes one
/// dial, which passes and clears the latch, and the node that answered is
/// found, not launched beside. Red edit: in `dial`, re-check for every
/// asker.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn only_a_person_s_start_re_checks_a_latched_refusal() {
    let dir = TestDir::new("latch-start");
    let env = LaunchEnv {
        // A program that is never run: the test fails if anything launches.
        program: Some(dir.0.join("no-node-here")),
        ..nowhere(&dir.0)
    };
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), env);
    let socket = owner_socket(&dm);
    not_a_node(&socket);

    dm.start(NetworkType::Testnet).await;
    let status = dm.status().await;
    assert_eq!(status.state, "refused", "{status:?}");
    let count = counting_node(&socket);

    dm.start(NetworkType::Testnet).await;
    assert_eq!(
        dials(&count),
        0,
        "the app's own start dialled a latched address"
    );
    assert_eq!(dm.status().await.state, "refused");

    dm.start_again().await;
    assert_eq!(dials(&count), 1, "a person's Start re-checks once");
    let status = dm.status().await;
    assert_eq!(status.state, "found", "{status:?}");
    assert!(dm.launched().is_empty(), "nothing is launched");
}

/// **A person's Start that meets the failed check again launches nothing
/// and keeps the latch** (Rick, 2026-12-10, Q2). Red edit: in
/// `start_waiting_locked`, launch on `Standing::Latched` as on
/// `Standing::Nothing`.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn a_person_s_start_that_meets_the_check_again_launches_nothing() {
    let dir = TestDir::new("latch-start-again");
    let env = LaunchEnv {
        program: Some(dir.0.join("no-node-here")),
        ..nowhere(&dir.0)
    };
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), env);
    not_a_node(&owner_socket(&dm));
    dm.start(NetworkType::Testnet).await;
    let first = dm.status().await;
    assert_eq!(first.state, "refused");

    dm.start_again().await;
    assert_eq!(dm.status().await, first, "the latch stands, in its words");
    assert!(dm.launched().is_empty(), "nothing is launched");
}

/// **A person's Start with nothing at the address launches the node, and
/// the latch waits for that node's own check** (Rick, 2026-12-10, Q2). The
/// failed check is latched; what stood there is gone; Start launches the
/// wallet's node. Until that node is ready the latch stands, so nothing
/// reads a node that has not been checked. The check after it is ready is
/// [`crate::live_own_node_tests`]'s. Red edit: in `start_again`, clear the
/// latch at the launch (re-check before the node is ready).
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn a_person_s_start_with_nothing_there_launches_and_keeps_the_latch_until_ready() {
    let dir = TestDir::new("latch-start-launch");
    let env = LaunchEnv {
        program: Some(hung_node(&dir.0)),
        ..nowhere(&dir.0)
    };
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), env);
    let socket = owner_socket(&dm);
    not_a_node(&socket);
    dm.start(NetworkType::Testnet).await;
    assert_eq!(dm.status().await.state, "refused");
    std::fs::remove_file(&socket).unwrap();

    dm.start_again().await;
    assert_eq!(
        dm.launched(),
        vec![NetworkType::Testnet],
        "the node is launched"
    );
    let status = dm.status().await;
    assert_eq!(status.state, "refused", "{status:?}");
    assert!(
        status.can_force_stop,
        "the launched node is the wallet's own"
    );
    dm.force_stop().await.expect("the hung node is stopped");
}
