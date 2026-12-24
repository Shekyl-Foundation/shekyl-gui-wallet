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
//! and the page shows it catching up; if its scans are failing it is refused
//! with the scan's own failure, which the page shows as a fault, because
//! waiting does not help there. A node still synchronizing is
//! `DAEMON_SYNCING`; an unreachable or refused one keeps its own code.
//!
//! The caller passes the engine it cloned out of the session: the session
//! lock is never held across the wait, so the status read and a close are
//! not queued behind it. A close while a command waits ends the wait as
//! `REFRESH_CANCELLED`.
//!
//! The status read asks core where the wallet stands without waiting
//! ([`standing`]): the header says syncing while the wallet is behind, and
//! a node this wallet refuses closes the wallet.

use std::future::Future;
use std::sync::Arc;

use serde::Serialize;
use shekyl_engine_core::engine::sync::{TipPass, TipPosition, TipRefusal};
use shekyl_engine_core::{Engine, LedgerStopped, SoloSigner};
use shekyl_types::BlockCount;
use shekyl_wallet_contract::error::WalletRpcError;
use tokio::sync::{MutexGuard, RwLockReadGuard};

use crate::contract_error::ContractError;
use crate::engine_errors::{is_identity_failure, is_identity_refusal, map_tip_refusal};
use crate::engine_session::{EngineSession, SharedEngine};
use crate::state::AppState;

/// Pass the gate for `shared`, or the contract's refusal. The call answers
/// from the engine it gave, through the [`Gated`] it gets back.
pub(crate) async fn reached(shared: SharedEngine) -> Result<Gated, WalletRpcError> {
    let pass = Engine::answer_at_tip(&shared)
        .await
        .map_err(WalletRpcError::from)?;
    Ok(Gated {
        engine: shared,
        pass,
    })
}

/// A passed gate: the wallet it checked, and the pass to check again where
/// the call reads (shekyl-core's `TipPass`).
///
/// A rescan can start after the gate passed, and its reset empties what the
/// call reads. [`Self::read`] checks the pass again under the guard it
/// reads with; a reset takes the engine's write guard, so none can land
/// between the check and the read.
pub(crate) struct Gated {
    engine: SharedEngine,
    pass: TipPass,
}

impl Gated {
    /// The wallet the gate checked, with the pass checked again, for a call
    /// that hands it on to core, which takes its own guards. What remains
    /// open is the hand-off, between this check and core's first guard.
    pub(crate) async fn checked(self) -> Result<SharedEngine, WalletRpcError> {
        drop(self.read().await?);
        Ok(self.engine)
    }

    /// The engine's read guard, with the gate checked again under it.
    pub(crate) async fn read(
        &self,
    ) -> Result<RwLockReadGuard<'_, Engine<SoloSigner>>, WalletRpcError> {
        let engine = self.engine.read().await;
        self.pass
            .check(&engine)
            .await
            .map_err(WalletRpcError::from)?;
        Ok(engine)
    }
}

/// One refusal shape for a gated command: `code` when the contract names
/// one, the sentence, and `data` when the code carries any.
///
/// A command's own failure has no contract code. It is still this struct,
/// so a page reads one object whether the wallet is catching up or the
/// read itself failed.
#[derive(Debug, Serialize)]
pub struct GatedError {
    /// The contract's code name, when this is a contract refusal.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<&'static str>,
    /// The sentence to show.
    pub message: String,
    /// The contract's `data`, when the code carries any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
}

impl GatedError {
    /// No wallet is open. The code is the contract's; the sentence is the
    /// one the pages already show.
    pub(crate) fn closed() -> Self {
        Self {
            code: Some(WalletRpcError::WalletNotOpen.code().name()),
            message: "No wallet is open".to_owned(),
            data: None,
        }
    }

    /// The wallet closed while a read waited on its ledger: the session
    /// ended (`WALLET_SESSION_ENDED`), the wallet RPC's code for it.
    pub(crate) fn ended(stopped: LedgerStopped) -> Self {
        Self::from_rpc(WalletRpcError::from(stopped))
    }

    /// Whether this is the refusal for no wallet open.
    pub(crate) fn is_closed(&self) -> bool {
        self.code == Some(WalletRpcError::WalletNotOpen.code().name())
    }

    /// The contract's refusal, with its code and its data.
    pub(crate) fn from_rpc(err: WalletRpcError) -> Self {
        Self::contract(ContractError::from_rpc(err))
    }

