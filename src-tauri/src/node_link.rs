// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The wallet's one channel to the node it reads, held while that node is
//! the one configured (shekyl-core RT-W12).
//!
//! A node on another computer, or a service node on this one, is reached
//! over the channel with this account's key. The GUI holds one transport
//! for it, and the status reads, the mining page and the wallet engine all
//! use clones of it: one pool, inside the node's limit of sessions per key,
//! which the CLI and the wallet RPC of this account share. The pool itself
//! stops at a refusal of this key (not enrolled, revoked, not the node of
//! the bundle) and dials no more: nothing here retries it. The pool asks
//! the node anew only when the person names another node or asks to
//! connect again, which is how an enrollment or a grant the operator added
//! is taken up (grants are read when a connection opens). Connecting again
//! with a wallet open renews the held channel's pool in place
//! ([`NodeLink::reopen`]), because the wallet's engine holds a clone of it
//! from its open and must be renewed with it.
//!
//! A read resolves its door from one pointing of the wallet and carries
//! that pointing's generation ([`Pointed`]). The link holds the channel of
//! the newest generation it has seen and refuses a read from an earlier
//! one, so a read that began before a change of node cannot put the old
//! node's channel back in place of the one the wallet opened on since.

use serde::Serialize;
use shekyl_engine_core::Network;
use shekyl_rpc_client::{ErrorClass, Rpc, RpcError, RpcMethod, WalletChannelFault};
use shekyl_rpc_grants::{Grant, GrantSet};
use shekyl_rpc_transport::local::CALL_WITHIN;
use shekyl_rpc_transport::{DaemonTarget, DaemonTransport, ResolvedDaemon};
use shekyl_rpc_types::operator::{Ceiling, Command};

use crate::remote_node::RemoteNode;

/// Which channel the held transport reaches. Two doors are the same only
/// when every part of them is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Door {
    /// A node on another computer, on `network`.
    Remote(RemoteNode, Network),
    /// The service node on this computer, on `network`, over its loopback
    /// channel, with this account's key for the network; `None` when the
    /// account has no root, and core's default then says why.
    Service(Network, Option<std::path::PathBuf>),
}

impl Door {
    /// Core's target for this door.
    ///
    /// # Errors
    ///
    /// The person's words for a node on another computer that cannot be
    /// read as kept ([`RemoteNode::target`]): its bundle is gone, or it no
    /// longer reads.
    pub(crate) fn target(&self) -> Result<DaemonTarget, String> {
        match self {
            Self::Remote(node, network) => node.target(*network),
            Self::Service(network, key_file) => Ok(DaemonTarget::ThisComputer {
                network: *network,
                key_file: key_file.clone(),
            }),
        }
    }

    /// The network this door's node runs: the one every command shown for
    /// its operator names.
    pub(crate) fn network(&self) -> Network {
        match self {
            Self::Remote(_, network) | Self::Service(network, _) => *network,
        }
    }

    /// The account key this door presents, where the account has one.
    pub(crate) fn key_file(&self) -> Option<&std::path::Path> {
        match self {
            Self::Remote(node, _) => node.key_file(),
            Self::Service(_, key_file) => key_file.as_deref(),
        }
    }
}

/// A door, and the generation of the pointing it was read from
/// ([`crate::state::Pointing::generation`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Pointed {
    /// Where the channel goes.
    pub door: Door,
    /// The pointing it was read from.
    pub generation: u64,
}

/// Why the link gives a read no transport.
#[derive(Debug)]
pub(crate) enum Unheld {
    /// The node the read chose is no longer the wallet's: the wallet was
    /// pointed elsewhere after the read resolved its door, or this
    /// account's own node took this computer's rendezvous from the service
    /// the read chose.
    Moved,
    /// The door does not resolve: the key or the bundle cannot be read, or
    /// a service record is unusable.
    Unresolved(RpcError),
    /// The door names a node on another computer that cannot be read as
    /// kept, in the person's words: its bundle is gone, or it no longer
    /// reads ([`Door::target`]).
    Unusable(String),
}

impl Unheld {
    /// The read of `what` refused: a door that does not resolve, or a kept
    /// node that cannot be read, is refused at every read until someone
    /// acts; a change of node is not.
    pub(crate) fn refused(&self, what: &str) -> Refused {
        Refused {
            words: self.said(what),
            missing: None,
            remedy: match self {
                Self::Moved => None,
                Self::Unresolved(e) => remedy(e),
                Self::Unusable(_) => Some(Remedy::ConnectAgain),
            },
        }
    }

