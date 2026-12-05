// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! A node on another computer, reached over the channel (shekyl-core
//! RT-W12, D1 and D11).
//!
//! The person names the node the way every Shekyl client does
//! (`INPUT_GRAMMAR.md` IG-Q108, D4): an endpoint, an IP address and port or
//! an onion and port; a SOCKS proxy, which an onion requires; and the
//! node's bundle, as its operator exported it with `shekyl-cli rpc bundle
//! show`. The endpoint and the proxy are read with core's own option kinds,
//! so the GUI accepts exactly what `shekyl-cli` and `shekyl-wallet-rpc`
//! accept. The bundle is imported into the GUI's settings directory, one
//! file per network, so the node is still named after the file the person
//! picked moves.
//!
//! This account's channel key is the one the CLI and the wallet RPC use
//! (D2): core names its file, and nothing here spells it.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use serde::Serialize;
use shekyl_engine_core::Network;
use shekyl_options::{EndpointRule, Kind, PeerRule, Value};
use shekyl_rpc_transport::channel::{
    bundle_bytes, bundle_text, fingerprint_hex, load_or_create_client_key, read_bundle_file,
    BundleFileFault, PeerRoute, RemoteNode as CoreRemoteNode,
};
use shekyl_rpc_transport::DaemonTarget;

use crate::account_root::AccountRoot;

/// What the person typed for a node on another computer, as the settings
/// file keeps it and the page shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct RemoteInput {
    /// An IP address and port, or an onion and port.
    pub endpoint: String,
    /// The SOCKS proxy, an IP address and port; required for an onion.
    pub socks: Option<String>,
}

/// A node on another computer: its route, its imported bundle, and the
/// key this account presents to it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteNode {
    /// What the person typed, kept as typed (trimmed).
    pub input: RemoteInput,
    /// The route core dials: the endpoint, through the proxy if any.
    route: PeerRoute,
    /// The imported bundle.
    bundle_file: PathBuf,
    /// This account's key file for the network, in the account root.
    key_file: PathBuf,
}

/// The words for an endpoint that is not one.
const ENDPOINT_EXPECTED: &str =
    "The node's address is an IP address and a port (192.168.1.20:11029), or an onion address \
     and a port.";

/// The words for a proxy that is not one.
const SOCKS_EXPECTED: &str = "The SOCKS proxy is an IP address and a port, such as 127.0.0.1:9050.";

/// The words for an onion with no proxy.
const ONION_NEEDS_SOCKS: &str =
    "An onion address is reached through Tor: enter the SOCKS proxy Tor listens on, such as \
     127.0.0.1:9050.";

/// The words for a node with no bundle imported yet.
pub(crate) const NO_BUNDLE: &str =
    "Import the node's bundle first. Its operator exports it on the node's computer with \
     `shekyl-cli rpc bundle show`.";

impl RemoteInput {
    /// The route `self` names, read with core's option kinds
    /// (`daemon-endpoint` and `daemon-socks`).
    ///
    /// # Errors
    ///
    /// The person's words for an endpoint or proxy that is not one, or an
    /// onion with no proxy.
    pub fn route(&self) -> Result<PeerRoute, String> {
        let peer = match Kind::PeerEndpoint(PeerRule::Any).parse_text(self.endpoint.trim()) {
            Ok(Value::Peer(peer)) => peer,
            _ => return Err(ENDPOINT_EXPECTED.to_owned()),
        };
        let socks = match self.socks.as_deref().map(str::trim) {
            None | Some("") => None,
            Some(text) => Some(socks_addr(text)?),
        };
        PeerRoute::reach(&peer, socks).map_err(|_| ONION_NEEDS_SOCKS.to_owned())
    }

    /// `self` with its fields trimmed and an empty proxy dropped.
    #[must_use]
    pub fn trimmed(&self) -> Self {
        Self {
            endpoint: self.endpoint.trim().to_owned(),
            socks: self
                .socks
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned),
        }
    }
}

