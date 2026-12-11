// Copyright (c) 2026, The Shekyl Foundation
// BSD-3-Clause license (see LICENSE)

//! The ways the wallet and its engine read "this computer": which door it
//! is at a read, and the owner's leg of the wallet's own node, through one
//! connection with one latch (`docs/design/GUI_SYNC_LANE.md` GS-2; core
//! `RPC_CHANNEL.md` RT-15, one latch per target, Rick 2026-12-08).
//!
//! The wallet's own calls, the engine's and the start's dial all go through
//! the manager's
//! [`LocalRpc`](shekyl_rpc_transport::local::LocalRpc) for the network, so a failed peer check met
//! by any of them is one fact: something that is not this account's node
//! answers at the node's local address. The latch is that connection's
//! own; every clone of it refuses without a dial while it stands, and no
//! state change clears it. Only a person's Start or "Connect again"
//! re-checks it, through its keeper (Rick, 2026-12-10, Q2).

use std::path::Path;

use shekyl_engine_core::Network;
use shekyl_rpc_client::Rpc;
use shekyl_rpc_transport::DaemonTransport;

use super::{DaemonManager, NodeState, NODE_NOT_STARTED, NODE_STARTING};
use crate::node_link::Refused;
use crate::state::NetworkType;

/// A failed call on the owner's leg as the page says it: its words, and
/// what ends it.
fn refused(e: &shekyl_rpc_client::RpcError, what: &str) -> Refused {
    Refused {
        words: crate::daemon_rpc::said(e, what),
        missing: None,
        remedy: crate::node_link::remedy(e),
    }
}

impl DaemonManager {
    /// The engine's transport to the wallet's own node on `network`, over
    /// its owner's leg: a clone of "this computer"'s one connection, so a
    /// refusal either side meets is the other's without a dial. Never a
    /// channel, whatever core would resolve "this computer" to: a channel
    /// is the held one ([`crate::node_link::NodeLink`]), so "Connect again"
    /// renews every pool the wallet reads through. A test that named its
    /// own directories dials them ([`DaemonManager::target`]).
    pub(crate) fn engine_transport(&self, network: Network) -> DaemonTransport {
        DaemonTransport::ThisComputer(self.this_computer(network).0)
    }

    /// The owner's leg of the wallet's own node, on the network it runs,
    /// while it is ready ([`Self::not_ready_on`]).
    #[cfg(test)]
    pub(crate) async fn own_target(
        &self,
    ) -> Result<shekyl_rpc_transport::local::LocalTarget, String> {
        let network = self.inner.read().await.network;
        match self.not_ready_on(network).await {
            Some(words) => Err(words),
            None => Ok(self.target(network.network())),
        }
    }

    /// Why a call to the wallet's own node on `network` is not made: a
    /// latched refusal, in its words, or the node not ready on that
    /// network. A switch of network relaunches the node after the switch
    /// returns, so until then the node is the previous network's: a read of
    /// `network` is told the node is starting, never answered by another
    /// network's node.
    async fn not_ready_on(&self, network: NetworkType) -> Option<String> {
        if let Some(words) = self.latched_words(network) {
            return Some(words);
        }
        let inner = self.inner.read().await;
        if inner.network != network {
            return Some(NODE_STARTING.to_owned());
        }
        match &inner.state {
            NodeState::Running => None,
            NodeState::Idle => Some(NODE_NOT_STARTED.to_owned()),
            NodeState::Starting => Some(NODE_STARTING.to_owned()),
            NodeState::Stopping => Some("The node is stopping.".to_owned()),
            state @ (NodeState::Found
            | NodeState::Waiting(_)
            | NodeState::Failed(_)
            | NodeState::Unavailable(_)) => Some(state.words(inner.network).unwrap_or_default()),
        }
    }

    /// Whether "this computer" on `network` is read over a channel, as
    /// core resolves its rendezvous at this moment
    /// ([`shekyl_rpc_transport::service_channel`]): the owner's leg when
    /// its path exists, otherwise the service's record, if there is one.
    /// A service whose record names no usable channel is a channel too:
    /// the read says why in the channel's words, never on the owner's leg.
    /// `key_file` is the account key the service's channel presents.
    ///
    /// Read from the rendezvous, never from the state: the state is the
    /// last start's, and a switch of network starts the node after the
    /// switch returns, so it can still describe the network before.
    pub(crate) fn reads_over_channel(
        &self,
        network: shekyl_engine_core::Network,
        key_file: Option<&Path>,
    ) -> bool {
        !matches!(
            shekyl_rpc_transport::service_channel(&self.target(network), network, key_file),
            Ok(None)
        )
    }

    /// Call `M` on the owner's leg of the wallet's own node, while it is
    /// ready, through "this computer"'s one connection. A failed peer check
    /// met there is latched for every call, the engine's too, and nothing
    /// is dialled again until a person re-checks it. The wallet's own node
    /// is not killed: it is still the wallet's, by its owning connection.
    pub(crate) async fn own_call<M: shekyl_rpc_client::RpcMethod>(
        &self,
        request: M::Request,
        what: &str,
    ) -> Result<M::Reply, String>
    where
        M::Request: Send + 'static,
        M::Reply: Send + 'static,
    {
        let network = self.inner.read().await.network;
        self.own_call_on::<M>(network, request, what).await
    }

    /// [`Self::own_call`] for a read of `network`: refused while the node
    /// is not ready on that network ([`Self::not_ready_on`]).
    pub(crate) async fn own_call_on<M: shekyl_rpc_client::RpcMethod>(
        &self,
        network: NetworkType,
        request: M::Request,
        what: &str,
    ) -> Result<M::Reply, String>
    where
        M::Request: Send + 'static,
        M::Reply: Send + 'static,
    {
        self.own_read_on::<M>(network, request, what)
            .await
            .map_err(|refused| refused.words)
    }

    /// [`Self::own_call_on`], with what ends a refusal: a latched one is
    /// ended by a person's "Connect again" or Start, which the page offers
    /// ([`crate::node_link::remedy`]).
    pub(crate) async fn own_read_on<M: shekyl_rpc_client::RpcMethod>(
        &self,
        network: NetworkType,
        request: M::Request,
        what: &str,
    ) -> Result<M::Reply, Refused>
    where
        M::Request: Send + 'static,
        M::Reply: Send + 'static,
    {
        let (rpc, _) = self.this_computer(network.network());
        // The latch first: its refusal is said ahead of every state, and no
        // state answers in its place.
        if let Some(refusal) = rpc.refused() {
            return Err(refused(&refusal, what));
        }
        if let Some(words) = self.not_ready_on(network).await {
            return Err(Refused::from(words));
        }
        rpc.call::<M>(request).await.map_err(|e| refused(&e, what))
    }
}
