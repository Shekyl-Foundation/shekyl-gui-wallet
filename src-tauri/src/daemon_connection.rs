// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The daemon this wallet talks to: where it points, what pointing there
//! discloses, the key this account presents, and how the node is doing.
//!
//! Carved out of `commands.rs` when the disclosure surface pushed that file
//! back over its ratchet ceiling. They belong together: they are the same
//! question asked several ways, and every one of them reads which node the
//! wallet reads. Splitting by feature is what the ratchet asks for instead
//! of a raised ceiling (`.cursor/rules/227-composition-decomposition.mdc`).

use serde::Serialize;
use tauri::State;

use std::sync::Arc;

use crate::daemon_manager::DaemonManager;
use crate::daemon_rpc;
use crate::remote_node::{NodeAccess, RemoteInput, RemoteNode};
use crate::state::{AppState, NetworkType};
use shekyl_rpc_client::wire::block::{BlockHeader, BlockSelect, HeaderSelect};
use shekyl_rpc_client::wire::chain::{Curve, CurveSelect};
use shekyl_rpc_client::wire::daemon::DaemonStatus as Status;
use shekyl_rpc_client::wire::shared::Selector;
use shekyl_rpc_client::wire::{BlockHeaderShow, CurveShow, DaemonStatus};
use shekyl_rpc_types::kinds::{Duration, NoParams, Withheld};
use shekyl_rpc_types::nullable::Nullable;
use shekyl_units::AtomicUnitsString;

/// Which node the wallet reads, and what reading it discloses, returned to
/// the panel that set it.
///
/// `warnings` is empty for this computer's node, the default. A node on
/// another computer carries core's disclosures for its route (RT-W7): what
/// the network path shows, and that whoever runs that node sees which
/// blocks this wallet asks for and what it broadcasts. The wallet does not
/// refuse it, since the person may well run the far end; it says what is
/// true, where the node was named.
#[derive(Debug, Clone, Serialize)]
pub struct DaemonConnection {
    /// The node on another computer, as the person typed it; `None`: this
    /// computer's node, the one the wallet starts.
    pub remote: Option<RemoteInput>,
    /// Disclosures for a node on another computer; never an assurance,
    /// only ever warnings. None for this computer's node.
    pub warnings: Vec<String>,
    /// The network the wallet is on: the one source for the page, since
    /// the node's own status follows a switch only once it has restarted.
    pub network: &'static str,
    /// Whether a bundle is imported for this network.
    pub bundle_imported: bool,
    /// Which node the wallet reads, resolved as its reads resolve it.
    pub reads: NodeReads,
}

/// Which node the wallet reads: the one it starts, a node on another
/// computer, or this computer's node run as a service. Read from the
/// service's rendezvous now, as each read is ([`crate::daemon_rpc::node_door`]),
/// never from the node's last state. Only the wallet's own node carries the
/// fixes and the launch settings the page shows as in force for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeReads {
    Own,
    Remote,
    Service,
}

/// What a change of node says while a wallet is open. The open wallet's
/// engine keeps the node it was opened on for its scans and its sends, so
/// a change under it would have the status read from one node and the
/// wallet from another.
pub(crate) const NODE_CHANGE_WAITS_FOR_CLOSE: &str =
    "Close the wallet before changing the node it uses: an open wallet keeps the node it was \
     opened on.";

