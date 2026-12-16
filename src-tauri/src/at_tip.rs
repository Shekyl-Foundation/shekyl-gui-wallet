// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The catch-up gate in front of every command that answers from chain
//! state (shekyl-core `ENGINE_CADENCE_DRIVER.md` §3 leg 7).
//!
//! The wallet contract marks each method `gate: AT_TIP` or `gate: NONE`
//! (`docs/api/wallet_rpc.yaml`). An `AT_TIP` command checks its own
//! parameters first, so a malformed request is refused for its shape
//! whatever the wallet's state, then passes this gate before it reads
//! anything. A wallet at the node's tip passes at once; one a few blocks
//! behind waits while core's sync leg catches it up, then passes; one
//! further behind is refused as `WALLET_BEHIND`, with how far behind it is,
//! and the page shows it catching up. A node still synchronizing is
//! `DAEMON_SYNCING`; an unreachable or refused one keeps its own code.
//!
//! The caller passes the engine it cloned out of the session: the session
//! lock is never held across the wait, so the status read and a close are
//! not queued behind it. A close while a command waits ends the wait as
//! `REFRESH_CANCELLED`.
//!
//! The status read asks the same gate, under a deadline, where the wallet
//! stands ([`standing`]): the header says syncing while the wallet is
//! behind, and a node this wallet refuses closes the wallet.

use std::time::Duration;

use serde::Serialize;
use shekyl_engine_core::engine::sync::TipRefusal;
use shekyl_engine_core::Engine;
use shekyl_wallet_contract::error::WalletRpcError;

use crate::contract_error::ContractError;
use crate::engine_errors::is_identity_refusal;
use crate::engine_session::SharedEngine;
use crate::state::AppState;

/// How long the status read waits on the gate before it reads the wallet
/// as catching up.
///
/// **Rationale.** The gate answers at once for a wallet at the tip, far
/// behind, or against a node that refuses it; it waits only while the sync
/// leg scans the last few blocks, or while a chunk the leg scanned is
/// merged. Either is the wallet catching up, and the header needs no more
/// than that, so the status read does not wait the scan out.
///
/// **Bounds.** Under the header's fast poll (2 s, `DaemonContext.tsx`), so
/// the poll keeps its beat; long enough that the node read in front of
/// the gate answers on a slow link.
const STATUS_GATE_WAIT: Duration = Duration::from_secs(1);

/// Where the open wallet stands against its node, as the status read shows
/// it.
#[derive(Debug)]
pub(crate) enum Standing {
    /// At the node's tip, or the gate could not place the wallet because
    /// of the node: one away or still syncing is the node's state, and the
    /// status read shows it from its own read of the node.
    NotBehind,
    /// Behind the node: past the gate's wait bound, or the gate still
    /// waiting on the sync leg when the deadline passed.
    CatchingUp,
    /// The node is one this wallet refuses (`VC-4`): the status read closes
    /// the wallet, the same close a lock makes.
    RefusesNode(TipRefusal),
}

/// Ask the gate where the wallet in `shared` stands, waiting no longer than
/// [`STATUS_GATE_WAIT`]. The wait dropped at the deadline leaves only its
/// request with the sync leg, which runs that pass anyway.
pub(crate) async fn standing(shared: &SharedEngine) -> Standing {
    standing_of(
        tokio::time::timeout(STATUS_GATE_WAIT, Engine::answer_at_tip(shared))
            .await
            .ok(),
    )
}

/// The gate's answer as a [`Standing`]; `None` is the deadline passing.
fn standing_of(gate: Option<Result<(), TipRefusal>>) -> Standing {
    match gate {
        None | Some(Err(TipRefusal::Behind { .. })) => Standing::CatchingUp,
        Some(Err(refusal)) if is_identity_refusal(&refusal) => Standing::RefusesNode(refusal),
        Some(Ok(()) | Err(_)) => Standing::NotBehind,
    }
}

/// Pass the gate for `shared`, or the contract's refusal.
pub(crate) async fn reached(shared: &SharedEngine) -> Result<(), WalletRpcError> {
    Engine::answer_at_tip(shared)
        .await
        .map_err(WalletRpcError::from)
}

/// The failure of a gated command whose own failures are text: the gate's
/// refusal keeps the contract's code and data, so the page can tell a
/// wallet catching up from a fault; every other failure stays the text it
/// was.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum GatedError {
    /// The gate refused: the contract's code, sentence and data.
    Gate(ContractError),
    /// The command's own failure, as text.
    Text(String),
}

impl From<String> for GatedError {
    fn from(text: String) -> Self {
        Self::Text(text)
    }
}

impl From<&str> for GatedError {
    fn from(text: &str) -> Self {
        Self::Text(text.to_owned())
    }
}

/// Pass the gate for the wallet open in `state`. The engine is cloned out
/// of the session and the session lock let go before the wait.
pub(crate) async fn reached_in(state: &AppState) -> Result<(), GatedError> {
    let shared = state.engine.lock().await.shared_engine();
    let Some(shared) = shared else {
        return Err("No wallet is open".into());
    };
    reached(&shared)
        .await
        .map_err(|refusal| GatedError::Gate(ContractError::from_rpc(refusal)))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use shekyl_engine_core::IoError;
    use shekyl_rpc_client::{DaemonFault, IdentityMismatch, Network};
    use shekyl_types::{BlockCount, ChainCount};

    use super::*;

    fn node(fault: DaemonFault) -> TipRefusal {
        TipRefusal::Node(Arc::new(IoError::Daemon {
            fault,
            detail: String::new(),
        }))
    }

    /// The status read closes the wallet only for a node it refuses, says
    /// syncing only for a wallet behind, and leaves every other state of
    /// the node to its own read. Red edits: drop the identity arm, and a
    /// refused node leaves the wallet open; read the deadline as not
    /// behind, and a wallet mid-scan shows synced.
    #[test]
    fn the_status_read_closes_for_a_refused_node_and_syncs_while_behind() {
        let refused = node(DaemonFault::Identity(IdentityMismatch::Network {
            ours: Network::Testnet,
            theirs: Network::Mainnet,
        }));
        assert!(matches!(
            standing_of(Some(Err(refused))),
            Standing::RefusesNode(_)
        ));
        let behind = TipRefusal::Behind {
            wallet_height: ChainCount::from_raw(100),
            node_height: ChainCount::from_raw(1300),
            blocks_behind: BlockCount::from_raw(1200),
        };
        assert!(matches!(
            standing_of(Some(Err(behind))),
            Standing::CatchingUp
        ));
        assert!(matches!(standing_of(None), Standing::CatchingUp));
        for not_behind in [
            Ok(()),
            Err(node(DaemonFault::Unreachable)),
            Err(TipRefusal::NodeSyncing),
            Err(TipRefusal::Stopped),
        ] {
            assert!(
                matches!(standing_of(Some(not_behind)), Standing::NotBehind),
                "only a refused node or a wallet behind changes the status"
            );
        }
    }
}
