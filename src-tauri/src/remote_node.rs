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
//! node's bundle, as its operator exported it with `shekyl-cli --network
//! <network> rpc bundle show`. The endpoint and the proxy are read with core's own option kinds,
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
use shekyl_rpc_types::operator::Command;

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

/// A node on another computer: what the person typed, and how it is
/// reached.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteNode {
    /// What the person typed, kept as typed (trimmed).
    pub input: RemoteInput,
    /// How the node is reached. For a node kept from an earlier session,
    /// the words for why it no longer can be: it stays the node the wallet
    /// reads, and every read says those words, until the person names
    /// another node ([`restore`]).
    reach: Result<Reach, String>,
}

/// How a node on another computer is reached: its route, its imported
/// bundle, and the key this account presents to it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Reach {
    /// The route core dials: the endpoint, through the proxy if any.
    route: PeerRoute,
    /// Where the bundle imported for the node's network is kept. It may be
    /// gone since: the target says so.
    bundle_file: PathBuf,
    /// This account's key file for the network, in the account root.
    key_file: PathBuf,
}

impl Reach {
    /// How the node `input` names is reached on `network` from `root`.
    fn of(input: &RemoteInput, root: &AccountRoot, network: Network) -> Result<Self, String> {
        Ok(Self {
            route: input.route()?,
            key_file: root.client_key_file(network)?,
            bundle_file: bundle_path(&root.settings_dir()?, network),
        })
    }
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

/// The words for a node on `network` with no bundle imported yet: the
/// export is spelled on that network, since the CLI's default is mainnet.
pub(crate) fn no_bundle(network: Network) -> String {
    format!(
        "Import the node's bundle first. Its operator exports it on the node's computer with \
         `{}`.",
        Command::BundleShow.invocation(network)
    )
}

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
        let reach = Reach::of(&input, root, network)?;
        if !reach.bundle_file.is_file() {
            return Err(no_bundle(network));
        }
        Ok(Self {
            input,
            reach: Ok(reach),
        })
    }

    /// The node `input` names, kept from an earlier session: the node the
    /// wallet reads whether or not it can still be reached. What stands in
    /// the way is said at each read ([`Self::target`]), never answered by
    /// reading another node.
    fn kept(input: &RemoteInput, root: &AccountRoot, network: Network) -> Self {
        let input = input.trimmed();
        let reach = Reach::of(&input, root, network);
        Self { input, reach }
    }

    /// Core's target for this node on `network`: the channel, at the
    /// route, with the imported bundle and this account's key.
    ///
    /// # Errors
    ///
    /// The person's words for why the node cannot be read: its bundle is no
    /// longer imported, or, for a node kept from an earlier session, what
    /// no longer reads (its address, or the account root).
    pub fn target(&self, network: Network) -> Result<DaemonTarget, String> {
        let reach = self.reach.as_ref().map_err(Clone::clone)?;
        if !reach.bundle_file.is_file() {
            return Err(no_bundle(network));
        }
        Ok(DaemonTarget::Channel {
            network,
            node: CoreRemoteNode {
                leg: reach.route.leg(),
                bundle_file: reach.bundle_file.clone(),
            },
            key_file: Some(reach.key_file.clone()),
        })
    }

    /// What reaching this node discloses, in core's words (RT-W7): the
    /// network path and the operator statement. Never an assurance. A node
    /// that cannot be reached discloses nothing: nothing is sent to it.
    #[must_use]
    pub fn disclosures(&self) -> Vec<String> {
        self.reach
            .as_ref()
            .map(|reach| reach.route.leg().disclosures("node").into_iter().collect())
            .unwrap_or_default()
    }

    /// The key file this node is reached with, when it can be reached.
    #[must_use]
    pub fn key_file(&self) -> Option<&Path> {
        self.reach
            .as_ref()
            .ok()
            .map(|reach| reach.key_file.as_path())
    }
}

