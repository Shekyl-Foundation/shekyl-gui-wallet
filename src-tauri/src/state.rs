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

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

use crate::account_root::AccountRoot;
use crate::{engine_session, gui_config};
use shekyl_engine_core::Network;

/// The networks a wallet can be on: the wallet contract's three
/// (`wallet_rpc.yaml`, `MAINNET` / `TESTNET` / `STAGENET`). Core's
/// [`Network`] also has regtest, whose row alone serves the test levers
/// (NI-R6) and which no wallet contract names, so this type stays the
/// contract's and maps to core's in [`NetworkType::network`], the one
/// mapping. Every fact about a network (its name, which is also its data
/// directory, and its ports) is read from core's row through it; the GUI
/// holds none.
///
/// The default is mainnet (Rick, 2026-11-13).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NetworkType {
    #[default]
    Mainnet,
    Testnet,
    Stagenet,
}

impl NetworkType {
    /// Every wallet network.
    pub const ALL: [Self; 3] = [Self::Mainnet, Self::Testnet, Self::Stagenet];

    /// Core's network: its row holds every fact about it.
    pub const fn network(self) -> Network {
        match self {
            Self::Mainnet => Network::Mainnet,
            Self::Testnet => Network::Testnet,
            Self::Stagenet => Network::Stagenet,
        }
    }

    /// The network's name, from core's row (`mainnet`, ...).
    pub const fn as_str(self) -> &'static str {
        self.network().name()
    }

    /// The network a name names, among the wallet's networks.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|n| n.as_str() == name)
    }
}

pub struct AppState {
    // Daemon
    /// The network the wallet is on and the node it reads there: one value
    /// under one lock. Read through [`AppState::pointing`],
    /// [`AppState::network`] and [`AppState::remote`], which return copies,
    /// and written whole through [`AppState::point`]. A node read resolves
    /// its door from both (`daemon_rpc::node_door`), so they are never
    /// read apart, and with no guard handed out none is held across a read.
    pointing: RwLock<Pointing>,
    /// The one channel held to the node the wallet reads, when that is a
    /// channel; shared by every read and the engine.
    pub link: std::sync::Arc<crate::node_link::NodeLink>,
    /// Where the GUI's settings are kept: this account's file, named once
    /// at the start; a test's state names its own or none.
    pub settings: gui_config::Store,

    // Wallet directory / open metadata
    /// This account's per-account root as the app's start left it: the
    /// default wallet directory, or why there is none.
    pub root: AccountRoot,
    /// The wallet directory the person chose, taken as given on every
    /// network; `None` when they chose none. Read the wallet directory
    /// through [`AppState::wallet_dir`], which gives the network's default
    /// when there is no choice.
    pub wallet_dir: RwLock<Option<PathBuf>>,
    /// `Some(path)` when the persisted wallet-dir override was
    /// unreachable at startup and we fell back to the platform default.
    /// Surfaced via `get_wallet_dir` so the UI can warn the user;
    /// cleared by `set_wallet_dir` / `reset_wallet_dir` once the user
    /// picks a working location.
    pub wallet_dir_warning: RwLock<Option<PathBuf>>,
    pub wallet_open: RwLock<bool>,
    pub wallet_name: RwLock<Option<String>>,
    /// Pure-Rust Engine session — the sole wallet backend.
    ///
    /// Its mutex is also the session guard. Whatever opens or closes a
    /// wallet, and whatever changes the network or the node address, holds
    /// it from its first read of them to its last write, and tells the
    /// node's manager of the wallet inside it. So a wallet is never opened
    /// on a network or a node that a change is replacing, and the manager
    /// hears of opens and closes in the order they happened. Lock order:
    /// this guard, then the fields above, then the manager.
    pub engine: tokio::sync::Mutex<engine_session::EngineSession>,
    /// The Tor a stake's serving host runs, which the session reads at
    /// each open. Set once when the app starts, before the window opens, so
    /// no open reads it unset; unset is core's discovery.
    pub tor_file: engine_session::TorFileCell,
}

/// The network the wallet is on, and the node on another computer the
/// person named for it (core RT-W12). `remote` is `None` for "this
/// computer", the one target (core `RPC_CHANNEL.md` RT-15), reached over its
/// owner's leg, or over its loopback channel when it runs as a service. A
/// node on another computer is named for one network (its bundle and this
/// account's key are that network's), so the two change together.
#[derive(Debug, Clone)]
pub struct Pointing {
    pub network: NetworkType,
    pub remote: Option<crate::remote_node::RemoteNode>,
    /// Which pointing this is: one more at each [`AppState::point`]. A read
    /// carries the generation its door was resolved from, and the held
    /// channel refuses a read from an earlier one
    /// ([`crate::node_link::NodeLink::transport`]), so a read that began
    /// before a change of node never replaces the channel of the node
    /// pointed at since.
    pub generation: u64,
}

impl AppState {
    /// The app's state on mainnet, for a test: no root, so nothing is read
    /// from or made in the home of the account the tests run under.
    #[cfg(test)]
    pub fn new() -> Self {
        Self::on(
            NetworkType::default(),
            gui_config::Store::none(),
            AccountRoot::NoHome,
        )
    }