/// The connection in effect, for the page: the network, its node, its
/// bundle and which node it reads, from one read of where the wallet
/// points, so a reply that spans a change never labels one network's node
/// with another network.
pub(crate) async fn in_effect(
    state: &AppState,
    node: &crate::daemon_manager::DaemonManager,
) -> DaemonConnection {
    let crate::state::Pointing {
        network,
        remote,
        generation,
    } = state.pointing().await;
    let reads = match crate::daemon_rpc::door_at(
        crate::state::Pointing {
            network,
            remote: remote.clone(),
            generation,
        },
        state,
        node,
    ) {
        crate::daemon_rpc::NodeDoor::Own(_) => NodeReads::Own,
        crate::daemon_rpc::NodeDoor::Channel(crate::node_link::Pointed {
            door: crate::node_link::Door::Remote(..),
            ..
        }) => NodeReads::Remote,
        crate::daemon_rpc::NodeDoor::Channel(_) => NodeReads::Service,
    };
    DaemonConnection {
        reads,
        warnings: remote
            .as_ref()
            .map(RemoteNode::disclosures)
            .unwrap_or_default(),
        remote: remote.map(|node| node.input),
        network: network.as_str(),
        bundle_imported: state
            .root
            .settings_dir()
            .is_ok_and(|dir| crate::remote_node::bundle_path(&dir, network.network()).is_file()),
    }
}

/// Point the wallet at `network`, and at the node on another computer
/// `remote` names, otherwise at this computer's node. The GUI's own node
/// follows the network: a change relaunches it on the new network. With a
/// wallet open, a change of network or of node is refused: the wallet
/// stays on its network, and its engine on the node it was opened on.
#[tauri::command]
pub async fn set_daemon_connection(
    state: State<'_, AppState>,
    dm: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    network: String,
    remote: Option<RemoteInput>,
) -> Result<DaemonConnection, String> {
    let net = NetworkType::from_name(&network)
        .ok_or("Invalid network: must be mainnet, testnet, or stagenet")?;
    point_at(&state, &dm, net, remote).await
}

/// [`set_daemon_connection`]'s work: the node named (or none), the network,
/// kept for the next launch, the held channel dropped, and the node
/// relaunched on the network.
pub(crate) async fn point_at(
    state: &AppState,
    dm: &std::sync::Arc<crate::daemon_manager::DaemonManager>,
    net: NetworkType,
    remote: Option<RemoteInput>,
) -> Result<DaemonConnection, String> {
    let typed = remote.map(|input| input.trimmed());
    // The session guard, from the check to the reply: no wallet opens
    // between them on the network or the node being replaced, and the reply
    // is the pointing this change left, never a later change's.
    let session = state.engine.lock().await;
    if session.is_open() {
        crate::daemon_manager::may_switch(session.open_network(), net)?;
        let current = state.remote().await.map(|node| node.input);
        if typed != current {
            return Err(NODE_CHANGE_WAITS_FOR_CLOSE.to_owned());
        }
        // The node the open wallet already uses: nothing changes.
        return Ok(in_effect(state, dm).await);
    }
    let remote = match &typed {
        Some(input) => Some(RemoteNode::named(input, &state.root, net.network())?),
        None => None,
    };
    state
        .settings
        .save_connection(net, remote.as_ref().map(|node| &node.input));
    let generation = state.point(net, remote).await;
    state.link.moved_to(generation).await;
    // The relaunch waits for the running node to be gone and the new one to
    // start; the page does not.
    let dm = std::sync::Arc::clone(dm);
    let relaunched = std::sync::Arc::clone(&dm);
    tauri::async_runtime::spawn(async move { relaunched.relaunch(net).await });
    let applied = in_effect(state, &dm).await;
    drop(session);
    Ok(applied)
}

/// What replacing the bundle of the node an open wallet reads says. The
/// bundle is how the wallet knows the node is that node, and the open
/// wallet's engine keeps the connection it opened with the old one.
pub(crate) const BUNDLE_CHANGE_WAITS_FOR_CLOSE: &str =
    "Close the wallet before replacing the bundle of the node it uses: an open wallet keeps the \
     node it was opened on.";

/// Import the bundle a node's operator exported, for `network`, from the
/// file at `path` the person picked. The node is named with it once the
/// endpoint is saved.
#[tauri::command]
pub async fn import_node_bundle(
    state: State<'_, AppState>,
    dm: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    network: String,
    path: String,
) -> Result<DaemonConnection, String> {
    let net = NetworkType::from_name(&network)
        .ok_or("Invalid network: must be mainnet, testnet, or stagenet")?;
    import_for(&state, &dm, net, std::path::Path::new(&path)).await
}

