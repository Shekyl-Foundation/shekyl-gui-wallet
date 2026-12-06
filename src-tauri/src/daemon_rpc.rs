// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
//
// Redistribution and use in source and binary forms, with or without modification, are
// permitted provided that the following conditions are met:
//
// 1. Redistributions of source code must retain the above copyright notice, this list of
//    conditions and the following disclaimer.
//
// 2. Redistributions in binary form must reproduce the above copyright notice, this list
//    of conditions and the following disclaimer in the documentation and/or other
//    materials provided with the distribution.
//
// 3. Neither the name of the copyright holder nor the names of its contributors may be
//    used to endorse or promote products derived from this software without specific
//    prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
// EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
// MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL
// THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
// PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
// STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF
// THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

//! The daemon's wire, read through core's client.
//!
//! One door, one target (shekyl-core `RPC_CHANNEL.md` RT-15: one target per
//! client, never a ladder). The wallet's own node, the default, is called
//! on its owner's leg (the node's manager): "this computer", peer-checked,
//! with every grant, since the wallet started that node and is its host's
//! administrator. A service node on this computer, and a node on another
//! computer, are called over the channel with this account's key, with
//! what its operator enrolled (RT-W12; [`crate::node_link`]). No call goes
//! to a node in plaintext.
//!
//! Every call is a row of `shekyl_rpc_types::wire`, made with
//! [`shekyl_rpc_client::Rpc::call`], and every reply is core's own type
//! (shekyl-core RK-D1). The wallet keeps no reply type of its own, so a
//! wire change is a compile error here, never a field that silently reads
//! zero.

use shekyl_rpc_client::{ErrorClass, RpcError, RpcMethod};
use shekyl_rpc_transport::local::LocalFault;
use shekyl_rpc_transport::JsonRpcError;

use crate::node_link::{Door, Pointed, Refused};

/// The channel door the wallet reads, when it is a channel: the node on
/// another computer the person named, or the service node on this one,
/// with the generation of the pointing it was read from. `None`: the
/// wallet's own node, over its owner's leg.
pub(crate) async fn channel_door(
    state: &crate::state::AppState,
    node: &crate::daemon_manager::DaemonManager,
) -> Option<Pointed> {
    // The network, the node and the generation in one read: never a node
    // named for one network paired with another, nor with a later pointing.
    let crate::state::Pointing {
        network,
        remote,
        generation,
    } = state.pointing().await;
    let network = network.network();
    let door = match remote {
        Some(remote) => Door::Remote(remote, network),
        None if node.is_service().await => {
            // Without an account root there is no key; core's own default
            // then says so at the first read.
            Door::Service(network, state.root.client_key_file(network).ok())
        }
        None => return None,
    };
    Some(Pointed { door, generation })
}

/// Call `M` on the wallet's node: over the channel to the node the person
/// named or the service node on this computer, or over the owner's leg of
/// the node this wallet started. The door decides the leg; a failure on
/// one is never retried on another.
pub(crate) async fn node_call<M: RpcMethod>(
    state: &crate::state::AppState,
    node: &crate::daemon_manager::DaemonManager,
    request: M::Request,
    what: &str,
) -> Result<M::Reply, String>
where
    M::Request: Send + 'static,
    M::Reply: Send + 'static,
{
    node_read::<M>(state, node, request, what)
        .await
        .map_err(|refused| refused.words)
}

/// [`node_call`], with the grant the node did not give this account when
/// that is why it refused, for a page that says what to enroll.
pub(crate) async fn node_read<M: RpcMethod>(
    state: &crate::state::AppState,
    node: &crate::daemon_manager::DaemonManager,
    request: M::Request,
    what: &str,
) -> Result<M::Reply, Refused>
where
    M::Request: Send + 'static,
    M::Reply: Send + 'static,
{
    match channel_door(state, node).await {
        Some(pointed) => crate::node_link::call::<M>(&state.link, &pointed, request, what).await,
        None => node
            .own_call::<M>(request, what)
            .await
            .map_err(Refused::from),
    }
}

/// A failed call on the owner's leg in the person's words. A failed peer
/// check is said as core says it, whole: it is a security failure, not a
/// node that is away.
pub(crate) fn said_local(e: &JsonRpcError<LocalFault>, what: &str) -> String {
    match e {
        JsonRpcError::Transport(fault) => fault.to_string(),
        JsonRpcError::Refusal(refusal) if refusal.class == ErrorClass::OutsideTheGrant => {
            format!("This node does not let this wallet see or change {what}.")
        }
        JsonRpcError::Refusal(refusal) => refusal.diagnostic.message.clone(),
        JsonRpcError::NoSuchMethod(_) => different_version(what),
        JsonRpcError::Malformed(detail) => {
            format!("Could not read {what} from the node: {detail}")
        }
    }
}