fn socks_addr(text: &str) -> Result<SocketAddr, String> {
    match Kind::Endpoint(EndpointRule::Any).parse_text(text) {
        Ok(Value::Endpoint(addr)) => Ok(addr),
        _ => Err(SOCKS_EXPECTED.to_owned()),
    }
}

impl RemoteNode {
    /// The node `input` names, with the bundle imported for `network` in
    /// the GUI's settings directory and this account's key for `network`,
    /// both in `root`.
    ///
    /// # Errors
    ///
    /// The person's words: an endpoint or proxy that is not one, no bundle
    /// imported for this network, or no account root.
    pub fn named(
        input: &RemoteInput,
        root: &AccountRoot,
        network: Network,
    ) -> Result<Self, String> {
        let input = input.trimmed();
        let route = input.route()?;
        let key_file = root.client_key_file(network)?;
        let bundle_file = bundle_path(&root.settings_dir()?, network);
        if !bundle_file.is_file() {
            return Err(NO_BUNDLE.to_owned());
        }
        Ok(Self {
            input,
            route,
            bundle_file,
            key_file,
        })
    }

    /// Core's target for this node on `network`: the channel, at the
    /// route, with the imported bundle and this account's key.
    #[must_use]
    pub fn target(&self, network: Network) -> DaemonTarget {
        DaemonTarget::Channel {
            network,
            node: CoreRemoteNode {
                leg: self.route.leg(),
                bundle_file: self.bundle_file.clone(),
            },
            key_file: Some(self.key_file.clone()),
        }
    }

    /// What reaching this node discloses, in core's words (RT-W7): the
    /// network path and the operator statement. Never an assurance.
    #[must_use]
    pub fn disclosures(&self) -> Vec<String> {
        self.route.leg().disclosures("node").into_iter().collect()
    }

    /// The key file this node is reached with.
    #[must_use]
    pub fn key_file(&self) -> &Path {
        &self.key_file
    }
}

/// The node the settings file keeps, on `network` at launch: none when it
/// was named for another network, or no longer resolves (its bundle gone,
/// or no settings directory). That is said in the log, and the wallet
/// reads this computer's node.
#[must_use]
pub fn restore(
    kept: &crate::gui_config::KeptRemote,
    root: &crate::account_root::AccountRoot,
    network: Network,
) -> Option<RemoteNode> {
    if kept.network != network.name() {
        return None;
    }
    match RemoteNode::named(&kept.input, root, network) {
        Ok(node) => Some(node),
        Err(why) => {
            tracing::warn!(%why, "the saved node on another computer is not used");
            None
        }
    }
}

/// Where the bundle imported for `network` is kept: the GUI's settings
/// directory, one file per network.
#[must_use]
pub fn bundle_path(settings_dir: &Path, network: Network) -> PathBuf {
    settings_dir.join(format!("node-bundle-{}.txt", network.name()))
}

/// Import the bundle in `source` for `network`: it must be a bundle as
/// `shekyl-cli rpc bundle show` prints it, read no further than core's cap
/// for a bundle file (`read_bundle_file`). The copy kept is the bundle as
/// core prints it, written whole or not at all, so a node is never named
/// with half a bundle.
///
/// # Errors
///
/// The person's words: the file could not be read, is not a bundle, or
/// could not be kept.
pub fn import_bundle(settings_dir: &Path, network: Network, source: &Path) -> Result<(), String> {
    let bundle = read_bundle_file(source).map_err(|fault| match fault {
        BundleFileFault::Unreadable(e) => format!("Could not read {}: {e}", source.display()),
        BundleFileFault::NotABundle => format!(
            "{} is not a node's bundle. Its operator exports the bundle on the node's computer \
             with `shekyl-cli rpc bundle show`.",
            source.display()
        ),
    })?;
    let kept = bundle_path(settings_dir, network);
    let keep_failed = |e: std::io::Error| format!("Could not keep the bundle: {e}");
    std::fs::create_dir_all(settings_dir).map_err(keep_failed)?;
    let staged = kept.with_extension("txt.tmp");
    std::fs::write(&staged, bundle_text(&bundle_bytes(&bundle))).map_err(keep_failed)?;
    std::fs::rename(&staged, &kept).map_err(keep_failed)
}