/// [`import_node_bundle`]'s work. A channel opened with a bundle proves the
/// node the bundle names, so once the bundle is replaced the held channel
/// that read it is dropped, and the next read opens one that reads the new
/// bundle. With a wallet open on that node, the import is refused: its
/// engine holds a channel to the node the old bundle names.
pub(crate) async fn import_for(
    state: &AppState,
    node: &crate::daemon_manager::DaemonManager,
    net: NetworkType,
    source: &std::path::Path,
) -> Result<DaemonConnection, String> {
    // The session guard, from the check to the reply: no wallet opens on
    // the old bundle's channel in between, and the reply is read before any
    // change of node can follow the import.
    let session = state.engine.lock().await;
    if session.reads_bundle_of(net.network()) {
        return Err(BUNDLE_CHANGE_WAITS_FOR_CLOSE.to_owned());
    }
    crate::remote_node::import_bundle(&state.root.settings_dir()?, net.network(), source)?;
    state.link.forget_bundle_of(net.network()).await;
    let applied = in_effect(state, node).await;
    drop(session);
    Ok(applied)
}

/// The connection in effect and its disclosures, so a wallet that starts
/// pointed at a node on another computer says so too, not only in the
/// session in which it was named.
#[tauri::command]
pub async fn daemon_connection_disclosures(
    state: State<'_, AppState>,
    dm: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
) -> Result<DaemonConnection, String> {
    Ok(in_effect(&state, &dm).await)
}

/// This account's key for `network`, and the command a node's operator
/// runs to enroll it: read, or made now, without dialling. The network is
/// the one the caller names the key under, not read from the pointing, so
/// a read that crosses a change of network never shows one network's key
/// under another's name.
#[tauri::command]
pub async fn node_access(
    state: State<'_, AppState>,
    network: String,
) -> Result<NodeAccess, String> {
    let net = NetworkType::from_name(&network)
        .ok_or("Invalid network: must be mainnet, testnet, or stagenet")?;
    crate::remote_node::key_access(net.network(), &state.root.client_key_file(net.network())?)
}

/// Connect to the node again, so the next read asks it anew. How an
/// enrollment, or a grant the operator added, is taken up; nothing
/// reconnects by itself.
#[tauri::command]
pub async fn reconnect_node(
    state: State<'_, AppState>,
    dm: State<'_, Arc<DaemonManager>>,
) -> Result<(), String> {
    let network = reconnect(&state).await;
    // "This computer"'s latch on the network the wallet is pointed at is
    // re-checked too: a person's "Connect again" is one of the two acts
    // that may (Rick, 2026-12-10, Q2). The pointed network, never the
    // node's: during a switch the node still runs the old one.
    dm.connect_again(network).await;
    Ok(())
}

/// [`reconnect_node`]'s work. With a wallet open over the held channel,
/// its engine holds a clone of that channel from its open, and the node
/// does not change while it is open: the channel's one pool is renewed in
/// place, for the engine and every other read together. Dropping it
/// instead would leave the engine on the old pool, refused as before,
/// beside a second pool that counts against the same sessions per key.
/// With no wallet on it, the held transport is dropped, and the next read
/// resolves its door again as well.
///
/// Returns the network the wallet is pointed at, read under the same
/// guard: the network whose refusal the person saw.
pub(crate) async fn reconnect(state: &AppState) -> NetworkType {
    // The session guard, from the check to the reconnect: no wallet opens
    // on the channel, or closes, and no change of network lands, in
    // between.
    let session = state.engine.lock().await;
    if session.reads_channel() {
        state.link.reopen().await;
    } else {
        state.link.reset().await;
    }
    let network = state.network().await;
    drop(session);
    network
}

