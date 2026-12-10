// Copyright (c) 2026, The Shekyl Foundation
// BSD-3-Clause license (see LICENSE)

use super::*;
use shekyl_engine_core::Network;

fn config(data_dir: Option<&str>) -> DaemonConfig {
    DaemonConfig {
        data_dir: data_dir.map(str::to_owned),
        ..DaemonConfig::default()
    }
}

fn names(tor_file: Option<PathBuf>) -> LaunchNames {
    LaunchNames {
        tor_file,
        ..LaunchNames::default()
    }
}

#[test]
fn the_sidecar_names_the_bundled_tor() {
    let tor = bundled_tor(Path::new("/res"));
    let args = sidecar_args(
        &config(None),
        NetworkType::Testnet,
        &names(Some(tor.clone())),
    );
    let want: Vec<OsString> = [
        "--config-file",
        "none",
        "--network",
        "testnet",
        "--clearnet-listen",
        "none",
        "--tor-file",
    ]
    .iter()
    .map(OsString::from)
    .chain([tor.clone().into_os_string()])
    .collect();
    assert_eq!(args, want);
    assert_eq!(tor, Path::new("/res").join("tor").join(TOR_FILE));
}

/// Every network's launch reads no configuration file, names that
/// network, and opens no view listener. `config-file none` keeps the node
/// to this command line and the daemon's defaults, whatever a service
/// install keeps in the shared file (Rick, 2026-11-18); the wallet and its
/// engine read the node over its owner's leg (Rick, 2026-11-18), and the
/// daemon's default is no view listener. Red edits: drop `--config-file
/// none` (a service install's `tor-file` then refuses the GUI's `tor
/// operator`); drop `--network` (the node then runs mainnet whatever the
/// wallet's network); pass `--rpc-view-listen`.
#[test]
fn the_launch_reads_no_file_and_carries_the_wallet_s_network_and_no_view_listener() {
    for net in NetworkType::ALL {
        let args = sidecar_args(&config(None), net, &names(None));
        assert_eq!(
            args[..4],
            [
                OsString::from("--config-file"),
                OsString::from("none"),
                OsString::from("--network"),
                OsString::from(net.as_str())
            ]
        );
        assert!(!args.iter().any(|a| a == "--rpc-view-listen"), "{args:?}");
    }
    assert_eq!(
        NetworkType::default(),
        NetworkType::Mainnet,
        "Rick, 2026-11-13"
    );
}

/// A configured data directory is per network: the root for mainnet,
/// the network's subdirectory from core's row otherwise, so a switch
/// never points two networks at one store.
#[test]
fn a_configured_data_dir_is_per_network() {
    let root = Path::new("/data");
    let dirs: Vec<PathBuf> = NetworkType::ALL
        .iter()
        .map(|n| data_dir_for(root, *n))
        .collect();
    for (n, dir) in NetworkType::ALL.iter().zip(&dirs) {
        let want = n
            .network()
            .subdirectory()
            .map_or_else(|| root.to_path_buf(), |sub| root.join(sub));
        assert_eq!(*dir, want);
    }
    let distinct: std::collections::BTreeSet<_> = dirs.iter().collect();
    assert_eq!(
        distinct.len(),
        dirs.len(),
        "one store per network: {dirs:?}"
    );
    let args = sidecar_args(&config(Some("/data")), NetworkType::Testnet, &names(None));
    let at = args.iter().position(|a| a == "--data-dir").unwrap();
    assert_eq!(
        PathBuf::from(&args[at + 1]),
        data_dir_for(root, NetworkType::Testnet)
    );
}

/// The node follows a switch only while no wallet of another network is
/// open: a wallet of one network never gets a node of another.
#[test]
fn a_wallet_of_one_network_never_gets_a_node_of_another() {
    assert!(may_switch(None, NetworkType::Testnet).is_ok());
    assert!(may_switch(Some(Network::Testnet), NetworkType::Testnet).is_ok());
    let refused = may_switch(Some(Network::Testnet), NetworkType::Mainnet).unwrap_err();
    assert!(
        refused.contains("Close it before switching to mainnet"),
        "{refused}"
    );
}

