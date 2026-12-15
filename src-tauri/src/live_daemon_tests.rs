// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The wallet's daemon reads against a running `shekyld`: the sidecar this
//! build bundles, started the way the wallet starts it.
//!
//! `#[ignore]`: the fast CI job has no daemon. The release job places
//! core's gitian `shekyld` in `binaries/` and runs these with `--ignored`,
//! so every release dry run checks the wallet against the daemon it ships
//! with, not against vectors alone. Run locally by placing a `shekyld`
//! built from the paired core at `binaries/shekyld-<target triple>`.

use std::ffi::OsString;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use shekyl_engine_core::Network;
use shekyl_rpc_client::wire::block::{BlockSelect, HeaderSelect};
use shekyl_rpc_client::wire::chain::CurveSelect;
use shekyl_rpc_client::wire::shared::Selector;
use shekyl_rpc_client::wire::{
    BlockHeaderShow, CurveShow, DaemonStatus, MineStatus, ShardCoverage, Version,
};
use shekyl_rpc_client::Rpc;
use shekyl_rpc_transport::local::LocalTarget;
use shekyl_rpc_types::kinds::NoParams;
use shekyl_rpc_types::wire::rpc::{CeilingWord, ClientCeiling};

use crate::account_root::AccountRoot;
use crate::daemon_manager::{sidecar_args, DaemonConfig, LaunchNames};
use crate::node_link::{Door, NodeLink, Pointed};
use crate::remote_node::{RemoteInput, RemoteNode};
use crate::state::NetworkType;

/// The bundled sidecar: the one non-empty `binaries/shekyld-*` (CI's
/// placeholder is empty).
pub(crate) fn sidecar() -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
    let found: Vec<PathBuf> = std::fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("shekyld-"))
                && std::fs::metadata(p).is_ok_and(|m| m.len() > 0)
        })
        .collect();
    assert_eq!(
        found.len(),
        1,
        "exactly one bundled shekyld in {}: {found:?}",
        dir.display()
    );
    found.into_iter().next().unwrap()
}

/// A running daemon, stopped and its directory removed on drop.
struct Daemon {
    child: Child,
    /// The node's owner's leg.
    owner: LocalTarget,
    /// The node's own instance on Windows, whose record the guard removes:
    /// the guard kills the node, and a killed node leaves its record.
    instance: Option<String>,
    dir: PathBuf,
    /// The channel listener, for a node started with one (`start`). A node
    /// the wallet launches has none: it is read over its owner's leg.
    channel: Option<std::net::SocketAddr>,
}

impl Daemon {
    /// Call `M` on the owner's leg: the node's operator, on its computer
    /// (exporting the bundle, enrolling a key), and the harness's reads of
    /// the node it started. These are not the wallet's calls, so they are
    /// not spelled as one: `grant_reach_tests` reads `call::<` sites as the
    /// wallet's.
    async fn on_owner_leg<M>(&self, request: M::Request) -> M::Reply
    where
        M: shekyl_rpc_client::RpcMethod,
        M::Request: Send + 'static,
        M::Reply: Send + 'static,
    {
        let owner = self.owner.clone();
        tokio::task::spawn_blocking(move || {
            owner.call::<M>(&request, shekyl_rpc_transport::local::CALL_WITHIN)
        })
        .await
        .unwrap()
        .unwrap_or_else(|e| panic!("{} on the owner's leg: {e}", M::NAME))
    }

    /// The node on another computer as the wallet names it: this node's
    /// channel listener, its bundle as its operator exports it, imported
    /// into `root`'s settings, and the key of `root`'s account. Nothing is
    /// enrolled here.
    async fn named_in(&self, root: &AccountRoot) -> RemoteNode {
        let exported = self
            .on_owner_leg::<shekyl_rpc_client::wire::RpcBundleShow>(NoParams)
            .await;
        let settings = root.settings_dir().unwrap();
        std::fs::create_dir_all(&settings).unwrap();
        let file = settings.join("from-operator.txt");
        std::fs::write(
            &file,
            shekyl_rpc_transport::channel::bundle_text(&exported.bundle.0),
        )
        .unwrap();
        crate::remote_node::import_bundle(&settings, Network::Regtest, &file).unwrap();
        let input = RemoteInput {
            endpoint: self.channel.expect("a channel listener").to_string(),
            socks: None,
        };
        RemoteNode::named(&input, root, Network::Regtest).unwrap()
    }