    pub(crate) fn contract(err: ContractError) -> Self {
        Self {
            code: Some(err.code),
            message: err.message,
            data: err.data,
        }
    }

    fn sentence(message: impl Into<String>) -> Self {
        Self {
            code: None,
            message: message.into(),
            data: None,
        }
    }
}

impl From<String> for GatedError {
    fn from(text: String) -> Self {
        Self::sentence(text)
    }
}

impl From<&str> for GatedError {
    fn from(text: &str) -> Self {
        Self::sentence(text)
    }
}

/// The session, holding the wallet that passed the gate, and the pass.
///
/// The session lock is held from here to the end of the read, so a close
/// waits for the read rather than finding the engine held.
pub(crate) struct OpenAtTip<'a, P = TipPass> {
    session: MutexGuard<'a, EngineSession>,
    pass: P,
}

#[cfg(test)]
impl<P> OpenAtTip<'_, P> {
    /// The session, unchecked, so a test can see which engine it holds. A
    /// command reads through [`OpenAtTip::read`] or [`OpenAtTip::checked`].
    pub(crate) fn session(&self) -> &EngineSession {
        &self.session
    }
}

impl<'a> OpenAtTip<'a> {
    /// The session, with the pass checked again, for a call that hands the
    /// engine on to core, which takes its own guards (a stake). What remains
    /// open is the hand-off, between this check and core's first guard.
    pub(crate) async fn checked(self) -> Result<MutexGuard<'a, EngineSession>, GatedError> {
        drop(self.read().await?);
        Ok(self.session)
    }

    /// The open engine's read guard, with the gate checked again under it:
    /// a rescan reset since the gate passed refuses as behind.
    pub(crate) async fn read(&self) -> Result<RwLockReadGuard<'_, Engine<SoloSigner>>, GatedError> {
        let engine = self.session.engine().ok_or_else(GatedError::closed)?;
        let engine = engine.read().await;
        self.pass
            .check(&engine)
            .await
            .map_err(|refusal| GatedError::from_rpc(refusal.into()))?;
        Ok(engine)
    }
}

/// The open wallet, after the gate. A closed wallet is refused before the
/// wait and again after it: the wallet can close while the leg catches up.
pub(crate) async fn open_at_tip(state: &AppState) -> Result<OpenAtTip<'_>, GatedError> {
    open_at_tip_with(state, |shared| async move {
        Engine::answer_at_tip(&shared)
            .await
            .map_err(WalletRpcError::from)
    })
    .await
}

/// [`open_at_tip`], with the gate given, so a test can close and open
/// wallets while it waits.
///
/// The gate waits without the session lock, so the wallet it passed can
/// close and another open before the lock is taken again. The session is
/// returned only while it holds the engine that passed; a wallet opened
/// meanwhile passes the gate in its turn, and none is read unchecked.
pub(crate) async fn open_at_tip_with<G, F, P>(
    state: &AppState,
    mut gate: G,
) -> Result<OpenAtTip<'_, P>, GatedError>
where
    G: FnMut(SharedEngine) -> F,
    F: Future<Output = Result<P, WalletRpcError>>,
{
    if !*state.wallet_open.read().await {
        return Err(GatedError::closed());
    }
    let mut shared = state
        .engine
        .lock()
        .await
        .shared_engine()
        .ok_or_else(GatedError::closed)?;
    loop {
        let gated = Arc::downgrade(&shared);
        // The gate takes the engine and drops it, so a close that comes
        // after the wait is not refused for a clone held here.
        let pass = gate(shared).await.map_err(GatedError::from_rpc)?;
        let session = state.engine.lock().await;
        if session.holds(&gated) {
            return Ok(OpenAtTip { session, pass });
        }
        shared = session.shared_engine().ok_or_else(GatedError::closed)?;
    }
}

/// Where the open wallet stands against its node, as the status read shows
/// it.
#[derive(Debug)]
pub(crate) enum Standing {
    /// At the node's tip, or core could not place the wallet because of
    /// the node: one away or still syncing is the node's state, and the
    /// status read shows it from its own read of the node.
    NotBehind,
    /// Behind the node by any number of blocks.
    CatchingUp,
    /// The node is one this wallet refuses (`VC-4`), met by core's read of
    /// the node or by the sync leg's newest pass: the status read closes
    /// the wallet, the same close a lock makes. The words are the
    /// contract's, for the log.
    RefusesNode(String),
}