#[test]
fn without_a_resource_directory_no_tor_file_is_named() {
    let args = sidecar_args(&config(None), NetworkType::Mainnet, &names(None));
    assert!(!args.iter().any(|a| a == "--tor-file"));
}

/// A path that is not a non-empty file is not named. Naming a missing Tor
/// makes the node hold its own transactions.
#[test]
fn a_missing_or_empty_bundled_file_is_not_named() {
    assert!(bundled_file(PathBuf::from("/no/such/shekyl-bundled-tor")).is_none());
    let dir = std::env::temp_dir();
    let empty = dir.join(format!("shekyl-bundled-empty-{}", std::process::id()));
    let present = dir.join(format!("shekyl-bundled-present-{}", std::process::id()));
    std::fs::write(&empty, b"").unwrap();
    std::fs::write(&present, b"tor").unwrap();
    assert!(bundled_file(empty.clone()).is_none());
    assert_eq!(
        bundled_file(present.clone()).as_deref(),
        Some(present.as_path())
    );
    std::fs::remove_file(&empty).ok();
    std::fs::remove_file(&present).ok();
}

/// The miner's address rides the launch line: the daemon reads it only
/// at its start. And the wallet's launch never opens an admin listener:
/// its own calls go over the owner's leg.
#[test]
fn the_launch_names_the_mining_address_and_no_admin_listener() {
    let args = sidecar_args(
        &config(None),
        NetworkType::Testnet,
        &LaunchNames {
            mine_address: Some("SKL1abc".to_owned()),
            ..LaunchNames::default()
        },
    );
    let at = args.iter().position(|a| a == "--mine-address").unwrap();
    assert_eq!(args[at + 1], OsString::from("SKL1abc"));
    // The daemon has no plaintext admin listener to turn off (RT-W12): the
    // wallet reads its own node over the owner's leg, and passing the
    // retired option would be refused.
    assert!(!args.iter().any(|a| a == "--rpc-admin-listen"), "{args:?}");
    // No inbound clearnet listener (Rick, 2026-11-17).
    let listen = args.iter().position(|a| a == "--clearnet-listen").unwrap();
    assert_eq!(args[listen + 1], OsString::from("none"));
    // Turned on in Settings, the node keeps the daemon's own listener on
    // the network's peer port: the launch names none. Red edit: push
    // `--clearnet-listen none` whatever the setting.
    let on = DaemonConfig {
        clearnet_inbound: true,
        ..DaemonConfig::default()
    };
    let args = sidecar_args(&on, NetworkType::Testnet, &LaunchNames::default());
    assert!(!args.iter().any(|a| a == "--clearnet-listen"), "{args:?}");
    // A settings file from before the setting reads as off.
    let old: DaemonConfig = serde_json::from_str(r#"{"data_dir": null}"#).unwrap();
    assert!(!old.clearnet_inbound);
    assert!(
        !args.iter().any(|a| a == "--owning-connection"),
        "the launcher's"
    );
}

/// An old settings file that still carries the keep-running key loads:
/// the key is not a setting any more, and is not an error either.
#[test]
fn a_settings_file_with_the_retired_key_still_loads() {
    let config: DaemonConfig =
        serde_json::from_str(r#"{"keep_running_on_exit": true, "data_dir": "/d"}"#).unwrap();
    assert_eq!(config.data_dir.as_deref(), Some("/d"));
}

/// A test's own directory, removed when it goes, with a socket directory
/// `s` that is the account's alone on Unix.
struct TestDir(PathBuf);

impl TestDir {
    fn new(what: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "shekyl-gui-{what}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(dir.join("s")).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir.join("s"), std::fs::Permissions::from_mode(0o700))
                .unwrap();
        }
        Self(dir)
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        drop(std::fs::remove_dir_all(&self.0));
    }
}

/// A launch environment whose "this computer" is `dir`'s own: its socket
/// directory `s` (an instance of its own on Windows), and a service
/// rendezvous `services` that holds no record until a test writes one. No
/// test then reads the rendezvous of the account or the machine it runs on.
fn nowhere(dir: &Path) -> LaunchEnv {
    LaunchEnv {
        socket_dir: cfg!(unix).then(|| dir.join("s")),
        instance: cfg!(windows).then(|| format!("t{}", std::process::id() % 60_000)),
        service_rendezvous: Some(dir.join("services")),
        ..LaunchEnv::default()
    }
}

/// **A service on this network: no node is launched, and the wallet reads
/// the service over its channel** (Rick, 2026-11-18; core RT-W12 D1). A
/// service's rendezvous record is there, and no node of this account
/// answers at "this computer": the wallet starts no node beside the service
/// (none is launched), says so, and every read goes to the service's door,
/// the channel with this account's key, never the owner's leg. Red edits:
/// in `start_waiting_locked`, launch on `LocalFault::Service` as on
/// `NotRunning` (a node is launched beside the service); in
/// `daemon_rpc::node_door`, drop the service door (the reads go to the
/// owner's leg, which a service does not serve). Unix: the test names its
/// own socket directory.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn a_service_on_the_network_launches_no_node_and_is_read_over_its_channel() {
    use shekyl_rpc_rendezvous::{service_record_path, Instance, ServiceRecord};
    let dir = TestDir::new("service");
    let services = dir.0.join("services");
    std::fs::create_dir_all(&services).unwrap();
    let network = NetworkType::Testnet;
    std::fs::write(
        service_record_path(
            &services,
            &network.network().network_id(),
            &Instance::Default,
        ),
        ServiceRecord {
            channel: None,
            view: Some("127.0.0.1:12030".parse().unwrap()),
        }
        .bytes(),
    )
    .unwrap();
    let env = LaunchEnv {
        // A program that is never run: the test fails if anything launches.
        program: Some(dir.0.join("no-node-here")),
        tor_file: None,
        service_rendezvous: Some(services),
        socket_dir: Some(dir.0.join("s")),
        instance: None,
        extra_args: Vec::new(),
    };
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), env);
    dm.start(network).await;

    let status = dm.status().await;
    assert_eq!(status.state, "service", "{status:?}");
    assert!(
        dm.launched().is_empty(),
        "no node is launched beside a service"
    );
    assert_eq!(status.message.as_deref(), Some(SERVICE_WORDS));

    let state = crate::state::AppState::on(
        network,
        crate::gui_config::Store::none(),
        crate::account_root::AccountRoot::NoHome,
    );
    let crate::daemon_rpc::NodeDoor::Channel(pointed) =
        crate::daemon_rpc::node_door(&state, &dm).await
    else {
        panic!("a service is read over its channel");
    };
    assert_eq!(
        pointed.door,
        crate::node_link::Door::Service(network.network(), None)
    );
    assert!(matches!(
        crate::engine_daemon::EngineNode::of(&state, &dm).await,
        crate::engine_daemon::EngineNode::Channel { .. }
    ));
}