    /// In the person's words, for a read of `what`.
    pub(crate) fn said(&self, what: &str) -> String {
        match self {
            Self::Moved => format!(
                "The wallet changed nodes while reading {what}. The next read asks the node it \
                 uses now."
            ),
            Self::Unresolved(e) => crate::daemon_rpc::said(e, what),
            Self::Unusable(words) => words.clone(),
        }
    }
}

/// The held transport, the door it reaches, and the newest pointing the
/// link has seen.
#[derive(Default)]
struct Held {
    generation: u64,
    at: Option<(Door, DaemonTransport)>,
}

/// The held transport and the door it reaches.
#[derive(Default)]
pub(crate) struct NodeLink {
    held: tokio::sync::Mutex<Held>,
}

impl NodeLink {
    /// The transport for `pointed`: the one held, when it reaches the
    /// door; otherwise a new one, held in its place. A door from a newer
    /// pointing than any seen drops what is held first. Nothing dials here
    /// (core resolves the door from files): the first call admits the key.
    ///
    /// # Errors
    ///
    /// - [`Unheld::Moved`]: the door is from an earlier pointing than one
    ///   already seen, and what is held is kept; or a service door now
    ///   resolves to this account's own node, which is read on its owner's
    ///   leg, never held here.
    /// - [`Unheld::Unusable`]: a node on another computer that cannot be
    ///   read as kept.
    /// - [`Unheld::Unresolved`]: the door does not resolve.
    ///
    /// After either of the last two nothing is held, and the next read
    /// resolves again, which reads files and dials nothing.
    pub(crate) async fn transport(&self, pointed: &Pointed) -> Result<DaemonTransport, Unheld> {
        let mut held = self.held.lock().await;
        if pointed.generation < held.generation {
            return Err(Unheld::Moved);
        }
        if pointed.generation > held.generation {
            *held = Held {
                generation: pointed.generation,
                at: None,
            };
        }
        if let Some((at, rpc)) = held.at.as_ref() {
            if *at == pointed.door {
                return Ok(rpc.clone());
            }
        }
        let resolved = pointed
            .door
            .target()
            .map_err(Unheld::Unusable)?
            .resolve()
            .map_err(|fault| Unheld::Unresolved(fault.into()))?;
        let rpc = held_transport(&tokio::runtime::Handle::current(), resolved)?;
        held.at = Some((pointed.door.clone(), rpc.clone()));
        Ok(rpc)
    }

    /// Drop the held transport: the next read resolves its door again (the
    /// key, the bundle, a service's record) and opens a new pool, which
    /// asks the node again. "Connect again" with no wallet open; a change
    /// of node is [`Self::moved_to`]. A clone of the dropped transport is
    /// not moved: with a wallet open, connecting again is [`Self::reopen`].
    pub(crate) async fn reset(&self) {
        self.held.lock().await.at = None;
    }

    /// The wallet was pointed elsewhere, at `generation`: the held
    /// transport is dropped, and a read resolved from an earlier pointing
    /// is refused from now on, even when the new pointing reads no channel
    /// (this computer's own node) and so tells the link nothing itself.
    pub(crate) async fn moved_to(&self, generation: u64) {
        let mut held = self.held.lock().await;
        held.generation = held.generation.max(generation);
        held.at = None;
    }

    /// Connect again to the same node: the pool the held channel and every
    /// clone of it share, the open wallet's engine's included, is renewed in
    /// place and asks the node again (core `WalletChannel::reopen`). The
    /// door is kept; a held owner socket has no pool and nothing to reopen.
    pub(crate) async fn reopen(&self) {
        // Under the guard, so it is the held channel that is reopened. The
        // reopen resets core's pool under its own lock: it never awaits, and
        // never comes back to this link.
        if let Some((_, DaemonTransport::Channel(channel))) = self.held.lock().await.at.as_ref() {
            channel.reopen();
        }
    }

    /// Drop the held transport when it reaches a node on another computer
    /// on `network`: it opened with that network's bundle, which has been
    /// replaced. A door compares the bundle's path, not what the file says,
    /// so the held one would otherwise go on proving the old node.
    pub(crate) async fn forget_bundle_of(&self, network: Network) {
        let mut held = self.held.lock().await;
        if matches!(held.at.as_ref(), Some((Door::Remote(_, on), _)) if *on == network) {
            held.at = None;
        }
    }

    /// The door the held transport reaches, if one is held.
    #[cfg(test)]
    pub(crate) async fn held_door(&self) -> Option<Door> {
        self.held
            .lock()
            .await
            .at
            .as_ref()
            .map(|(door, _)| door.clone())
    }
}