/// Where the wallet in `shared` stands, from core's position read, which
/// never waits on the sync leg (`Engine::tip_position`).
pub(crate) async fn standing(shared: &SharedEngine) -> Standing {
    standing_of(Engine::tip_position(shared).await)
}

/// Core's position read as a [`Standing`].
fn standing_of(position: Result<TipPosition, TipRefusal>) -> Standing {
    match position {
        Ok(TipPosition {
            leg_failure: Some(failure),
            ..
        }) if is_identity_failure(&failure) => {
            Standing::RefusesNode(map_tip_refusal(TipRefusal::Pass(failure)))
        }
        Ok(position) if position.blocks_behind > BlockCount::ZERO => Standing::CatchingUp,
        Ok(_) => Standing::NotBehind,
        Err(refusal) if is_identity_refusal(&refusal) => {
            Standing::RefusesNode(map_tip_refusal(refusal))
        }
        Err(_) => Standing::NotBehind,
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use shekyl_engine_core::{IoError, RefreshError};
    use shekyl_rpc_client::{DaemonFault, IdentityMismatch, Network};
    use shekyl_types::ChainCount;

    use super::*;

    fn daemon_io(fault: DaemonFault) -> IoError {
        IoError::Daemon {
            fault,
            detail: String::new(),
        }
    }

    fn identity() -> DaemonFault {
        DaemonFault::Identity(IdentityMismatch::Network {
            ours: Network::Testnet,
            theirs: Network::Mainnet,
        })
    }

    fn at(behind: u64, leg_failure: Option<DaemonFault>) -> Result<TipPosition, TipRefusal> {
        Ok(TipPosition {
            wallet_height: ChainCount::from_raw(1300 - behind),
            node_height: ChainCount::from_raw(1300),
            blocks_behind: BlockCount::from_raw(behind),
            leg_failure: leg_failure.map(|f| Arc::new(RefreshError::Io(daemon_io(f)))),
        })
    }

    /// A page reads one object for every refusal: a closed wallet has the
    /// contract's code beside its sentence, and the command's own failure
    /// has the sentence alone, with no null fields. Red edit: drop either
    /// `skip_serializing_if`, and the page is sent a null.
    #[test]
    fn every_refusal_is_one_object_with_a_sentence() {
        let wire = |refusal: GatedError| serde_json::to_value(refusal).expect("serializes");
        assert_eq!(
            wire(GatedError::closed()),
            serde_json::json!({ "code": "WALLET_NOT_OPEN", "message": "No wallet is open" })
        );
        assert_eq!(
            wire("the seal could not be read".into()),
            serde_json::json!({ "message": "the seal could not be read" })
        );
    }

    /// The status read closes the wallet only for a node it refuses, met by
    /// core's node read or by the leg's newest pass; says syncing for a
    /// wallet behind by any number of blocks; and leaves every other state
    /// of the node to its own read. Red edits: drop either identity arm, and
    /// a refused node leaves the wallet open; read a wallet one block behind
    /// as at the tip, and the header shows synced mid-scan.
    #[test]
    fn the_status_read_closes_for_a_refused_node_and_syncs_while_behind() {
        let refused = [
            Err(TipRefusal::Node(Arc::new(daemon_io(identity())))),
            at(0, Some(identity())),
            at(1200, Some(identity())),
        ];
        for position in refused {
            assert!(
                matches!(standing_of(position), Standing::RefusesNode(_)),
                "a node this wallet refuses closes it"
            );
        }
        for behind in [1, 1200] {
            assert!(matches!(
                standing_of(at(behind, None)),
                Standing::CatchingUp
            ));
        }
        assert!(
            matches!(
                standing_of(at(40, Some(DaemonFault::Unreachable))),
                Standing::CatchingUp
            ),
            "a pass that failed for an outage is still a wallet behind"
        );
        for not_behind in [
            at(0, None),
            at(0, Some(DaemonFault::Unreachable)),
            Err(TipRefusal::Node(Arc::new(daemon_io(
                DaemonFault::Unreachable,
            )))),
            Err(TipRefusal::NodeSyncing),
        ] {
            assert!(
                matches!(standing_of(not_behind), Standing::NotBehind),
                "only a refused node or a wallet behind changes the status"
            );
        }
    }
}