/// A program that starts and never says it is ready: it ignores its
/// arguments and its owning connection, as a hung node would.
#[cfg(unix)]
fn hung_node(dir: &Path) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let path = dir.join("hung-node");
    std::fs::write(&path, "#!/bin/sh\nexec sleep 600\n").unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path
}

/// **"Stop waiting" ends the wait while a retried launch is in flight**
/// (finding on #71). The wallet waits out a held data directory and its
/// launch never says it is ready. Stop waiting asks the node it just
/// started to stop and shows `stopping` with Force stop, since that node is
/// the wallet's own; it does not stop on the ask, so the person forces it,
/// and the wait ends idle with nothing left running. Red edit: in
/// `launch_waiting_locked`, wait on `ready_or_words` alone (the wait never
/// ends while the launch hangs).
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn stop_waiting_ends_a_wait_whose_launch_never_says_ready() {
    let dir = TestDir::new("hung");
    let env = LaunchEnv {
        program: Some(hung_node(&dir.0)),
        tor_file: None,
        socket_dir: Some(dir.0.join("s")),
        instance: None,
        service_rendezvous: None,
        extra_args: Vec::new(),
    };
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), env);
    // As after a person ended an earlier wait: Retry waits out the held
    // directory again.
    dm.inner.write().await.left_waiting = Some("held".to_owned());
    let retry = {
        let dm = Arc::clone(&dm);
        tokio::spawn(async move { dm.start_again().await })
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    while dm.node_pid().await.is_none() {
        assert!(
            std::time::Instant::now() < deadline,
            "the launch never came"
        );
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    let pid = dm.node_pid().await.expect("the hung node");
    assert!(dm.status().await.can_stop_waiting);

    dm.stop_waiting().await.expect("the wait is ended");
    while dm.status().await.state != "stopping" {
        assert!(
            std::time::Instant::now() < deadline,
            "{:?}",
            dm.status().await
        );
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(dm.status().await.can_force_stop, "the wallet's own node");
    dm.force_stop().await.expect("the person forces it");
    tokio::time::timeout(std::time::Duration::from_secs(20), retry)
        .await
        .expect("the wait ends once the node is gone")
        .unwrap();
    let status = dm.status().await;
    assert_eq!(status.state, "idle", "{status:?}");
    assert_eq!(dm.node_pid().await, None);
    assert!(
        std::fs::metadata(format!("/proc/{pid}")).is_err() || !cfg!(target_os = "linux"),
        "nothing left running"
    );
}

/// **Only a dial that says no node is there lets the wallet start one.**
/// Every fault of core's, each placed: the three that say nothing is there
/// start the wallet's node; a service and a failed check are the latch's
/// (the page reads them from it, never from the state); a node in another
/// session and one that does not answer are `failed`, and nothing is
/// started beside any of them. Red edit: in `standing`, read
/// `LocalFault::Service` as `Standing::Nothing`.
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
        LocalFault::OtherSession,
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

    dm.connect_again().await;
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
/// keeps the latch. The test names an instance of its own, so no other
/// test's manager reads or removes its record. Red edit: in
/// `engine_transport`, give the engine a connection of its own
/// (`LocalRpc::new(self.target(network))`).
#[cfg(windows)]
#[tokio::test(flavor = "multi_thread")]
async fn on_windows_a_latched_refusal_is_one_connection_for_every_side() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use crate::engine_daemon::{make_daemon, EngineNode};

    let dir = TestDir::new("latch-windows");
    // An instance of its own: every other test's manager names the
    // process's (`nowhere`) and removes its records when it goes, which
    // would take this test's record away mid-test, and this record would
    // stand at the others' "this computer".
    let dm = running_on_testnet(
        &dir,
        LaunchEnv {
            instance: Some(format!("latch-{}", std::process::id() % 100_000)),
            ..nowhere(&dir.0)
        },
    )
    .await;
    let record = dm
        .target(Network::Testnet)
        .path()
        .expect("a test instance's record")
        .to_path_buf();
    let rendezvous = record.parent().expect("the rendezvous directory");
    assert!(
        rendezvous.is_dir(),
        "{} is the daemon's to make, with its own descriptor; start a node of this account \
         once on this host first",
        rendezvous.display()
    );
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

    dm.connect_again().await;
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

/// **Start mining pays the open wallet, and with none open it says so.**
/// The manager reads the wallet open when the start runs; with none, the
/// miner is not started and nothing is launched. Red edit: in
/// `start_mining`, start the miner without an open wallet.
#[tokio::test]
async fn start_mining_needs_an_open_wallet() {
    use shekyl_rpc_client::wire::node::{AutoWord, Threads};
    let dm = DaemonManager::new(
        Ok(std::env::temp_dir().join("shekyl-gui-none")),
        LaunchEnv::default(),
    );
    let refused = dm
        .start_mining(NetworkType::Mainnet, Threads::Auto(AutoWord::Auto))
        .await
        .expect_err("no wallet is open");
    assert_eq!(refused, payout::NO_WALLET_TO_PAY);
    assert!(dm.launched().is_empty());
    assert!(
        !dm.runs_the_saved_settings().await,
        "no node runs, so no setting is applied"
    );
}

/// **Start mining on a network the node does not run yet is refused as
/// the node starting, and the node of the network before is left alone**
/// (Bugbot on #110). The wallet was switched to testnet, and a wallet
/// opened there, before the relaunch moved the node off mainnet. The start
/// is refused in the node-starting words, and mainnet's node is neither
/// stopped nor started: nothing is launched, the manager still runs
/// mainnet, and no miner address is set. Red edit: in `start_mining`, drop
/// the check of the network.
#[tokio::test(flavor = "multi_thread")]
async fn start_mining_waits_for_the_node_of_its_network() {
    use shekyl_rpc_client::wire::node::{AutoWord, Threads};
    let dir = TestDir::new("mine-network");
    let env = LaunchEnv {
        // A program that is never run: the test fails if anything launches.
        program: Some(dir.0.join("no-node-here")),
        ..nowhere(&dir.0)
    };
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), env);
    {
        let mut inner = dm.inner.write().await;
        inner.network = NetworkType::Mainnet;
        inner.state = NodeState::Running;
        inner.open_wallet = Some("a testnet wallet's address".to_owned());
    }
    assert_eq!(
        dm.start_mining(NetworkType::Testnet, Threads::Auto(AutoWord::Auto))
            .await
            .expect_err("the testnet node has not started"),
        NODE_STARTING
    );
    assert!(dm.launched().is_empty(), "nothing is started");
    let inner = dm.inner.read().await;
    assert_eq!(inner.network, NetworkType::Mainnet);
    assert_eq!(
        inner.state,
        NodeState::Running,
        "mainnet's node is not stopped"
    );
    assert_eq!(inner.mine_address, None, "no miner address is set");
}