/// The words for a node that serves no such method: another RPC version.
fn different_version(what: &str) -> String {
    format!(
        "This node runs a different version of the daemon than this wallet, so it cannot \
         answer for {what}. Update the node or the wallet so they match."
    )
}

/// A failed call in the person's words, read from the error's type: a
/// refusal by its class (`RPC_WIRE.md` RW-Q3), never by its message.
pub(crate) fn said(e: &RpcError, what: &str) -> String {
    match e {
        // The connection does not hold the method's grant (`RPC_CHANNEL.md`
        // §6.1): the node did not enroll it for this account's key.
        RpcError::Refused(refusal) if refusal.class == ErrorClass::OutsideTheGrant => {
            format!("This node does not let this wallet see or change {what}.")
        }
        RpcError::Refused(refusal) => refusal.diagnostic.message.clone(),
        RpcError::NoSuchMethod(_) => different_version(what),
        // A failed peer check is a security failure, said whole in core's
        // sentence. A service that published no channel is said in the
        // GUI's words: core's names the daemon's options (rule 81).
        RpcError::PeerCheck(_) => e.to_string(),
        RpcError::Service(_) => crate::daemon_manager::SERVICE_CLOSED.to_owned(),
        RpcError::Channel(fault, _) => crate::node_link::channel_words(*fault),
        other => format!("Could not read {what} from the node: {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use shekyl_rpc_client::{Diagnostic, Refusal};

    fn refused(class: ErrorClass, code: &str, message: &str) -> RpcError {
        RpcError::Refused(Refusal::new(
            class,
            Diagnostic {
                code: code.into(),
                parameter: Default::default(),
                message: message.into(),
            },
        ))
    }

    /// **A service on this computer that takes no wallet connections is
    /// said as that, with what its operator does.** A service record with
    /// no channel, resolved by core's own resolver, reaches the person as
    /// the service's refusal, never as an unreadable key or bundle. Red
    /// edit: in `said`, drop the `RpcError::Service` arm (it falls to the
    /// generic words).
    #[test]
    fn a_service_with_no_channel_is_said_as_the_service_s_refusal() {
        use shekyl_engine_core::Network;
        use shekyl_rpc_rendezvous::{service_record_path, Instance, ServiceRecord};
        use shekyl_rpc_transport::local::LocalTarget;
        let dir = std::env::temp_dir().join(format!(
            "shekyl-gui-service-closed-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let (owner, services) = (dir.join("s"), dir.join("services"));
        std::fs::create_dir_all(&owner).unwrap();
        std::fs::create_dir_all(&services).unwrap();
        std::fs::write(
            service_record_path(
                &services,
                &Network::Regtest.network_id(),
                &Instance::Default,
            ),
            ServiceRecord {
                channel: None,
                view: None,
            }
            .bytes(),
        )
        .unwrap();
        let here = LocalTarget::test_override(
            Network::Regtest,
            &Instance::Default,
            Some(&owner),
            Some(&services),
        );
        let Err(fault) = shekyl_rpc_transport::service_channel(&here, Network::Regtest, None)
        else {
            panic!("a service with no channel is no door");
        };
        assert_eq!(
            said(&RpcError::from(fault), "the status"),
            crate::daemon_manager::SERVICE_CLOSED
        );
        drop(std::fs::remove_dir_all(&dir));
    }

    #[test]
    fn a_grant_refusal_is_read_by_its_class_not_its_message() {
        let e = refused(
            ErrorClass::OutsideTheGrant,
            "grant.outside",
            "anything at all",
        );
        assert_eq!(
            said(&e, "mining"),
            "This node does not let this wallet see or change mining."
        );
    }

    #[test]
    fn another_refusal_carries_the_node_s_own_sentence() {
        let e = refused(
            ErrorClass::RefusedByMethod,
            "mine.address.unset",
            "the node has no mining address",
        );
        assert_eq!(said(&e, "mining"), "the node has no mining address");
    }

    #[test]
    fn a_method_the_node_lacks_names_the_version_gap() {
        let msg = said(
            &RpcError::NoSuchMethod("daemon_status"),
            "the node's status",
        );
        assert!(msg.contains("different version"), "{msg}");
        assert!(!msg.contains("daemon_status"), "no protocol names: {msg}");
    }
}