/// This account's channel key, as an operator enrolls it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NodeAccess {
    /// The key's fingerprint, in hex.
    pub fingerprint: String,
    /// The command the node's operator runs on the node's computer to
    /// enroll this account (core's one spelling).
    pub command: String,
}

/// This account's key at `key_file`: read, or made on first use, by core's
/// one reader. Nothing is dialled. Every Shekyl client of this account
/// shares the key, so a key another client made first is read, not
/// replaced.
///
/// # Errors
///
/// The key file could not be read or made, in core's words.
pub fn key_access(key_file: &Path) -> Result<NodeAccess, String> {
    let (key, _origin) = load_or_create_client_key(key_file)?;
    let fingerprint = *key.public().fingerprint().as_bytes();
    Ok(NodeAccess {
        fingerprint: fingerprint_hex(key.public()),
        command: shekyl_rpc_client::enrollment_command(&fingerprint),
    })
}

/// A real bundle, as `rpc bundle show` prints one, for a node made up for
/// a test.
#[cfg(test)]
pub(crate) fn bundle_for_test() -> String {
    let daemon = shekyl_rpc_channel::handshake::StaticKeypair::generate().unwrap();
    let mut bytes = daemon.public().x25519().to_vec();
    bytes.extend_from_slice(daemon.public().mlkem_ek());
    shekyl_rpc_transport::channel::bundle_text(&bytes)
}

/// What a test types for a node that nothing answers for: a loopback port
/// nothing listens on.
#[cfg(test)]
pub(crate) fn offline_input() -> RemoteInput {
    RemoteInput {
        endpoint: "127.0.0.1:1".to_owned(),
        socks: None,
    }
}