/// **Two settings changed at once both stick** (finding on #73). A Tor fix
/// and the clearnet listener are changed from two tasks at once, many
/// times over; every change is read, made and saved under one lock, so
/// neither saves a copy that undoes the other, in memory or on disk. A
/// change that leaves the settings as they were saves nothing. Red edit:
/// in `change_config`, read the settings under a read lock and save under
/// a separate write (the old `config()` then `update_config`); one task's
/// last change is then lost.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_settings_changed_at_once_both_stick() {
    let dir = std::env::temp_dir().join(format!(
        "shekyl-gui-settings-{}-{}",
        std::process::id(),
        crate::engine_session::test_password()
    ));
    let dm = DaemonManager::new(Ok(dir.clone()), LaunchEnv::default());
    let fix = crate::tor_fix::TorFix::ClearnetOnly;
    let tor = {
        let dm = Arc::clone(&dm);
        let fix = fix.clone();
        tokio::spawn(async move {
            for i in 0..200 {
                let set = (i % 2 == 1).then(|| fix.clone());
                dm.change_config(|c| c.tor_fix = set).await.unwrap();
                tokio::task::yield_now().await;
            }
        })
    };
    let inbound = {
        let dm = Arc::clone(&dm);
        tokio::spawn(async move {
            for i in 0..200 {
                dm.change_config(|c| c.clearnet_inbound = i % 2 == 1)
                    .await
                    .unwrap();
                tokio::task::yield_now().await;
            }
        })
    };
    tor.await.unwrap();
    inbound.await.unwrap();

    let kept = dm.config().await;
    assert_eq!(kept.tor_fix, Some(fix.clone()), "{kept:?}");
    assert!(kept.clearnet_inbound, "{kept:?}");
    assert_eq!(DaemonConfig::load(&dir), kept, "the file holds both");

    assert!(
        !dm.change_config(|c| c.clearnet_inbound = true)
            .await
            .unwrap(),
        "no change, nothing saved"
    );
    drop(std::fs::remove_dir_all(&dir));
}