    /// The app's state on `net`, the network its node starts on, with its
    /// settings kept in `settings` and its default wallet directory read
    /// off `root`.
    pub fn on(net: NetworkType, settings: gui_config::Store, root: AccountRoot) -> Self {
        let saved = settings.load();
        let remote = saved
            .remote_node
            .as_ref()
            .and_then(|kept| crate::remote_node::restore(kept, &root, net.network()));
        let resolved = gui_config::resolve_wallet_dir(saved);
        let tor_file = engine_session::TorFileCell::default();
        Self {
            pointing: RwLock::new(Pointing {
                network: net,
                remote,
                generation: 0,
            }),
            link: std::sync::Arc::default(),
            settings,
            root,
            wallet_dir: RwLock::new(resolved.choice),
            wallet_dir_warning: RwLock::new(resolved.fallback_from),
            wallet_open: RwLock::new(false),
            wallet_name: RwLock::new(None),
            engine: tokio::sync::Mutex::new(engine_session::EngineSession::with_tor_file(
                tor_file.clone(),
            )),
            tor_file,
        }
    }

    /// The wallet directory: the person's choice, else the default of the
    /// network the wallet is on now (`wallets/<network>` in the root), else
    /// the words that say why there is none. The default is read here, not
    /// kept, because the network changes while the app runs.
    pub async fn wallet_dir(&self) -> Result<PathBuf, String> {
        let network = self.network().await;
        self.wallet_dir_on(network).await
    }

    /// The wallet directory for `network`: the person's choice, else that
    /// network's default. A create, open or restore reads the network once
    /// inside the session guard and its directory from that same read, so a
    /// switch between two reads cannot put a wallet in another network's
    /// folder.
    pub async fn wallet_dir_on(&self, network: NetworkType) -> Result<PathBuf, String> {
        match self.wallet_dir.read().await.clone() {
            Some(dir) => Ok(dir),
            None => self.root.default_wallet_dir(network.network()),
        }
    }

    /// The network and the node, read together: a copy, the lock released.
    pub async fn pointing(&self) -> Pointing {
        self.pointing.read().await.clone()
    }

    /// The network the wallet is on now.
    pub async fn network(&self) -> NetworkType {
        self.pointing.read().await.network
    }

    /// The node on another computer the person named, if any.
    pub async fn remote(&self) -> Option<crate::remote_node::RemoteNode> {
        self.pointing.read().await.remote.clone()
    }

    /// Put the wallet on `network` and the node `remote` names for it
    /// (`None`: this computer's), in one write, and return the new
    /// pointing's generation. A change holds the session guard around this
    /// (see [`AppState::engine`]) and tells the held channel the generation
    /// ([`crate::node_link::NodeLink::moved_to`]).
    pub async fn point(
        &self,
        network: NetworkType,
        remote: Option<crate::remote_node::RemoteNode>,
    ) -> u64 {
        let mut pointing = self.pointing.write().await;
        // One per change the person makes: a u64 does not run out.
        let generation = pointing.generation + 1;
        *pointing = Pointing {
            network,
            remote,
            generation,
        };
        generation
    }
}

#[cfg(test)]
mod wallet_dir_tests {
    use super::*;

    use crate::account_root::NO_WALLET_DIR;

    /// With no home and no choice, a command that needs the wallet
    /// directory refuses in words.
    #[tokio::test]
    async fn no_wallet_dir_refuses_in_words() {
        let state = AppState::new();
        assert_eq!(*state.wallet_dir.read().await, None);
        assert_eq!(state.wallet_dir().await, Err(NO_WALLET_DIR.to_owned()));
    }

    /// A root the start could not make gives no default wallet directory:
    /// a command that needs one says which folder failed and why, and
    /// nothing makes the root without its protections. Red edit: a
    /// default read off the root's path whatever the start left (the old
    /// `default_wallet_dir()`) fails here.
    #[tokio::test]
    async fn a_root_not_made_gives_no_wallet_dir_and_says_why() {
        let root =
            std::env::temp_dir().join(format!("shekyl-gui-state-root-{}", std::process::id()));
        let state = AppState::on(
            NetworkType::Testnet,
            gui_config::Store::none(),
            AccountRoot::not_made_at(root.clone()),
        );
        assert_eq!(*state.wallet_dir.read().await, None);
        let words = state.wallet_dir().await.unwrap_err();
        assert!(words.contains(&root.display().to_string()), "{words}");
        assert!(!root.exists(), "nothing made the root");
    }

    /// Each network's wallets are in their own folder, read off the network
    /// the wallet is on when it is needed (Rick, 2026-11-20), and a folder
    /// the person chose is used on every network as given. Red edit: the
    /// default fixed at the start (the old `AppState::on`) keeps a switched
    /// wallet in the first network's folder.
    #[tokio::test]
    async fn the_default_wallet_dir_follows_the_network_and_a_choice_does_not() {
        let root = std::path::PathBuf::from("root");
        let state = AppState::on(
            NetworkType::Mainnet,
            gui_config::Store::none(),
            AccountRoot::Ready(root.clone()),
        );
        assert_eq!(
            state.wallet_dir().await,
            Ok(root.join("wallets").join("mainnet"))
        );
        state.point(NetworkType::Testnet, None).await;
        assert_eq!(
            state.wallet_dir().await,
            Ok(root.join("wallets").join("testnet"))
        );
        let chosen = std::path::PathBuf::from("chosen");
        *state.wallet_dir.write().await = Some(chosen.clone());
        assert_eq!(state.wallet_dir().await, Ok(chosen.clone()));
        state.point(NetworkType::Stagenet, None).await;
        assert_eq!(state.wallet_dir().await, Ok(chosen));
    }
}