/// A grant the node did not give this account, and the command its
/// operator runs to give it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MissingGrant {
    /// The grant's name, as the operator's command spells it.
    pub grant: &'static str,
    /// The command the node's operator runs on the node's computer.
    pub command: String,
}

/// A call refused, in the person's words, and the grant it lacked when
/// that is why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Refused {
    pub words: String,
    pub missing: Option<MissingGrant>,
    /// What ends the refusal, when every read through this door is refused
    /// the same way until someone acts. The wallet does not ask again on
    /// its own. `None` for a node that is away, busy or still starting: the
    /// next read asks it again.
    pub remedy: Option<Remedy>,
}

/// What ends a refusal that every read meets, and so what the page offers
/// beside its words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Remedy {
    /// Someone acts, then "Connect again" asks the node anew: its operator
    /// enrolls the key or changes the service, or the person imports the
    /// node's bundle.
    ConnectAgain,
    /// The wallet is closed and opened again. Nothing in this run of it
    /// can open a connection, so "Connect again" is not offered.
    Restart,
}

impl From<String> for Refused {
    fn from(words: String) -> Self {
        Self {
            words,
            missing: None,
            remedy: None,
        }
    }
}

/// What ends `e`, when it refuses every read until someone acts
/// ([`Refused::remedy`]): the channel's terminal faults as core names them,
/// a service on this computer that publishes no channel, and a failed peer
/// check latched at this computer, which "Connect again" re-checks (Rick,
/// 2026-12-10, Q2). A runtime that has gone is ended only by a restart.
pub(crate) fn remedy(e: &RpcError) -> Option<Remedy> {
    match e {
        RpcError::Channel(WalletChannelFault::RuntimeGone, _) => Some(Remedy::Restart),
        RpcError::Channel(fault, _) => fault.terminal().then_some(Remedy::ConnectAgain),
        // A latched refusal at "this computer": "Connect again" is the
        // person's re-check of it (Rick, 2026-12-10, Q2).
        RpcError::Service(_) | RpcError::PeerCheck(_) => Some(Remedy::ConnectAgain),
        _ => None,
    }
}

/// The transport the link holds for a door core resolved: a channel, and
/// only a channel. Its connections live on `runtime`, the app's own, for
/// as long as the link holds it.
///
/// # Errors
///
/// [`Unheld::Moved`] for an owner's leg. Only a service door resolves to
/// one: this account's own node took this computer's rendezvous after the
/// read chose the door. The read is said as a change of node, and the next
/// read takes the owner's leg, outside the link.
fn held_transport(
    runtime: &tokio::runtime::Handle,
    resolved: ResolvedDaemon,
) -> Result<DaemonTransport, Unheld> {
    match resolved {
        ResolvedDaemon::Owner(_) => Err(Unheld::Moved),
        channel @ ResolvedDaemon::Channel(_) => Ok(channel.open(runtime, CALL_WITHIN)),
    }
}

/// Call `M` over the held transport for `pointed`.
///
/// # Errors
///
/// [`Refused`]: the call's failure in the person's words, with the grant
/// it lacked when the node refused it for that.
pub(crate) async fn call<M: RpcMethod>(
    link: &NodeLink,
    pointed: &Pointed,
    request: M::Request,
    what: &str,
) -> Result<M::Reply, Refused>
where
    M::Request: Send,
{
    let rpc = link
        .transport(pointed)
        .await
        .map_err(|unheld| unheld.refused(what))?;
    match rpc.call::<M>(request).await {
        Ok(reply) => Ok(reply),
        Err(e) => Err(Refused {
            words: crate::daemon_rpc::said(&e, what),
            missing: missing_grant(&e, &rpc, &pointed.door),
            remedy: remedy(&e),
        }),
    }
}

/// The grant a refusal names, when the node refused the call for lacking
/// it, with the command that adds it to what the node already gives this
/// key. Read from the refusal's typed parameter, never its message.
fn missing_grant(e: &RpcError, rpc: &DaemonTransport, door: &Door) -> Option<MissingGrant> {
    let RpcError::Refused(refusal) = e else {
        return None;
    };
    if refusal.class != ErrorClass::OutsideTheGrant {
        return None;
    }
    let grant = Grant::from_name(refusal.diagnostic.parameter.get("grant")?)?;
    let DaemonTransport::Channel(channel) = rpc else {
        return None;
    };
    let (ceiling, _) = channel.granted()?;
    let access = crate::remote_node::key_access(door.network(), door.key_file()?).ok()?;
    // The node's operator has no invocation in hand: the whole line, its
    // network named (core's one spelling).
    Some(MissingGrant {
        grant: grant.name(),
        command: Command::ClientSet {
            fingerprint: &access.fingerprint,
            ceiling: Ceiling::Grants(ceiling.union(GrantSet::of(&[grant]))),
        }
        .invocation(door.network()),
    })
}