/// **Without a settings directory the node has nowhere to keep its
/// settings, so it is not started, and a settings change is refused, both
/// in words that say why**: an account with no home (core rule 83 IG-13: no
/// home, no default paths), and a per-account root the app's start could
/// not make with its protections, which nothing then makes another way.
/// Red edits: in `launch_locked`, fall back to `PathBuf::from(".")` when
/// there is no settings directory (the old Tauri fallback): a node is
/// launched; or read the settings directory off the root's path whatever
/// the start left: the root is made without its protections. The test
/// names its own socket directory (Unix) or instance (Windows), so it
/// never meets a node of the account it runs under; on Windows, the
/// platform whose root carries the owner-only and no-read-up protections,
/// a root not made is the case this pins.
#[tokio::test(flavor = "multi_thread")]
async fn with_no_settings_dir_no_node_starts_and_no_setting_is_kept() {
    use crate::account_root::{AccountRoot, NO_SETTINGS_DIR};

    let dir = TestDir::new("no-home");
    let services = dir.0.join("services");
    std::fs::create_dir_all(&services).unwrap();
    let not_made = dir.0.join("root");
    for root in [
        AccountRoot::NoHome,
        AccountRoot::not_made_at(not_made.clone()),
    ] {
        let env = LaunchEnv {
            // A program that is never run: the test fails if anything launches.
            program: Some(dir.0.join("no-node-here")),
            tor_file: None,
            service_rendezvous: Some(services.clone()),
            socket_dir: cfg!(unix).then(|| dir.0.join("s")),
            instance: cfg!(windows).then(|| format!("nh-{}", std::process::id())),
            extra_args: Vec::new(),
        };
        let words = root.settings_dir().unwrap_err();
        if root == AccountRoot::NoHome {
            assert_eq!(words, NO_SETTINGS_DIR);
        }
        let dm = DaemonManager::new(root.settings_dir(), env);
        dm.start(NetworkType::Testnet).await;

        let status = dm.status().await;
        assert_eq!(status.state, "unavailable", "{status:?}");
        assert_eq!(status.message.as_deref(), Some(words.as_str()));
        assert!(dm.launched().is_empty(), "no node is launched");
        assert_eq!(
            dm.change_config(|c| c.clearnet_inbound = true).await,
            Err(words)
        );
        assert!(!not_made.exists(), "nothing made the root");
    }
}

