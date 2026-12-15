// Copyright (c) 2026, The Shekyl Foundation
// BSD-3-Clause license (see LICENSE)

//! "This computer"'s one connection per network and its latch (core
//! `RPC_CHANNEL.md` RT-15): what a dial there met, who may re-check a
//! latched refusal (a person, never a flow: Rick, 2026-12-10, Q2), and the
//! re-checks themselves.

use std::sync::Arc;

use shekyl_rpc_client::RpcError;
use shekyl_rpc_transport::local::{LatchKeeper, LocalFault, LocalRpc, CALL_WITHIN};

use super::{DaemonManager, NodeState, SERVICE_WORDS};
use crate::node_launch::{Life, OwnNode};
use crate::state::NetworkType;

/// What stands at "this computer" when no node of this account answers
/// there: nothing, so the wallet may start its own node; something the
/// wallet starts no node beside and that its latch holds; or a fault the
/// wallet cannot read past, with the state that says what.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Standing {
    /// No node, and no record of one that still runs.
    Nothing,
    /// A failed peer or presence check, or a service: held by "this
    /// computer"'s latch
    /// ([`DaemonManager::latched`]), never by the state.
    Latched,
    /// A fault the wallet cannot read past.
    Blocked(NodeState),
}

/// Read a failed dial of "this computer". Exhaustive, so a fault core adds
/// does not compile until it is placed: only the faults that say no node
/// is there let the wallet start one (one target, never a ladder: core
/// `RPC_CHANNEL.md` RT-15). A failed peer check, a failed presence check
/// (core reports it as a peer check) and a service, serving or running
/// with its channel off, are core's latches ([`RpcError::fault`]'s target
/// refusals). A service that says it is starting or stopping, or that
/// cannot be confirmed now, is said and starts nothing beside it; it is
/// not latched, so the next dial finds it as it then is (core RT-W14
/// §3.1).
pub(super) fn standing(fault: LocalFault) -> Standing {
    match fault {
        LocalFault::NoPlace { .. } | LocalFault::NotRunning { .. } | LocalFault::Stale { .. } => {
            Standing::Nothing
        }
        LocalFault::Service { .. }
        | LocalFault::ServiceChannelOff { .. }
        | LocalFault::PeerCheck(_)
        | LocalFault::ServiceCheck(_) => Standing::Latched,
        fault @ (LocalFault::OtherSession
        | LocalFault::ServiceNotServing { .. }
        | LocalFault::ServiceUnconfirmed { .. }
        | LocalFault::Unreachable(_)) => Standing::Blocked(NodeState::Failed(fault.to_string())),
    }
}

/// Who asks for a dial of "this computer" while its latch may stand. Only a
/// person's Start or "Connect again" re-checks a latched refusal (Rick,
/// 2026-12-10, Q2), through the latch's keeper; every other flow dials
/// through the shared connection, which is refused by the latch without a
/// dial and never clears it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Asker {
    /// A person pressed Start or "Connect again".
    Person,
    /// The app's own start, a switch of network, a relaunch for settings or
    /// the miner, or the wait on a found node's stop.
    Flow,
}

/// The page's keyword and words for a latched refusal: a failed peer check
/// is `refused`, said whole in core's sentence; a service is `service`.
pub(super) fn latched_status(refusal: &RpcError) -> (&'static str, String) {
    match refusal {
        RpcError::Service(_) => ("service", SERVICE_WORDS.to_owned()),
        other => ("refused", other.to_string()),
    }
}

/// "This computer" on one network: the one connection every call to it
/// shares, and the keeper of its latch (core `RPC_CHANNEL.md` RT-15, one
/// latch per target).
pub(super) struct ThisComputer {
    rpc: LocalRpc,
    keeper: Arc<LatchKeeper>,
}

impl DaemonManager {
    /// "This computer" on `network`: the shared connection and its latch's
    /// keeper.
    pub(super) fn this_computer(
        &self,
        network: shekyl_engine_core::Network,
    ) -> (LocalRpc, Arc<LatchKeeper>) {
        let mut held = self
            .this_computer
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let held = held.entry(network).or_insert_with(|| {
            let (rpc, keeper) = LocalRpc::kept(self.target(network), CALL_WITHIN);
            ThisComputer {
                rpc,
                keeper: Arc::new(keeper),
            }
        });
        (held.rpc.clone(), Arc::clone(&held.keeper))
    }

    /// The refusal latched at "this computer" on `network`, if one stands.
    pub(crate) fn latched(&self, network: NetworkType) -> Option<RpcError> {
        self.this_computer(network.network()).0.refused()
    }

    /// The latched refusal on `network` in the page's words.
    pub(super) fn latched_words(&self, network: NetworkType) -> Option<String> {
        self.latched(network)
            .map(|refusal| latched_status(&refusal).1)
    }

    /// The person's re-check of `network`'s latch, through its keeper:
    /// a pass clears it. With no node of the wallet's held and no flow of
    /// its own under way (idle, failed, or a found node), the node that
    /// answered is one of this account's the wallet found.
    pub(super) async fn recheck(&self, network: NetworkType) {
        let (_, keeper) = self.this_computer(network.network());
        let passed = keeper.recheck().await.is_ok();
        let mut inner = self.inner.write().await;
        if passed
            && inner.network == network
            && inner.node.is_none()
            && matches!(
                inner.state,
                NodeState::Idle | NodeState::Failed(_) | NodeState::Found
            )
        {
            inner.state = NodeState::Found;
            inner.left_waiting = None;
        }
    }

    /// The check after a person's Start launched `node` behind a latch:
    /// once that node is ready, one re-check on it. Its own life, never
    /// the state's, so a later launch is not taken for it; and outside the
    /// lifecycle lock, which a start does not hold while its node comes up.
    pub(super) fn recheck_once_ready(self: &Arc<Self>, network: NetworkType, node: Arc<OwnNode>) {
        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let mut life = node.life();
            drop(life.wait_for(|l| !matches!(l, Life::Starting)).await);
            if matches!(*life.borrow(), Life::Ready) {
                manager.recheck(network).await;
            }
        });
    }

    /// "Connect again" for "this computer" on `network`, the network the
    /// wallet is pointed at: the person's other re-check (Rick, 2026-12-10,
    /// Q2). Only a latched refusal is re-checked; nothing is started.
    pub async fn connect_again(&self, network: NetworkType) {
        if self.latched(network).is_some() {
            self.recheck(network).await;
        }
    }

    /// Dial "this computer" on `network`, and close the connection. A
    /// person's dial is the keeper's re-check, which clears the latch when
    /// its check passes; a flow's dials through the shared connection,
    /// which meets the latch, is refused by it without a dial, and never
    /// clears it. A failed peer check or a service met by either is latched
    /// for every call, the engine's too.
    ///
    /// `Ok`: a node of this account answers. `Err`: the dial's fault, or
    /// the refusal latched.
    pub(super) async fn dial(&self, network: NetworkType, asker: Asker) -> Result<(), LocalFault> {
        let (rpc, keeper) = self.this_computer(network.network());
        match asker {
            Asker::Person => keeper.recheck().await,
            Asker::Flow => rpc.dial().await,
        }
    }
}