/// The line that enrolls `fingerprint` as a wallet on `network`'s node, as
/// core's one owner spells it.
fn enrolling(network: Network, fingerprint: [u8; 32]) -> String {
    Command::ClientAdd {
        fingerprint: &hex::encode(fingerprint),
    }
    .invocation(network)
}

/// A channel failure in the person's words (rule 81: no option names, no
/// protocol). Exhaustive, so a fault core adds does not compile until it
/// is said here.
pub(crate) fn channel_words(fault: WalletChannelFault) -> String {
    match fault {
        WalletChannelFault::NotEnrolled {
            network,
            fingerprint,
        } => format!(
            "This node has not enrolled this wallet yet. On the node's computer, its operator \
             runs: {}",
            enrolling(network, fingerprint)
        ),
        WalletChannelFault::Revoked {
            network,
            fingerprint,
        } => format!(
            "This node no longer admits this wallet. To admit it again, its operator runs: {}",
            enrolling(network, fingerprint)
        ),
        WalletChannelFault::NotTheDaemon => "The node at this address did not prove it is the \
             node whose bundle you imported. Check the address, and import the bundle again \
             from the node's operator."
            .to_owned(),
        WalletChannelFault::NotRecognised => "The node closed the connection before proving \
             who it is: it does not hold the key in the bundle you imported, or it runs another \
             network or version. Check the bundle, the network and the node's version with its \
             operator."
            .to_owned(),
        WalletChannelFault::Unreachable => "The node did not answer at this address. Check \
             that it is running, the address, and the SOCKS proxy if you use one."
            .to_owned(),
        WalletChannelFault::TimedOut => {
            "The connection to the node timed out. Check the connection to it.".to_owned()
        }
        WalletChannelFault::Busy => "The node is busy right now.".to_owned(),
        WalletChannelFault::PoolFull => {
            "This wallet's connections to the node are all in use. Wait for one to finish."
                .to_owned()
        }
        WalletChannelFault::SessionCap => "This account already holds as many connections to \
             the node as it admits. Close another Shekyl program of this account that uses it."
            .to_owned(),
        WalletChannelFault::Closed => "The node closed the connection during the call. Check \
             its status before sending again."
            .to_owned(),
        WalletChannelFault::Silent => "The node stopped responding during the call, so the \
             wallet ended the connection. The node may have stopped, or the connection to it may \
             have failed. Check its status before sending again."
            .to_owned(),
        WalletChannelFault::Budget => "The node did not answer in time. It may still be \
             working: check its status before sending again."
            .to_owned(),
        WalletChannelFault::RuntimeGone => "The wallet's connection to the node has stopped \
             working and cannot be opened again. Close Shekyl Wallet and open it again."
            .to_owned(),
        WalletChannelFault::Local => "The wallet could not open its connection to the node: \
             its key or the node's bundle could not be read. The wallet's log says which."
            .to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// **A refusal that recurs at every read names what ends it; an absence
    /// names nothing.** Core's terminal channel faults, a service that
    /// publishes no channel, a failed peer check at this computer, and a
    /// kept node that cannot be read are ended by connecting again once
    /// someone has acted. A runtime that has gone
    /// is ended only by a restart, and is never offered "Connect again".
    /// An unreachable or busy node, a full pool, a closed session, a silent
    /// node, a spent budget, and a change of node, are asked again at the
    /// next read. Red edits: in `remedy`, answer `None` for `RpcError::Service` or for
    /// `RpcError::PeerCheck`; drop the
    /// `RuntimeGone` arm (a restart is said as "Connect again"); answer
    /// `Some` for every channel fault.
    #[test]
    fn a_refusal_every_read_meets_names_what_ends_it() {
        let channel = |fault| RpcError::Channel(fault, String::new());
        for acted_on in [
            WalletChannelFault::NotEnrolled {
                network: Network::Testnet,
                fingerprint: [7; 32],
            },
            WalletChannelFault::Revoked {
                network: Network::Testnet,
                fingerprint: [7; 32],
            },
            WalletChannelFault::NotTheDaemon,
            WalletChannelFault::NotRecognised,
            WalletChannelFault::Local,
        ] {
            assert_eq!(
                remedy(&channel(acted_on)),
                Some(Remedy::ConnectAgain),
                "{acted_on:?}"
            );
        }
        assert_eq!(
            remedy(&channel(WalletChannelFault::RuntimeGone)),
            Some(Remedy::Restart)
        );
        for passing in [
            WalletChannelFault::Unreachable,
            WalletChannelFault::TimedOut,
            WalletChannelFault::Busy,
            WalletChannelFault::PoolFull,
            WalletChannelFault::SessionCap,
            WalletChannelFault::Closed,
            WalletChannelFault::Silent,
            WalletChannelFault::Budget,
        ] {
            assert_eq!(remedy(&channel(passing)), None, "{passing:?}");
        }
        assert_eq!(remedy(&RpcError::Service(None)), Some(Remedy::ConnectAgain));
        assert_eq!(
            remedy(&RpcError::PeerCheck("not a socket".to_owned())),
            Some(Remedy::ConnectAgain),
            "a latched peer check is re-checked by a person's \"Connect again\""
        );

        assert_eq!(
            Unheld::Unusable("gone".to_owned()).refused("x").remedy,
            Some(Remedy::ConnectAgain)
        );
        assert_eq!(
            Unheld::Unresolved(RpcError::Service(None))
                .refused("x")
                .remedy,
            Some(Remedy::ConnectAgain)
        );
        assert_eq!(Unheld::Moved.refused("x").remedy, None);
    }

    /// **The link never holds an owner's leg.** A service door that core
    /// resolves to the owner's leg (this account's node took the
    /// rendezvous after the read chose the door) is said as a change of
    /// node, and nothing is held: the next read takes the owner's leg,
    /// behind the manager's latch. Red edit: in `held_transport`, open the
    /// owner's leg as a channel is opened.
    #[tokio::test]
    async fn an_owner_s_leg_is_never_held() {
        use shekyl_rpc_rendezvous::Instance;
        use shekyl_rpc_transport::local::LocalTarget;
        let owner = LocalTarget::test_override(
            Network::Testnet,
            &Instance::Default,
            Some(std::path::Path::new("shekyl-gui-owner-leg")),
            None,
        );
        assert!(matches!(
            held_transport(
                &tokio::runtime::Handle::current(),
                ResolvedDaemon::Owner(owner)
            ),
            Err(Unheld::Moved)
        ));
    }

    /// A not-enrolled key and a revoked one say the operator's command,
    /// in core's one spelling, and no option name is spoken for any fault.
    /// The expectation is the owner's line itself, not this file's helper,
    /// so a helper that drifted from the owner fails here.
    #[test]
    fn channel_faults_are_said_without_option_names() {
        let fingerprint = [7u8; 32];
        let network = Network::Testnet;
        let command = Command::ClientAdd {
            fingerprint: &hex::encode(fingerprint),
        }
        .invocation(network);
        for fault in [
            WalletChannelFault::NotEnrolled {
                network,
                fingerprint,
            },
            WalletChannelFault::Revoked {
                network,
                fingerprint,
            },
        ] {
            assert!(channel_words(fault).ends_with(&command), "{fault:?}");
        }
        for fault in [
            WalletChannelFault::NotEnrolled {
                network,
                fingerprint,
            },
            WalletChannelFault::Revoked {
                network,
                fingerprint,
            },
            WalletChannelFault::NotTheDaemon,
            WalletChannelFault::NotRecognised,
            WalletChannelFault::Unreachable,
            WalletChannelFault::TimedOut,
            WalletChannelFault::Busy,
            WalletChannelFault::PoolFull,
            WalletChannelFault::SessionCap,
            WalletChannelFault::Closed,
            WalletChannelFault::Silent,
            WalletChannelFault::Budget,
            WalletChannelFault::RuntimeGone,
            WalletChannelFault::Local,
        ] {
            let words = channel_words(fault);
            assert!(!words.contains("daemon-"), "{fault:?}: {words}");
            assert!(!words.contains("bundle-file"), "{fault:?}: {words}");
        }
    }

    /// **A call cut off with no answer never reads as one that did not
    /// happen.** The node may have acted on it, so each such fault says to
    /// check before sending again. Red edit: drop that sentence from any of
    /// the three.
    #[test]
    fn a_call_cut_off_says_to_check_before_sending_again() {
        for fault in [
            WalletChannelFault::Closed,
            WalletChannelFault::Silent,
            WalletChannelFault::Budget,
        ] {
            let words = channel_words(fault);
            assert!(
                words
                    .to_lowercase()
                    .ends_with("check its status before sending again."),
                "{fault:?}: {words}"
            );
        }
    }
}