/// **"This computer" is read where core resolves it on the network the
/// read names, never from the node's state** (finding on #110). A switch
/// of network starts the node after the switch returns, so until then the
/// state is the network before's. Here the state is a node running on
/// mainnet and the wallet reads testnet: with no record at testnet's
/// rendezvous the read is the own node's; with testnet's service record
/// there, it is the service's channel, and the engine reads through the
/// held link; with the latch holding the service and no record, it is the own
/// node's again. The page's connection says the same at each step: the
/// wallet reads its own node, then the service, then its own node again.
/// Red edits: in `node_door`, decide by the latch
/// (`node.latched(on).is_none()` for the rendezvous's answer);
/// in `in_effect`, decide `reads` by a named node alone (Copilot on #110).
#[tokio::test(flavor = "multi_thread")]
async fn this_computer_is_read_where_its_rendezvous_is_now_never_from_the_state() {
    use crate::daemon_connection::{in_effect, NodeReads};
    use crate::daemon_rpc::{node_door, NodeDoor};
    use crate::engine_daemon::EngineNode;
    use crate::node_link::Door;
    use shekyl_rpc_rendezvous::{service_record_path, ServiceRecord};

    let dir = TestDir::new("door-now");
    let services = dir.0.join("services");
    std::fs::create_dir_all(&services).unwrap();
    // The service's record is where this manager looks: under its
    // instance, which on Windows is named.
    let launch = nowhere(&dir.0);
    let instance = test_instance_of(launch.instance.as_deref());
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), launch);
    let state = crate::state::AppState::on(
        NetworkType::Testnet,
        crate::gui_config::Store::none(),
        crate::account_root::AccountRoot::NoHome,
    );
    {
        let mut inner = dm.inner.write().await;
        inner.network = NetworkType::Mainnet;
        inner.state = NodeState::Running;
    }
    assert_eq!(
        node_door(&state, &dm).await,
        NodeDoor::Own(NetworkType::Testnet)
    );
    assert_eq!(in_effect(&state, &dm).await.reads, NodeReads::Own);

    let record = service_record_path(&services, &Network::Testnet.network_id(), &instance);
    std::fs::write(
        &record,
        ServiceRecord {
            channel: None,
            view: None,
        }
        .bytes(),
    )
    .unwrap();
    let NodeDoor::Channel(pointed) = node_door(&state, &dm).await else {
        panic!("testnet's service is read over its channel, whatever the state says");
    };
    assert_eq!(pointed.door, Door::Service(Network::Testnet, None));
    assert_eq!(
        in_effect(&state, &dm).await.reads,
        NodeReads::Service,
        "the page is told the wallet reads the service, which names no node address"
    );
    assert!(
        matches!(
            EngineNode::of(&state, &dm).await,
            EngineNode::Channel { .. }
        ),
        "the engine reads the service through the held link"
    );

    // A person's dial meets the service: testnet's latch holds it.
    assert!(dm.dial(NetworkType::Testnet, Asker::Person).await.is_err());
    assert!(matches!(
        dm.latched(NetworkType::Testnet),
        Some(shekyl_rpc_client::RpcError::Service(_))
    ));
    std::fs::remove_file(&record).unwrap();
    assert_eq!(
        node_door(&state, &dm).await,
        NodeDoor::Own(NetworkType::Testnet),
        "no service at the rendezvous, whatever the latch holds"
    );
    assert_eq!(in_effect(&state, &dm).await.reads, NodeReads::Own);
}