    /// Enroll `fingerprint` (hex) with `ceiling`, or set its ceiling when
    /// `set`, as the operator's command does.
    async fn enroll(&self, fingerprint: &str, ceiling: &[CeilingWord], set: bool) {
        let request = ClientCeiling {
            fingerprint: shekyl_rpc_types::hash::HashHex::from_hex(fingerprint).unwrap(),
            ceiling: ceiling.to_vec(),
        };
        if set {
            self.on_owner_leg::<shekyl_rpc_client::wire::RpcClientSet>(request)
                .await;
        } else {
            self.on_owner_leg::<shekyl_rpc_client::wire::RpcClientAdd>(request)
                .await;
        }
    }
}

impl Drop for Daemon {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(instance) = &self.instance {
            crate::daemon_manager::remove_test_records(instance);
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// A fresh directory for one run's node, in core's fixture root
/// (`~/.shekyl-test/<pid>-gui-<n>` on Unix): the daemon refuses a data
/// directory under one another account can write, `/tmp` included, and a
/// test gets no exception. The name is this process's id and a count of
/// the directories it has made. Never the clock: the tests start together,
/// macOS's clock ticks in microseconds, and two tests that drew one name
/// shared a directory, which the first to finish removed under the other
/// (a different test failed each macOS run, with an empty log or a missing
/// directory).
pub(crate) fn run_dir() -> PathBuf {
    static MADE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = MADE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = shekyl_os_account::test_fixture::path(&format!("gui-{n}"))
        .expect("the account's test fixture root");
    // A directory an earlier process with this id left behind is not this
    // run's.
    drop(std::fs::remove_dir_all(&dir));
    shekyl_os_account::create_account_dir_all(&dir).unwrap();
    dir
}

/// The run's directories: the node's socket directory (Unix), owner-only
/// as the daemon requires, and the wallet's settings directory.
pub(crate) fn socket_dir(dir: &Path) -> PathBuf {
    let s = dir.join("s");
    std::fs::create_dir_all(&s).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&s, std::fs::Permissions::from_mode(0o700)).unwrap();
    }
    s
}

/// A free loopback port.
pub(crate) fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .expect("a free loopback port")
        .port()
}

/// Regtest with no network, with a channel listener on loopback: the node
/// on another computer, as the wallet reaches one. The wallet has no
/// regtest network, so this is the harness's own command line for the
/// channel tests.
async fn start() -> Daemon {
    let port = free_port();
    let dir = run_dir();
    let mut args: Vec<OsString> = ["--network", "regtest"].map(OsString::from).into();
    args.push("--rpc-listen".into());
    args.push(format!("127.0.0.1:{port}").into());
    args.push("--data-dir".into());
    args.push(dir.join("data").into());
    let owner = owner_of(Network::Regtest, &dir, port);
    let mut d = launch(args, dir, port, owner).await;
    d.channel = Some(std::net::SocketAddr::from(([127, 0, 0, 1], port)));
    d
}

/// The owner's leg of a test node on `network` in `dir`: its own socket
/// directory (Unix) or instance (Windows).
fn owner_of(network: Network, dir: &Path, port: u16) -> LocalTarget {
    LocalTarget::test_override(
        network,
        &crate::daemon_manager::test_instance_of(
            cfg!(windows)
                .then(|| crate::daemon_manager::test_instance(port))
                .as_deref(),
        ),
        cfg!(unix).then(|| socket_dir(dir)).as_deref(),
        None,
    )
}

