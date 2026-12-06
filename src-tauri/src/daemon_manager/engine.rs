// Copyright (c) 2026, The Shekyl Foundation
// BSD-3-Clause license (see LICENSE)

//! The ways the wallet and its engine read "this computer": which door it
//! is at a read, the owner's leg of the wallet's own node, and the one latch
//! for a failed peer check (`docs/design/GUI_SYNC_LANE.md` GS-2; Rick,
//! 2026-11-18).
//!
//! The engine dials "this computer" itself, with a client of its own, and
//! the wallet's own calls dial it from the manager. A failed peer check on
//! either is the same fact: something that is not this account's node
//! answers at the node's local address. It is kept in one place, the
//! manager's `refused` state, so the notice says it wherever it was met and
//! neither side dials that address again until a person starts the node
//! again. Only the failed check is latched here: a node found, a node that
//! failed, and a service do not stand in the engine's way (no engine gate).

use std::path::Path;

use shekyl_engine_core::Network;
use shekyl_rpc_transport::local::{LocalFault, LocalTarget, CALL_WITHIN};
use shekyl_rpc_transport::{DaemonTransport, ResolvedDaemon};

use super::{DaemonManager, NodeState, NODE_NOT_STARTED, NODE_STARTING};
use crate::state::NetworkType;

impl DaemonManager {
    /// A failed peer check at the node's local address, met by the
    /// wallet's own call or by its engine: the state is `refused`, in the
    /// check's own words. The wallet's node, if it started one, is not
    /// killed: it is still the wallet's, by its owning connection.
    pub(crate) async fn refuse(&self, words: String) {
        tracing::error!("the node's local address failed its check: {words}");
        self.set_state(NodeState::Refused(words)).await;
    }

    /// The failed check's words, while one is latched.
    pub(crate) async fn refusal(&self) -> Option<String> {
        match &self.inner.read().await.state {
            NodeState::Refused(words) => Some(words.clone()),
            _ => None,
        }
    }

    /// The engine's transport to the wallet's own node on `network`, over
    /// its owner's leg. Refused, without a dial, while a failed peer check is
    /// latched. Never a channel, whatever core would resolve "this computer"
    /// to: a channel is the held one ([`crate::node_link::NodeLink`]), so
    /// "Connect again" renews every pool the wallet reads through. A service
    /// found on the owner's leg is said by the first call. A test that named
    /// its own directories dials them ([`DaemonManager::target`]).
    pub(crate) async fn engine_transport(
        &self,
        network: Network,
    ) -> Result<DaemonTransport, String> {
        if let Some(words) = self.refusal().await {
            return Err(words);
        }
        Ok(ResolvedDaemon::Owner(self.target(network))
            .open(&tokio::runtime::Handle::current(), CALL_WITHIN))
    }

    /// The owner's leg of the wallet's own node, on the network it runs.
    #[cfg(test)]
    pub(crate) async fn own_target(&self) -> Result<LocalTarget, String> {
        let network = self.inner.read().await.network;
        self.own_target_on(network).await
    }

    /// The owner's leg of the wallet's own node on `network`, for a call:
    /// only while the node this wallet started is ready on that network.
    /// Otherwise the state, in words. A switch of network relaunches the
    /// node after the switch returns, so until then the node is the
    /// previous network's: a read of `network` is told the node is
    /// starting, never answered by another network's node.
    async fn own_target_on(&self, network: NetworkType) -> Result<LocalTarget, String> {
        let inner = self.inner.read().await;
        if inner.network != network {
            return Err(NODE_STARTING.to_owned());
        }
        match &inner.state {
            NodeState::Running => Ok(self.target(network.network())),
            NodeState::Idle => Err(NODE_NOT_STARTED.to_owned()),
            NodeState::Starting => Err(NODE_STARTING.to_owned()),
            NodeState::Stopping => Err("The node is stopping.".to_owned()),
            state @ (NodeState::Found
            | NodeState::Service
            | NodeState::Waiting(_)
            | NodeState::Refused(_)
            | NodeState::Failed(_)
            | NodeState::Unavailable(_)) => Err(state.words(inner.network).unwrap_or_default()),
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
    /// ready. A failed peer check there is latched: something other than
    /// this wallet's node answers at its address, so the state becomes
    /// `refused`, the engine's way closes, and nothing is dialled again
    /// until the person starts the node again. The wallet's own node is not
    /// killed: it is still the wallet's, by its owning connection.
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
    /// is not ready on that network ([`Self::own_target_on`]).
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
        let target = self.own_target_on(network).await?;
        // The owner's leg is a blocking dial and exchange, under its own
        // deadline (`shekyl_rpc_transport::local::CALL_WITHIN`).
        let reply = tokio::task::spawn_blocking(move || {
            target.call::<M>(&request, shekyl_rpc_transport::local::CALL_WITHIN)
        })
        .await
        .map_err(|e| format!("Could not read {what} from the node: {e}"))?;
        match reply {
            Ok(reply) => Ok(reply),
            Err(e) => {
                let words = crate::daemon_rpc::said_local(&e, what);
                if let shekyl_rpc_transport::JsonRpcError::Transport(
                    fault @ LocalFault::PeerCheck(_),
                ) = &e
                {
                    self.refuse(fault.to_string()).await;
                }
                Err(words)
            }
        }
    }
}