/// What this wallet was told about the node's clock.
///
/// On the daemon wire `clock_behind` is a number of seconds, or `null` when
/// nothing says the clock is behind, and the field is absent when the Status
/// part is withheld. Those three stay three: a missing part is not the
/// answer `null`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum ClockReading {
    /// About how many seconds behind other nodes' clocks the node's clock
    /// appears to be. Zero is that answer.
    Behind { seconds: u64 },
    /// The node showed the reading, and nothing says the clock is behind.
    Keeping,
    /// The node withheld the Status part, which is where the clock is read.
    Withheld,
}

fn clock_reading(clock_behind: Withheld<Nullable<Duration>>) -> ClockReading {
    match clock_behind {
        Withheld::Withheld => ClockReading::Withheld,
        Withheld::Shown(Nullable(None)) => ClockReading::Keeping,
        Withheld::Shown(Nullable(Some(seconds))) => ClockReading::Behind { seconds: seconds.0 },
    }
}

/// The chain as the node reports it (`daemon_status`), with the tip's
/// header (`block_header_show`) and curve tree (`curve_show`). Field names
/// follow the 4.0 wire (shekyl-core `INPUT_GRAMMAR.md`, the `daemon_status`
/// table). A read the node did not answer is `null`, never zero.
#[derive(Debug, Serialize)]
pub struct ChainHealth {
    /// The wire's `height` unchanged: the tip's own block number (genesis
    /// is 0), shown as "Block number".
    pub height: u64,
    pub hash: String,
    /// A 128-bit value, as a decimal string.
    pub difficulty: String,
    pub tx_count: u64,
    /// `null` when the node withholds the pool part from this wallet.
    pub txpool_count: Option<u64>,
    pub synchronized: bool,
    /// The node's clock, as this wallet was told it. A node whose clock is
    /// behind refuses every new block, while `synchronized` stays as it was.
    /// For the person to read: no send, stake or mining waits on it, because
    /// other nodes' blocks say it.
    pub clock: ClockReading,
    /// Coins emitted so far.
    pub emission: AtomicUnitsString,
    /// The emission multiplier, in millionths.
    pub emission_multiplier: u64,
    /// The burn rate, in millionths.
    pub burn: u64,
    pub burn_total: AtomicUnitsString,
    /// The stakers' effective share of emission, in millionths.
    pub stake_share: u64,
    /// The chain's block spacing, seconds.
    pub block_spacing: u64,
    pub network: String,
    pub last_block: Option<LastBlock>,
    pub curve_tree: Option<CurveTree>,
}

/// The tip's header.
#[derive(Debug, Serialize)]
pub struct LastBlock {
    pub reward: AtomicUnitsString,
    /// Unix seconds.
    pub time: u64,
    pub hash: String,
    /// Bytes.
    pub weight: u64,
}

/// The curve tree at the tip.
#[derive(Debug, Serialize)]
pub struct CurveTree {
    pub root: String,
    pub layers: u64,
    pub leaf_count: u64,
}

#[tauri::command]
pub async fn get_chain_health(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
) -> Result<ChainHealth, String> {
    // One door for the three reads and the network they are labelled with:
    // a change of node between them never pairs one node's status with
    // another's tip, and a read after it is refused.
    let door = daemon_rpc::node_door(&state, &node).await;
    let status = daemon_rpc::node_call_at::<DaemonStatus>(
        &state,
        &node,
        &door,
        NoParams,
        "the node's status",
    )
    .await?;
    let tip = HeaderSelect(BlockSelect {
        select: Selector::Tip,
        pow: false,
        prune: None,
        section: None,
    });
    let header =
        daemon_rpc::node_call_at::<BlockHeaderShow>(&state, &node, &door, tip, "the last block")
            .await
            .ok();
    let curve = daemon_rpc::node_call_at::<CurveShow>(
        &state,
        &node,
        &door,
        CurveSelect(Selector::Tip),
        "the curve tree",
    )
    .await
    .ok();
    chain_health(status, header, curve, door.network_name())
}