/// The node the settings file keeps, on `network` at launch: none when it
/// was named for another network. Otherwise it is the node the wallet
/// reads, even when it can no longer be reached (its bundle gone): each
/// read then says why, and the wallet never reads this computer's node in
/// its place until the person names another node.
#[must_use]
pub fn restore(
    kept: &crate::gui_config::KeptRemote,
    root: &crate::account_root::AccountRoot,
    network: Network,
) -> Option<RemoteNode> {
    if kept.network != network.name() {
        return None;
    }
    let node = RemoteNode::kept(&kept.input, root, network);
    if let Err(why) = node.target(network) {
        tracing::warn!(%why, "the saved node on another computer cannot be read until this is fixed");
    }
    Some(node)
}

/// Where the bundle imported for `network` is kept: the GUI's settings
/// directory, one file per network.
#[must_use]
pub fn bundle_path(settings_dir: &Path, network: Network) -> PathBuf {
    settings_dir.join(format!("node-bundle-{}.txt", network.name()))
}

/// Import the bundle in `source` for `network`: it must be a bundle as
/// `rpc bundle show` prints it on that network, read no further than core's cap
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
             with `{}`.",
            source.display(),
            Command::BundleShow.invocation(network)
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
pub fn key_access(network: Network, key_file: &Path) -> Result<NodeAccess, String> {
    let (key, _origin) = load_or_create_client_key(key_file)?;
    let fingerprint = fingerprint_hex(key.public());
    Ok(NodeAccess {
        command: Command::ClientAdd {
            fingerprint: &fingerprint,
        }
        .invocation(network),
        fingerprint,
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

    /// A valid v3 onion (the Ed25519 base point's, as core's option-kind
    /// test uses), so the address check passes and the proxy check decides.
    const VALID_ONION: &str =
        "lbtgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztmn5ad.onion:11029";

    /// An onion is reached through Tor, so it needs the proxy, said in
    /// the person's words, not the option's name. Red edit: drop the proxy
    /// check, and an onion with no proxy is a route.
    #[test]
    fn an_onion_needs_a_proxy() {
        assert!(
            input(VALID_ONION, Some("127.0.0.1:9050")).route().is_ok(),
            "the fixture is a valid onion: with a proxy it is a route"
        );
        assert_eq!(
            input(VALID_ONION, None).route().unwrap_err(),
            ONION_NEEDS_SOCKS
        );
    }

    /// `VALID_ONION` with base32 character 52 changed (`n` to `o`). Characters
    /// 52 and 53 encode checksum bits alone, so the key and the version are
    /// `VALID_ONION`'s and only the checksum is wrong: the test isolates the
    /// checksum check (a changed key byte would be refused as a point).
    const BAD_CHECKSUM_ONION: &str =
        "lbtgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztmo5ad.onion:11029";

    /// An onion whose checksum is wrong is not an address, proxy or not.
    #[test]
    fn a_checksum_invalid_onion_is_not_an_endpoint() {
        let broken = BAD_CHECKSUM_ONION;
        for socks in [None, Some("127.0.0.1:9050")] {
            assert_eq!(
                input(broken, socks).route().unwrap_err(),
                ENDPOINT_EXPECTED,
                "{socks:?}"
            );
        }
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
            no_bundle(Network::Testnet)
        );
        import_bundle(&settings, Network::Stagenet, &source).unwrap();
        assert_eq!(
            RemoteNode::named(&typed, &root, Network::Testnet).unwrap_err(),
            no_bundle(Network::Testnet)
        );
        import_bundle(&settings, Network::Testnet, &source).unwrap();
        let node = RemoteNode::named(&typed, &root, Network::Testnet).unwrap();
        std::fs::remove_file(&source).unwrap();
        let DaemonTarget::Channel {
            node: core,
            key_file,
            ..
        } = node.target(Network::Testnet).unwrap()
        else {
            panic!("a remote node is a channel");
        };
        assert!(
            core.bundle(Network::Testnet).is_ok(),
            "the kept copy outlives the source"
        );
        assert_eq!(
            key_file,
            Some(shekyl_rpc_transport::channel::key_file_in(
                &dir.0.join("root"),
                Network::Testnet
            ))
        );
    }

    /// **A node kept from an earlier session stays the node when it can no
    /// longer be read, and says why** (finding on #110). Its bundle gone,
    /// it is restored with what the person typed, and its target is the
    /// words to import the bundle again, until the bundle is imported. A
    /// kept address this build no longer reads is restored as well, with
    /// the address's words. Only a node kept for another network is not
    /// this network's. Red edit: in `restore`, take
    /// `RemoteNode::named(..).ok()` (a node that cannot be read is
    /// dropped, and the wallet reads this computer's node in its place).
    #[test]
    fn a_kept_node_that_cannot_be_read_stays_the_node_and_says_why() {
        use crate::gui_config::KeptRemote;
        let dir = scratch("kept");
        let root = AccountRoot::Ready(dir.0.join("root"));
        let settings = root.settings_dir().unwrap();
        let source = dir.0.join("from-operator.txt");
        std::fs::write(&source, a_bundle()).unwrap();
        let typed = input("192.168.1.20:12029", Some("127.0.0.1:9050"));
        let kept = KeptRemote {
            network: Network::Testnet.name().to_owned(),
            input: typed.clone(),
        };

        let gone = restore(&kept, &root, Network::Testnet).expect("still the node");
        assert_eq!(gone.input, typed, "as the person typed it");
        assert_eq!(
            gone.target(Network::Testnet).unwrap_err(),
            no_bundle(Network::Testnet)
        );
        assert_eq!(
            gone.key_file(),
            Some(
                shekyl_rpc_transport::channel::key_file_in(&dir.0.join("root"), Network::Testnet)
                    .as_path()
            ),
            "the account's key for the network"
        );

        import_bundle(&settings, Network::Testnet, &source).unwrap();
        assert!(
            gone.target(Network::Testnet).is_ok(),
            "read once the bundle is imported again"
        );

        let unread = KeptRemote {
            network: Network::Testnet.name().to_owned(),
            input: input("node", None),
        };
        let unread = restore(&unread, &root, Network::Testnet).expect("still the node");
        assert_eq!(
            unread.target(Network::Testnet).unwrap_err(),
            ENDPOINT_EXPECTED
        );
        assert!(unread.disclosures().is_empty(), "nothing is sent to it");

        assert_eq!(restore(&kept, &root, Network::Mainnet), None);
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
            assert!(
                words.contains(&format!(
                    "`{}`",
                    Command::BundleShow.invocation(Network::Testnet)
                )),
                "{words}"
            );
            assert!(!bundle_path(&dir.0, Network::Testnet).exists());
        }
    }

    /// The words for a missing bundle spell the export on the node's own
    /// network: the CLI's default is mainnet, so a bare command would export
    /// mainnet's bundle for a testnet wallet. Red edit: drop the network from
    /// `no_bundle`, and every network but mainnet fails here.
    #[test]
    fn a_missing_bundle_names_its_networks_export() {
        for network in Network::ALL {
            let words = no_bundle(network);
            assert!(
                words.contains(&format!("`{}`", Command::BundleShow.invocation(network))),
                "{words}"
            );
        }
    }

    /// The key is made once and then read: the fingerprint is stable, and
    /// the command is core's spelling for it.
    #[test]
    fn the_account_key_is_made_once_and_read_after() {
        let dir = scratch("key");
        let key = dir.0.join("client.key");
        let first = key_access(Network::Testnet, &key).unwrap();
        let again = key_access(Network::Testnet, &key).unwrap();
        assert_eq!(first, again);
        assert_eq!(first.fingerprint.len(), 64);
        assert_eq!(
            first.command,
            Command::ClientAdd {
                fingerprint: &first.fingerprint
            }
            .invocation(Network::Testnet)
        );
    }
}
