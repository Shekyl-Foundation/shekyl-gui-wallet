// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The wallet's status for the page: whether its node answers and has
//! caught up, from one read through one door, or why the node refuses this
//! wallet when it refuses every read.

use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use tracing::warn;

use crate::at_tip::Standing;
use crate::daemon_rpc;
use crate::node_link::Remedy;
use crate::state::AppState;
use shekyl_rpc_client::wire::DaemonStatus;
use shekyl_rpc_types::kinds::NoParams;

#[derive(Debug, Serialize)]
pub struct WalletStatus {
    pub connected: bool,
    pub wallet_open: bool,
    pub wallet_name: Option<String>,
    /// The node on another computer the wallet reads, as typed; `None`
    /// for this computer's node.
    pub remote_endpoint: Option<String>,
    pub network: String,
    /// The prefix [`Self::network`]'s addresses start with, as core spells
    /// it (`Prefixes::classical`). An empty address field shows it, so the
    /// wallet keeps no copy of core's prefixes to drift when core adds a
    /// network.
    pub address_prefix: &'static str,
    /// The node's own flag that it has caught up (`daemon_status`).
    pub synced: bool,
    /// This wallet is behind its node by any number of blocks
    /// ([`crate::at_tip::standing`]).
    /// The header says syncing while this is true, even when
    /// [`Self::synced`] is.
    pub catching_up: bool,
    /// Why the node refuses this wallet at every read, and what ends it
    /// ([`crate::node_link::Refused::remedy`]); `None` when the node
    /// answered, or is only away and is asked again at the next read.
    pub refusal: Option<StandingRefusal>,
}

/// A refusal every read meets until someone acts.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct StandingRefusal {
    /// Why, in the person's words, with what its operator or the person
    /// does.
    pub words: String,
    /// What ends it: the page offers "Connect again" only when that can.
    pub remedy: Remedy,
}

#[tauri::command]
pub async fn get_wallet_status(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
) -> Result<WalletStatus, String> {
    // One door for the read and its labels: a change of node in between
    // never names one node's status with another's network or address.
    // Core says where the wallet stands, without waiting on its sync leg.
    // A node this wallet refuses closes the wallet here, the same close a
    // lock uses: the open returned without one, against a node that was
    // away, so this read is what meets the refusal. The session lock is let
    // go before core is asked, so the close names the engine it was asked
    // about: a wallet opened meanwhile is not the one refused.
    let shared = state.engine.lock().await.shared_engine();
    let mut catching_up = false;
    if let Some(shared) = shared {
        let standing = crate::at_tip::standing(&shared).await;
        // Let go before the close, which needs the engine to itself.
        let asked = Arc::downgrade(&shared);
        drop(shared);
        match standing {
            Standing::CatchingUp => catching_up = true,
            Standing::NotBehind => {}
            Standing::RefusesNode(words) => {
                warn!(error = %words, "the wallet refuses its node; closing it");
                // A close that cannot finish leaves the wallet open, and the
                // next status read meets the same refusal and closes it then.
                let _ = crate::lifecycle::close_refused_wallet(&state, &node, &asked).await;
            }
        }
    }
    let door = daemon_rpc::node_door(&state, &node).await;
    let wallet_open = *state.wallet_open.read().await;
    let wallet_name = state.wallet_name.read().await.clone();
    let read = daemon_rpc::node_read_at::<DaemonStatus>(
        &state,
        &node,
        &door,
        NoParams,
        "the node's status",
    )
    .await
    .map(|status| status.synchronized);
    let mut status = wallet_status(&door, read, wallet_open, wallet_name);
    status.catching_up = catching_up;
    Ok(status)
}

/// The wallet's status from one read of the node through `door`: whether
/// it answered and has caught up, or why it refuses this wallet when it
/// refuses every read.
fn wallet_status(
    door: &daemon_rpc::NodeDoor,
    read: Result<bool, crate::node_link::Refused>,
    wallet_open: bool,
    wallet_name: Option<String>,
) -> WalletStatus {
    let (connected, synced, refusal) = match read {
        Ok(synced) => (true, synced, None),
        Err(refused) => {
            let words = refused.words;
            let standing = refused
                .remedy
                .map(|remedy| StandingRefusal { words, remedy });
            (false, false, standing)
        }
    };
    WalletStatus {
        connected,
        wallet_open,
        wallet_name,
        remote_endpoint: door.remote_endpoint(),
        network: door.network_name().into(),
        address_prefix: door.network().prefixes().classical,
        synced,
        catching_up: false,
        refusal,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// **A node that refuses this wallet at every read is said with its
    /// words and what ends it; one that is away is not.** The status is
    /// labelled with the door the read went through, never a second read
    /// of the pointing, and carries core's address prefix for that door's
    /// network. Red edits: in `wallet_status`, drop the refusal
    /// (`None` for every failure, as before), keep it whatever `remedy`
    /// says, or say every remedy as `ConnectAgain`; give every network
    /// mainnet's prefix.
    #[test]
    fn a_status_says_a_refusal_only_when_every_read_meets_it() {
        use crate::daemon_rpc::NodeDoor;
        use crate::node_link::{Door, Pointed, Refused};
        use shekyl_engine_core::Network;
        let service = NodeDoor::Channel(Pointed {
            door: Door::Service(Network::Stagenet, None),
            generation: 3,
        });
        let refused = |remedy| Refused {
            words: "refused".to_owned(),
            missing: None,
            remedy,
        };
        let standing = |remedy| {
            Some(StandingRefusal {
                words: "refused".to_owned(),
                remedy,
            })
        };

        let answered = wallet_status(&service, Ok(true), true, Some("w".to_owned()));
        assert!(answered.connected && answered.synced);
        assert_eq!(answered.refusal, None);
        assert_eq!(answered.network, "stagenet", "the door's network");
        assert_eq!(
            answered.address_prefix,
            Network::Stagenet.prefixes().classical,
            "core's prefix for the door's network"
        );
        assert_eq!(answered.remote_endpoint, None);

        for remedy in [Remedy::ConnectAgain, Remedy::Restart] {
            let said = wallet_status(&service, Err(refused(Some(remedy))), true, None);
            assert!(!said.connected);
            assert_eq!(said.refusal, standing(remedy));
        }
        // The page reads the remedy by these names (`types/daemon.ts`).
        assert_eq!(
            serde_json::to_value(standing(Remedy::Restart)).unwrap(),
            serde_json::json!({ "words": "refused", "remedy": "restart" })
        );
        assert_eq!(
            serde_json::to_value(Remedy::ConnectAgain).unwrap(),
            serde_json::json!("connect_again")
        );

        let away = wallet_status(
            &NodeDoor::Own(crate::state::NetworkType::Testnet),
            Err(refused(None)),
            false,
            None,
        );
        assert!(!away.connected);
        assert_eq!(away.refusal, None, "asked again at the next read");
        assert_eq!(away.network, "testnet");
        assert_eq!(away.address_prefix, "tshekyl", "a testnet address's prefix");
    }
}