/// The words for a node that withholds its chain part from this wallet.
pub(crate) const CHAIN_WITHHELD: &str = "This node does not let this wallet see the chain.";

/// The chain read from the node's three replies. The header and the curve
/// are `None` when the node did not answer them, and stay `null` on the
/// page. `daemon_status`'s chain part is shown whole to a connection
/// holding the `chain` grant and is absent otherwise (4.2); the wallet's
/// own node holds it, and a node that withholds it is said to, never read
/// as a chain of zeros. A withheld pool part is a `null` pool count. A
/// withheld status part is a withheld clock. Neither costs the chain read.
fn chain_health(
    status: Status,
    header: Option<BlockHeader>,
    curve: Option<Curve>,
    network: &str,
) -> Result<ChainHealth, String> {
    let withheld = || CHAIN_WITHHELD.to_owned();
    Ok(ChainHealth {
        height: status.height.0,
        hash: status.hash.to_string(),
        difficulty: status
            .difficulty
            .shown()
            .ok_or_else(withheld)?
            .get()
            .to_string(),
        tx_count: status.tx_count.shown().ok_or_else(withheld)?.0,
        txpool_count: status.txpool_count.shown().map(|c| c.0),
        synchronized: status.synchronized,
        clock: clock_reading(status.clock_behind),
        emission: status.emission.shown().ok_or_else(withheld)?,
        emission_multiplier: status.emission_multiplier.shown().ok_or_else(withheld)?.0,
        burn: status.burn.shown().ok_or_else(withheld)?.0,
        burn_total: status.burn_total.shown().ok_or_else(withheld)?,
        stake_share: status.stake_share.shown().ok_or_else(withheld)?.0,
        block_spacing: status.block_spacing.shown().ok_or_else(withheld)?.0,
        network: network.into(),
        last_block: header.map(|h| LastBlock {
            reward: h.reward,
            time: h.time.0,
            hash: h.hash.to_string(),
            weight: h.weight.0,
        }),
        curve_tree: curve.map(|c| CurveTree {
            root: c.root.to_string(),
            layers: c.layers.0,
            leaf_count: c.leaf_count.0,
        }),
    })
}

#[cfg(test)]
mod chain_health_tests {
    use super::*;
    use crate::wire_vectors::reply;

    /// Core's own replies become the page's chain read, each figure from
    /// its wire field (`INPUT_GRAMMAR.md`'s `daemon_status` table). The
    /// wallet asks for the tip's header without its proof of work.
    #[test]
    fn the_chain_read_is_built_from_core_s_replies() {
        let health = chain_health(
            reply("daemon_status"),
            Some(reply("block_header_show.plain")),
            Some(reply("curve_show")),
            "testnet",
        )
        .expect("the vector shows the chain part");
        let v = serde_json::to_value(&health).unwrap();
        // The tip's own number, unchanged: tip 1199 shows 1,199.
        assert_eq!(v["height"], 1199);
        assert!(v.get("coinbase_lock_window").is_none(), "not the node's");
        assert!(v.get("target_height").is_none(), "nothing reads it");
        assert_eq!(
            v["difficulty"],
            (0x2a3f1c_u64).to_string(),
            "the hex128, as decimal"
        );
        assert_eq!(v["emission"], "50212500000000");
        assert_eq!(v["emission_multiplier"], 1_000_000);
        assert_eq!(v["burn"], 50_000);
        assert_eq!(v["burn_total"], "1250000000");
        assert_eq!(v["stake_share"], 300_000);
        assert_eq!(v["txpool_count"], 2);
        assert_eq!(v["block_spacing"], 120);
        assert!(v["last_block"]["reward"].is_string());
        assert!(v["curve_tree"]["layers"].is_u64());
        assert_eq!(v["network"], "testnet");
    }

