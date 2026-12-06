// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The wallet's status for the page: whether its node answers and has
//! caught up, from one read through one door, or why the node refuses this
//! wallet when it refuses every read.

use serde::Serialize;
use tauri::State;

use crate::daemon_rpc;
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
    /// The node's own flag that it has caught up (`daemon_status`).
    pub synced: bool,
    /// Why the node refuses this wallet at every read, in the person's
    /// words, with what its operator or the person does
    /// ([`crate::node_link::Refused::terminal`]); `None` when the node
    /// answered, or is only away and is asked again at the next read.
    pub refusal: Option<String>,
}

#[tauri::command]
pub async fn get_wallet_status(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
) -> Result<WalletStatus, String> {
    // One door for the read and its labels: a change of node in between
    // never names one node's status with another's network or address.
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
    Ok(wallet_status(&door, read, wallet_open, wallet_name))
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
        Err(refused) => (false, false, refused.terminal.then_some(refused.words)),
    };
    WalletStatus {
        connected,
        wallet_open,
        wallet_name,
        remote_endpoint: door.remote_endpoint(),
        network: door.network_name().into(),
        synced,
        refusal,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// **A node that refuses this wallet at every read is said with its
    /// words; one that is away is not.** The status is labelled with the
    /// door the read went through, never a second read of the pointing.
    /// Red edits: in `wallet_status`, drop the refusal (`None` for every
    /// failure, as before), or keep it whatever `terminal` says.
    #[test]
    fn a_status_says_a_refusal_only_when_it_is_terminal() {
        use crate::daemon_rpc::NodeDoor;
        use crate::node_link::{Door, Pointed, Refused};
        use shekyl_engine_core::Network;
        let service = NodeDoor::Channel(Pointed {
            door: Door::Service(Network::Stagenet, None),
            generation: 3,
        });
        let refused = |terminal| Refused {
            words: "refused".to_owned(),
            missing: None,
            terminal,
        };

        let answered = wallet_status(&service, Ok(true), true, Some("w".to_owned()));
        assert!(answered.connected && answered.synced);
        assert_eq!(answered.refusal, None);
        assert_eq!(answered.network, "stagenet", "the door's network");
        assert_eq!(answered.remote_endpoint, None);

        let terminal = wallet_status(&service, Err(refused(true)), true, None);
        assert!(!terminal.connected);
        assert_eq!(terminal.refusal.as_deref(), Some("refused"));

        let away = wallet_status(
            &NodeDoor::Own(crate::state::NetworkType::Testnet),
            Err(refused(false)),
            false,
            None,
        );
        assert!(!away.connected);
        assert_eq!(away.refusal, None, "asked again at the next read");
        assert_eq!(away.network, "testnet");
    }
}