/// The node the wallet launches on `network`: `daemon_manager::sidecar_args`
/// itself, with a configured data directory and no traffic (no clearnet, no
/// Tor), so the chain is its genesis block alone. It opens no view listener,
/// as the wallet's node does not: it is read over its owner's leg.
async fn start_on(network: NetworkType) -> Daemon {
    let port = free_port();
    let dir = run_dir();
    let config = DaemonConfig {
        data_dir: Some(dir.join("data").to_string_lossy().into_owned()),
        ..DaemonConfig::default()
    };
    let args = sidecar_args(&config, network, &LaunchNames::default());
    let owner = owner_of(network.network(), &dir, port);
    launch(args, dir, port, owner).await
}

/// Launch the node and wait until it answers on its owner's leg.
async fn launch(mut args: Vec<OsString>, dir: PathBuf, port: u16, owner: LocalTarget) -> Daemon {
    args.extend(["--clearnet", "off", "--tor", "off", "--log-file"].map(OsString::from));
    args.push(dir.join("shekyld.log").into());
    // Its own socket directory (Unix), so two tests' nodes on one network
    // never meet at the account's rendezvous, where the second would refuse
    // its start. Windows refuses a socket directory and the account's
    // rendezvous folder cannot be moved: there the node is an instance of
    // the test's own, and its record is removed when the guard goes.
    let instance = cfg!(windows).then(|| crate::daemon_manager::test_instance(port));
    if cfg!(unix) {
        args.push("--rpc-socket-dir".into());
        args.push(socket_dir(&dir).into());
    }
    if let Some(instance) = &instance {
        args.push("--instance".into());
        args.push(instance.into());
    }
    let mut command = Command::new(sidecar());
    command
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    // Under the process's one spawn lock, as every spawn is in a process
    // that hands a node its owning connection.
    let child =
        shekyl_spawn::spawn_lock::with(|| command.spawn()).expect("the bundled shekyld starts");
    let daemon = Daemon {
        child,
        instance,
        dir,
        channel: None,
        owner,
    };
    let deadline = Instant::now() + Duration::from_secs(60);
    while Instant::now() < deadline {
        let owner = daemon.owner.clone();
        let answered = tokio::task::spawn_blocking(move || {
            owner.call::<Version>(&NoParams, shekyl_rpc_transport::local::CALL_WITHIN)
        })
        .await
        .is_ok_and(|reply| reply.is_ok());
        if answered {
            return daemon;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    // The directory goes with the guard, so the log's tail rides in the
    // message.
    let log = std::fs::read_to_string(daemon.dir.join("shekyld.log")).unwrap_or_default();
    let tail: Vec<&str> = log.lines().rev().take(20).collect();
    panic!(
        "the bundled shekyld did not answer its version read within 60 s; its log ends:\n{}",
        tail.into_iter().rev().collect::<Vec<_>>().join("\n")
    );
}

/// The daemon takes a run's directory as its data directory. Not ignored:
/// the tests that start a node run only in the release job, so a directory
/// the daemon has come to refuse would otherwise first show at a release.
/// Red edit: make `run_dir` a directory under `/tmp`.
#[test]
fn a_run_directory_is_one_the_daemon_accepts() {
    let dir = run_dir();
    let taken = shekyl_daemon_config::Lock::take(&dir.join("data"));
    let refusal = taken.as_ref().err().map(ToString::to_string);
    drop(taken);
    drop(std::fs::remove_dir_all(&dir));
    assert_eq!(refusal, None, "the daemon refuses {}", dir.display());
}

/// The node the wallet launches runs the wallet's network, on every
/// network: its own `version` read names it. Red edit: drop `--network`
/// from `sidecar_args` (every node then runs mainnet).
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the bundled shekyld sidecar"]
async fn the_wallet_s_node_runs_the_wallet_s_network() {
    for network in NetworkType::ALL {
        let d = start_on(network).await;
        let version = d.on_owner_leg::<Version>(NoParams).await;
        assert_eq!(version.network, network.network(), "{}", network.as_str());
    }
}

/// **A node on another computer, over the channel, as the wallet reads
/// it.** Before its operator enrolls this account's key, the first read is
/// refused with the command that enrolls it, and the held channel asks no
/// more until the person connects again. Enrolled with the `wallet`
/// preset, every read the wallet makes decodes from the bundled daemon over
/// that channel (core RT-W12, D1 and D5). Red edits: in `channel_words`,
/// drop the command from `NotEnrolled`; in `NodeLink::transport`, build a
/// new transport per call (the read after the enrollment then succeeds
/// without a reconnect, which the second assertion forbids).
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the bundled shekyld sidecar"]
async fn a_node_on_another_computer_is_read_over_its_channel_once_enrolled() {
    let d = start().await;
    let root = AccountRoot::Ready(d.dir.join("root"));
    let remote = d.named_in(&root).await;
    let access =
        crate::remote_node::key_access(Network::Regtest, remote.key_file().unwrap()).unwrap();
    let door = Pointed {
        door: Door::Remote(remote, Network::Regtest),
        generation: 0,
    };
    let link = NodeLink::default();

    let refused = crate::node_link::call::<DaemonStatus>(&link, &door, NoParams, "the status")
        .await
        .expect_err("a key the node has not enrolled");
    assert!(refused.words.ends_with(&access.command), "{refused:?}");

    d.enroll(&access.fingerprint, &[CeilingWord::Wallet], false)
        .await;
    let still = crate::node_link::call::<DaemonStatus>(&link, &door, NoParams, "the status")
        .await
        .expect_err("the held channel stopped at the refusal and asks no more");
    assert_eq!(still.words, refused.words);

    link.reset().await;
    let status = crate::node_link::call::<DaemonStatus>(&link, &door, NoParams, "the status")
        .await
        .expect("daemon_status over the channel");
    assert!(status.offline, "started with no network");
    let tip = HeaderSelect(BlockSelect {
        select: Selector::Tip,
        pow: false,
        prune: None,
    });
    let header = crate::node_link::call::<BlockHeaderShow>(&link, &door, tip, "the last block")
        .await
        .expect("block_header_show at the tip");
    assert_eq!(header.height, status.height, "the tip the status names");
    crate::node_link::call::<CurveShow>(&link, &door, CurveSelect(Selector::Tip), "the curve")
        .await
        .expect("curve_show at the tip");
    crate::node_link::call::<ShardCoverage>(&link, &door, NoParams, "the shard coverage")
        .await
        .expect("shard_coverage");
}

/// **A node that has not given this wallet `mining-control` says which
/// grant and the operator's exact command** (Rick, 2026-12-04). Enrolled
/// with the `wallet` preset, the mining read is refused with the grant
/// named and the command that adds it to what the node already gives this
/// key. The command, run as printed, gives the grant: after connecting
/// again the read succeeds, through the held channel and through the clone
/// an open wallet's engine took of it before (`make_daemon`), which a
/// reopen in place renews too. Red edits: in `missing_grant`, build the
/// command from the missing grant alone (the operator's other grants would
/// be dropped, and the status read after it is refused); make
/// `NodeLink::reopen` drop the held transport (the engine's clone stays on
/// the old pool, and its mining read is refused).
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the bundled shekyld sidecar"]
async fn a_missing_mining_grant_names_itself_and_the_command_that_adds_it() {
    let d = start().await;
    let root = AccountRoot::Ready(d.dir.join("root"));
    let remote = d.named_in(&root).await;
    let access =
        crate::remote_node::key_access(Network::Regtest, remote.key_file().unwrap()).unwrap();
    let door = Pointed {
        door: Door::Remote(remote, Network::Regtest),
        generation: 0,
    };
    let link = NodeLink::default();
    d.enroll(&access.fingerprint, &[CeilingWord::Wallet], false)
        .await;
    let engine = link.transport(&door).await.expect("the engine's clone");

    let refused = crate::node_link::call::<MineStatus>(&link, &door, NoParams, "mining")
        .await
        .expect_err("mine_status is outside the wallet preset");
    let missing = refused.missing.expect("the grant is named");
    assert_eq!(missing.grant, "mining-control");
    // The owner's line with no ceiling yet, then the ceiling it names.
    let prefix = format!(
        "{} ",
        shekyl_rpc_types::operator::Command::ClientSet {
            fingerprint: &access.fingerprint,
            ceiling: shekyl_rpc_types::operator::Ceiling::Grants(
                shekyl_rpc_grants::GrantSet::EMPTY
            ),
        }
        .invocation(Network::Regtest)
    );
    let words: Vec<CeilingWord> = missing
        .command
        .strip_prefix(&prefix)
        .unwrap_or_else(|| panic!("{}", missing.command))
        .split(" --ceiling ")
        .map(|w| w.trim_start_matches("--ceiling ").trim())
        .map(|w| CeilingWord::from_name(w).unwrap_or_else(|| panic!("{w:?}")))
        .collect();
    assert!(words.contains(&CeilingWord::MiningControl), "{words:?}");

    d.enroll(&access.fingerprint, &words, true).await;
    link.reopen().await;
    crate::node_link::call::<MineStatus>(&link, &door, NoParams, "mining")
        .await
        .expect("mine_status once the command has run");
    engine
        .call::<MineStatus>(NoParams)
        .await
        .expect("the engine's clone reads under the new grant");
    crate::node_link::call::<DaemonStatus>(&link, &door, NoParams, "the status")
        .await
        .expect("the grants the node gave before are kept");
}

/// The wallet's own pathway against the bundled node: a wallet created
/// through `EngineSession` refreshes, and on a chain that is its genesis
/// block alone it has scanned nothing (a wallet starts from genesis and scans
/// from block 1, `local_refresh.rs`), so its count is 0 and the page says
/// "nothing scanned yet" beside the node's block 0.
///
/// What this cannot show is a synced wallet naming its node's block past
/// genesis: that needs blocks, the levers that make them serve only regtest
/// (NI-R6), and the wallet has no regtest network. That equality is held by
/// `blockNumberOfCount`'s tests (1200 blocks end at block 1199), the chain
/// read's vector test (tip 1199 shows 1199) and core's
/// `synced_count_is_the_daemon_count_of_the_scanned_chain`.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the bundled shekyld sidecar"]
async fn a_wallet_on_a_genesis_only_chain_has_scanned_nothing() {
    let d = start_on(NetworkType::Testnet).await;
    let wallets = d.dir.join("wallets");
    // A throwaway wallet in the run's own directory: its password is made
    // per run, never written into the source.
    let password = format!(
        "live-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let mut session = crate::engine_session::EngineSession::new();
    session
        .create(
            &wallets,
            "live",
            &password,
            NetworkType::Testnet,
            &crate::engine_daemon::EngineNode::Owner(d.owner.clone()),
        )
        .await
        .expect("a wallet created against the bundled node");
    let shared = session.shared_engine().expect("the wallet is open");
    // Create returns while its catch-up holds the refresh slot. Join that
    // one, then start the refresh this test checks.
    session.finish_catch_up().await;
    let summary = shekyl_engine_core::Engine::start_refresh(
        shared.clone(),
        shekyl_engine_core::RefreshOptions::default(),
    )
    .await
    .expect("a refresh starts")
    .join()
    .await
    .expect("the wallet refreshes against the bundled node");
    let synced = shared
        .read()
        .await
        .ledger()
        .ledger
        .synced_count()
        .expect("a chain count")
        .to_raw();
    let status = d.on_owner_leg::<DaemonStatus>(NoParams).await;
    assert_eq!(status.height.0, 0, "no traffic: the chain is genesis alone");
    assert_eq!(summary.blocks_processed, 0, "nothing past genesis to scan");
    assert_eq!(synced, 0, "the wallet's count: nothing scanned");
    // A close waits for every holder of the engine: this test's is the last.
    drop(shared);
    session.close().await.expect("the wallet closes");
}