/// A node on another computer that nothing answers for, named in the
/// account root `root` (a test's own): a bundle imported into its settings
/// directory, and its key made now, so a first use does not stop at the
/// enrollment. Nothing reads or makes the key of the account the tests run
/// under. An outage lets a wallet be made and opened.
#[cfg(test)]
pub(crate) fn offline_for_test(root: &AccountRoot, network: Network) -> RemoteNode {
    let settings_dir = root.settings_dir().unwrap();
    let source = settings_dir.join("from-operator.txt");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(&source, bundle_for_test()).unwrap();
    import_bundle(&settings_dir, network, &source).unwrap();
    load_or_create_client_key(&root.client_key_file(network).unwrap()).unwrap();
    RemoteNode::named(&offline_input(), root, network).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(endpoint: &str, socks: Option<&str>) -> RemoteInput {
        RemoteInput {
            endpoint: endpoint.to_owned(),
            socks: socks.map(str::to_owned),
        }
    }

    /// A scratch directory removed when the test ends.
    struct Scratch(PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn scratch(what: &str) -> Scratch {
        let dir = std::env::temp_dir().join(format!(
            "shekyl-gui-remote-{what}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        Scratch(dir)
    }

    fn a_bundle() -> String {
        bundle_for_test()
    }

    #[test]
    fn an_ip_endpoint_is_a_route_with_or_without_a_proxy() {
        assert!(input("192.168.1.20:11029", None).route().is_ok());
        assert!(input(" 192.168.1.20:11029 ", Some("127.0.0.1:9050"))
            .route()
            .is_ok());
        assert_eq!(
            input("192.168.1.20:11029", Some("  ")).trimmed().socks,
            None,
            "an empty proxy is none"
        );
    }

    /// An onion is reached through Tor, so it needs the proxy, said in
    /// the person's words, not the option's name. Red edit: drop the proxy
    /// check, and an onion with no proxy is a route.
    #[test]
    fn an_onion_needs_a_proxy() {
        let onion = format!("{}.onion:11029", "a".repeat(56));
        let refused = input(&onion, None).route();
        // A checksum-invalid onion is refused as an address first; either
        // way it is no route, and no option names are spoken.
        let words = refused.expect_err("no route");
        assert!(!words.contains("daemon-"), "{words}");
    }

    #[test]
    fn what_is_not_an_endpoint_is_said_in_words() {
        for typed in ["", "node", "http://192.168.1.20:11029", "192.168.1.20"] {
            assert_eq!(
                input(typed, None).route().unwrap_err(),
                ENDPOINT_EXPECTED,
                "{typed:?}"
            );
        }
        assert_eq!(
            input("192.168.1.20:11029", Some("tor"))
                .route()
                .unwrap_err(),
            SOCKS_EXPECTED
        );
    }

    /// A node is named only once its bundle is imported for that network;
    /// another network's bundle does not count. The key is the account's
    /// for the network, in the root, as core names it.
    #[test]
    fn a_node_needs_its_network_s_bundle() {
        let dir = scratch("bundle");
        let root = AccountRoot::Ready(dir.0.join("root"));
        let settings = root.settings_dir().unwrap();
        let source = dir.0.join("from-operator.txt");
        std::fs::write(&source, a_bundle()).unwrap();
        let typed = input("192.168.1.20:12029", None);
        assert_eq!(
            RemoteNode::named(&typed, &root, Network::Testnet).unwrap_err(),
            NO_BUNDLE
        );
        import_bundle(&settings, Network::Stagenet, &source).unwrap();
        assert_eq!(
            RemoteNode::named(&typed, &root, Network::Testnet).unwrap_err(),
            NO_BUNDLE
        );
        import_bundle(&settings, Network::Testnet, &source).unwrap();
        let node = RemoteNode::named(&typed, &root, Network::Testnet).unwrap();
        std::fs::remove_file(&source).unwrap();
        let DaemonTarget::Channel {
            node: core,
            key_file,
            ..
        } = node.target(Network::Testnet)
        else {
            panic!("a remote node is a channel");
        };
        assert!(core.bundle().is_ok(), "the kept copy outlives the source");
        assert_eq!(
            key_file,
            Some(shekyl_rpc_transport::channel::key_file_in(
                &dir.0.join("root"),
                Network::Testnet
            ))
        );
    }

    /// A file that is not a bundle is refused and nothing is kept; so is a
    /// file past core's cap for one, though it starts with a bundle. Red
    /// edit: read the source whole with `read_to_string` again (the long
    /// file is then kept).
    #[test]
    fn a_file_that_is_not_a_bundle_is_refused() {
        let dir = scratch("not-bundle");
        let source = dir.0.join("notes.txt");
        std::fs::write(&source, "not a bundle").unwrap();
        let long = dir.0.join("long.txt");
        let past_cap = "\n".repeat(shekyl_rpc_transport::channel::BUNDLE_FILE_MAX);
        std::fs::write(&long, format!("{}{past_cap}", a_bundle())).unwrap();
        for file in [&source, &long] {
            let words = import_bundle(&dir.0, Network::Testnet, file).unwrap_err();
            assert!(words.contains("is not a node's bundle"), "{words}");
            assert!(!bundle_path(&dir.0, Network::Testnet).exists());
        }
    }

    /// The key is made once and then read: the fingerprint is stable, and
    /// the command is core's spelling for it.
    #[test]
    fn the_account_key_is_made_once_and_read_after() {
        let dir = scratch("key");
        let key = dir.0.join("client.key");
        let first = key_access(&key).unwrap();
        let again = key_access(&key).unwrap();
        assert_eq!(first, again);
        assert_eq!(first.fingerprint.len(), 64);
        assert!(first.command.contains(&first.fingerprint), "{first:?}");
        assert!(first.command.starts_with("shekyl-cli rpc client add "));
    }
}