/// **A read of one network is never answered by another network's
/// node.** The wallet's node runs on mainnet, and the wallet was just
/// pointed at testnet, whose node starts once the old one is gone. A read
/// of testnet is told the node is starting, and dials nothing; a read of
/// mainnet dials mainnet's leg. Red edit: in `own_target_on`, drop the
/// check of the network.
#[tokio::test(flavor = "multi_thread")]
async fn a_read_of_a_network_is_never_answered_by_another_network_s_node() {
    use shekyl_rpc_client::wire::DaemonStatus;
    use shekyl_rpc_types::kinds::NoParams;

    let dir = TestDir::new("own-network");
    let dm = DaemonManager::new(Ok(dir.0.join("settings")), nowhere(&dir.0));
    {
        let mut inner = dm.inner.write().await;
        inner.network = NetworkType::Mainnet;
        inner.state = NodeState::Running;
    }
    let read = |network| {
        let dm = Arc::clone(&dm);
        async move {
            dm.own_call_on::<DaemonStatus>(network, NoParams, "the node's status")
                .await
                .expect_err("nothing answers in the test's directory")
        }
    };
    assert_eq!(read(NetworkType::Testnet).await, NODE_STARTING);
    assert_ne!(
        read(NetworkType::Mainnet).await,
        NODE_STARTING,
        "mainnet's leg is dialled, and nothing answers there"
    );
}