    /// A header or curve the node did not answer is `null`, never zeros.
    #[test]
    fn an_unanswered_header_or_curve_is_null() {
        let v = serde_json::to_value(
            chain_health(reply("daemon_status"), None, None, "mainnet").expect("chain shown"),
        )
        .unwrap();
        assert!(v["last_block"].is_null());
        assert!(v["curve_tree"].is_null());
    }

    /// The node's clock reads through in seconds, and moves nothing else. A
    /// clock nobody calls slow is `keeping`, never zero and never
    /// `withheld`. A reported zero stays `behind`. Red edit: `unwrap_or(0)`,
    /// map `0` to `keeping`, or read `synchronized` through the clock.
    #[test]
    fn a_slow_clock_is_its_seconds_and_changes_no_state() {
        let health = |clock: serde_json::Value| {
            let mut value: serde_json::Value = reply("daemon_status");
            value["clock_behind"] = clock;
            let status: Status = serde_json::from_value(value).expect("a daemon_status reply");
            serde_json::to_value(chain_health(status, None, None, "mainnet").unwrap()).unwrap()
        };
        let well = health(serde_json::Value::Null);
        assert_eq!(well["clock"]["state"], "keeping");
        let slow = health(serde_json::json!(84_480));
        assert_eq!(
            slow["clock"],
            serde_json::json!({"state": "behind", "seconds": 84_480})
        );
        assert_eq!(slow["synchronized"], well["synchronized"]);
        let zero = health(serde_json::json!(0));
        assert_eq!(
            zero["clock"],
            serde_json::json!({"state": "behind", "seconds": 0})
        );
    }

    /// A node that withholds the chain part (a connection without the
    /// `chain` grant) is said to, never read as a chain of zeros; a withheld
    /// pool part is a `null` pool count. Red edit: `unwrap_or_default()` on
    /// a chain field.
    #[test]
    fn a_withheld_chain_part_is_refused_in_words_and_a_withheld_pool_is_null() {
        let mut value: serde_json::Value = reply("daemon_status");
        let members = value.as_object_mut().unwrap();
        for key in [
            "difficulty",
            "difficulty_cumulative",
            "block_spacing",
            "tx_count",
            "block_weight_max",
            "block_weight_median",
            "time_adjusted",
            "emission",
            "emission_multiplier",
            "burn",
            "burn_total",
            "stake_share",
        ] {
            members.remove(key);
        }
        let status: Status = serde_json::from_value(value).expect("the chain part withheld");
        assert_eq!(
            chain_health(status, None, None, "mainnet").expect_err("withheld"),
            CHAIN_WITHHELD
        );

        let mut value: serde_json::Value = reply("daemon_status");
        value.as_object_mut().unwrap().remove("txpool_count");
        let status: Status = serde_json::from_value(value).expect("the pool part withheld");
        let v = serde_json::to_value(chain_health(status, None, None, "mainnet").unwrap()).unwrap();
        assert!(v["txpool_count"].is_null());
    }

    /// A node may show this wallet its chain and withhold its Status part,
    /// which holds the clock. The chain still reads, and the clock is
    /// withheld rather than reported as keeping time. Red edit: refuse a
    /// withheld clock as a withheld chain, or read it as `keeping`.
    #[test]
    fn a_withheld_status_part_costs_the_clock_and_not_the_chain() {
        let mut value: serde_json::Value = reply("daemon_status");
        let members = value.as_object_mut().unwrap();
        for key in crate::tor_status::tests::status_part_keys() {
            members.remove(key);
        }
        let status: Status = serde_json::from_value(value).expect("the Status part withheld");
        let v = serde_json::to_value(
            chain_health(status, None, None, "mainnet").expect("the chain part is shown"),
        )
        .unwrap();
        assert_eq!(v["clock"]["state"], "withheld");
        assert_eq!(v["emission"], "50212500000000");
    }
}
