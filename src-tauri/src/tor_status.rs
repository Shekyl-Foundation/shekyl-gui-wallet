// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The node's Tor state, in core's words (`docs/design/GUI_SYNC_LANE.md`
//! GS-3; shekyl-core `TOR_STATUS_CRATE.md`).
//!
//! The wallet reads `daemon_status`'s Status part and shows
//! `shekyl_tor_status::render` verbatim: one definition and one renderer,
//! the same sentences the node's log and the CLI say. The wallet rewords
//! nothing and keeps no copy of a field.
//!
//! The Status part is shown to the `status` grant, which the wallet holds
//! on the node it starts (the owner's leg). A node address a person typed
//! may withhold it; the wallet then says it cannot see that node's Tor
//! state, never an empty posture.

use serde::Serialize;
use shekyl_rpc_client::wire::daemon::DaemonStatus as Status;
use shekyl_rpc_client::wire::DaemonStatus;
use shekyl_rpc_types::kinds::NoParams;
use shekyl_tor_status::{OwnTxFate, TorStatus};
use tauri::State;

use crate::daemon_rpc;
use crate::state::AppState;

/// The words for a node that does not show this wallet its Status part.
pub(crate) const TOR_WITHHELD: &str = "This node does not let this wallet see its Tor state.";

/// What happens to a transaction this wallet sends through the node now:
/// the one reading the header, the send review and the pending list share.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Sends {
    /// It leaves on a session that hides this node's address.
    Hidden,
    /// It waits on the node until Tor carries it. It does not go out over
    /// clearnet.
    Held,
    /// It goes out over the open network: Tor is off and clearnet is on.
    OpenNetwork,
    /// The node is offline: nothing is sent.
    Offline,
    /// The node reports something this build does not know. Nothing is
    /// promised about a send.
    Unknown,
    /// The node does not show its Tor state. Nothing is promised either.
    Withheld,
}

/// What the node's Tor status means for a send: core's one
/// classification (`TorStatus::own_tx_fate`), mapped straight through
/// (Rick, 2026-11-17). The wallet reads no setting, origination or
/// carriage of its own, so it cannot disagree with the text beside it.
/// [`Sends::Withheld`] is the wallet's one addition, for a node that shows
/// no status to classify.
fn sends(tor: &TorStatus) -> Sends {
    match tor.own_tx_fate() {
        OwnTxFate::Hidden => Sends::Hidden,
        OwnTxFate::Held => Sends::Held,
        OwnTxFate::OpenNetwork => Sends::OpenNetwork,
        OwnTxFate::Offline => Sends::Offline,
        OwnTxFate::Unknown => Sends::Unknown,
    }
}

/// A fix the node's read offers, for Settings → Network.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct OfferedFix {
    /// Core's keyword for it.
    pub keyword: String,
    /// Core's words for it (`shekyl_tor_status::fix_sentence`), verbatim.
    pub sentence: &'static str,
}

/// The node's Tor state for the page.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct TorRead {
    /// Whether the node showed its Tor state. `false`: `text` says it is
    /// withheld.
    pub shown: bool,
    /// Core's rendering, verbatim; or the withheld words.
    pub text: String,
    /// Whether core's rendering of `text` includes the clock sentence, so
    /// the page does not say it a second time.
    pub names_clock: bool,
    /// What happens to a send now.
    pub sends: Sends,
    /// The fixes the read offers, in its order. Empty unless the node's
    /// managed Tor has an install cause.
    pub fixes: Vec<OfferedFix>,
}

#[tauri::command]
pub async fn get_tor_status(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
) -> Result<TorRead, String> {
    // The door the read went through decides the fixes, never a second
    // read of the pointing after it.
    let door = daemon_rpc::node_door(&state, &node).await;
    let status = daemon_rpc::node_call_at::<DaemonStatus>(
        &state,
        &node,
        &door,
        NoParams,
        "the node's Tor state",
    )
    .await?;
    let mut read = tor_read(&status);
    // The fixes are acts on the node this wallet starts. A node it did not
    // start, on another computer or a service on this one, is its
    // operator's to fix: its read is shown, and no fix of its is offered
    // against the wallet's launch line.
    if matches!(door, daemon_rpc::NodeDoor::Channel(_)) {
        read.fixes.clear();
    }
    Ok(read)
}

/// The Tor read from a `daemon_status` reply. The data directory is not
/// named: the rendering names it only for a caller the node told it to.
fn tor_read(status: &Status) -> TorRead {
    match status.tor_status() {
        Some(tor) => TorRead {
            shown: true,
            text: shekyl_tor_status::render(&tor, None),
            names_clock: shekyl_tor_status::names_clock(&tor),
            sends: sends(&tor),
            fixes: tor
                .tor
                .iter()
                .flat_map(|managed| &managed.fix)
                // A fix this build does not know has no words and no act
                // here; the text above says the update sentence for it.
                .filter_map(|fix| {
                    Some(OfferedFix {
                        keyword: fix.keyword().to_owned(),
                        sentence: shekyl_tor_status::fix_sentence(fix)?,
                    })
                })
                .collect(),
        },
        None => TorRead {
            shown: false,
            text: TOR_WITHHELD.to_owned(),
            names_clock: false,
            sends: Sends::Withheld,
            fixes: Vec::new(),
        },
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::wire_vectors::reply;
    use shekyl_rpc_types::method::{Grant, Policy};
    use shekyl_rpc_types::schema::{Schema, Shape};

    fn status(change: impl FnOnce(&mut serde_json::Value)) -> TorStatus {
        let mut value: serde_json::Value = reply("daemon_status");
        change(&mut value);
        let status: Status = serde_json::from_value(value).expect("a daemon_status reply");
        status.tor_status().expect("the Status part is shown")
    }

    /// The wallet's reading is core's fate, one for one, over the cases
    /// that matter to a send: it adds nothing and reads no field. A link
    /// that carries nothing is held, a keyword this build does not know
    /// promises nothing, and hidden is exactly core's accessor. Red edit:
    /// map `OwnTxFate::Unknown` to `Sends::Held` (the review would promise
    /// that a send stays off the open network on a node whose state the
    /// wallet cannot read).
    #[test]
    fn the_wallet_s_reading_is_core_s_fate_and_nothing_else() {
        let of = |origination: &str, tor: &str, clearnet: &str, carriage: Option<&str>| {
            status(|v| {
                v["origination"] = origination.into();
                v["posture"] = serde_json::json!({"tor": tor, "clearnet": clearnet});
                match carriage {
                    Some(carriage) => v["tor"]["carriage"] = carriage.into(),
                    None => v["tor"] = serde_json::Value::Null,
                }
            })
        };
        let cases = [
            (
                of("address-hiding", "managed", "on", Some("carries")),
                Sends::Hidden,
            ),
            (
                of("address-hiding", "managed", "on", Some("open-only")),
                Sends::Hidden,
            ),
            (of("address-hiding", "operator", "on", None), Sends::Hidden),
            (
                of("address-hiding", "managed", "on", Some("gone")),
                Sends::Held,
            ),
            (of("connecting", "operator", "on", None), Sends::Held),
            (
                of("rebuilding", "managed", "off", Some("carries")),
                Sends::Held,
            ),
            (of("clearnet-only", "off", "on", None), Sends::OpenNetwork),
            (of("offline", "off", "off", None), Sends::Offline),
            (
                of("a-word-from-later", "operator", "on", None),
                Sends::Unknown,
            ),
            (
                of("connecting", "a-setting-from-later", "on", None),
                Sends::Unknown,
            ),
            (
                of("address-hiding", "managed", "on", Some("a-word-from-later")),
                Sends::Unknown,
            ),
            (of("address-hiding", "off", "on", None), Sends::Unknown),
        ];
        for (tor, want) in &cases {
            let got = sends(tor);
            assert_eq!(got, *want, "{tor:?}");
            assert_eq!(got == Sends::Hidden, tor.own_tx_hides_address(), "{tor:?}");
            let fate = match got {
                Sends::Hidden => OwnTxFate::Hidden,
                Sends::Held => OwnTxFate::Held,
                Sends::OpenNetwork => OwnTxFate::OpenNetwork,
                Sends::Offline => OwnTxFate::Offline,
                Sends::Unknown => OwnTxFate::Unknown,
                Sends::Withheld => panic!("a shown status is never withheld"),
            };
            assert_eq!(fate, tor.own_tx_fate(), "{tor:?}");
        }
    }

    /// The fixes are the read's, in its order, by core's keywords and in
    /// core's words.
    #[test]
    fn the_offered_fixes_are_the_read_s_in_its_order() {
        let mut value: serde_json::Value = reply("daemon_status");
        value["posture"] = serde_json::json!({"tor": "managed", "clearnet": "off"});
        value["tor"]["cause"] = serde_json::json!({"missing": null});
        value["tor"]["fix"] = serde_json::json!([
            "restore-managed",
            "operator",
            "clearnet-on",
            "clearnet-only"
        ]);
        let status: Status = serde_json::from_value(value).expect("a node with no Tor");
        let keywords: Vec<String> = tor_read(&status)
            .fixes
            .into_iter()
            .map(|f| f.keyword)
            .collect();
        assert_eq!(
            keywords,
            [
                "restore-managed",
                "operator",
                "clearnet-on",
                "clearnet-only"
            ]
        );
    }

    /// The page's text is core's rendering of the reply, character for
    /// character. Red edit: build the text here from the fields.
    #[test]
    fn the_text_is_core_s_rendering_verbatim() {
        let status: Status = reply("daemon_status");
        let tor = status.tor_status().expect("the vector shows Status");
        let read = tor_read(&status);
        assert!(read.shown);
        assert_eq!(read.text, shekyl_tor_status::render(&tor, None));
        assert!(!read.text.is_empty());
    }

    /// The page's flag is [`shekyl_tor_status::names_clock`]. A sentence that
    /// mentions a date or the word clock for another reason stays false.
    /// Red edit: `text.contains("clock") || text.contains("date and time")`.
    #[test]
    fn the_flag_is_core_s_names_clock() {
        let read = |cause: serde_json::Value, onion: serde_json::Value| {
            let mut value: serde_json::Value = reply("daemon_status");
            value["tor"]["state"] = "impaired".into();
            value["tor"]["cause"] = cause;
            value["tor"]["onion"] = onion;
            let status: Status = serde_json::from_value(value).expect("a daemon_status reply");
            let tor = status.tor_status().expect("the Status part is shown");
            (tor_read(&status), shekyl_tor_status::names_clock(&tor))
        };
        let null = || serde_json::Value::Null;
        let onion_behind = || {
            serde_json::json!({
                "state": "unreachable", "age": 9,
                "cause": {"clock-behind": 3600}, "directory": null,
            })
        };
        for (cause, onion) in [
            (null(), null()),
            (
                serde_json::json!({"clock-skew": {"measured": -3600}}),
                null(),
            ),
            (
                serde_json::json!({"clock-skew": {"measured": 3600}}),
                null(),
            ),
            (serde_json::json!({"clock-skew": null}), null()),
            (null(), onion_behind()),
            (serde_json::json!({"outbound-blocked": null}), null()),
            (serde_json::json!({"stranded": null}), null()),
        ] {
            let (read, core) = read(cause, onion);
            assert_eq!(read.names_clock, core, "{}", read.text);
        }
        let (blocked, _) = read(serde_json::json!({"outbound-blocked": null}), null());
        assert!(blocked.text.contains("date and time"), "{}", blocked.text);
        assert!(!blocked.names_clock, "{}", blocked.text);
        let (stranded, _) = read(serde_json::json!({"stranded": null}), null());
        assert!(stranded.text.contains("clock"), "{}", stranded.text);
        assert!(!stranded.names_clock, "{}", stranded.text);
    }

    /// The quiet line reaches the page: a node that knows peers and has
    /// reached none through Tor says so, in core's sentence.
    #[test]
    fn the_quiet_line_is_in_the_text() {
        let mut value: serde_json::Value = reply("daemon_status");
        value["tor_quiet"] = serde_json::json!({"unreached": {"age": 130}});
        let status: Status = serde_json::from_value(value).expect("a quiet node");
        let tor = status.tor_status().expect("shown");
        assert!(tor.tor_quiet.is_some());
        let quiet = tor_read(&status).text;
        let mut value: serde_json::Value = reply("daemon_status");
        value["tor_quiet"] = serde_json::Value::Null;
        let status: Status = serde_json::from_value(value).expect("a node with no quiet line");
        assert_ne!(quiet, tor_read(&status).text, "the quiet line is said");
    }

    /// A node that withholds the Status part is said to: the part is absent
    /// whole, and no field stands in for it. Red edit: render a default
    /// status for a withheld part.
    #[test]
    fn a_withheld_status_part_is_said_never_an_empty_posture() {
        let mut value: serde_json::Value = reply("daemon_status");
        let members = value.as_object_mut().unwrap();
        // The whole Status part, as a connection without `status` sees it.
        // The names are the wire shape's, so a field core adds is removed
        // with the rest. Leaving one in is a part that is partly present.
        let keys = status_part_keys();
        assert!(!keys.is_empty(), "the status part names no fields");
        for key in keys {
            members.remove(key);
        }
        let status: Status = serde_json::from_value(value).expect("the Status part withheld");
        assert_eq!(
            tor_read(&status),
            TorRead {
                shown: false,
                text: TOR_WITHHELD.to_owned(),
                names_clock: false,
                sends: Sends::Withheld,
                fixes: Vec::new(),
            }
        );
    }

    /// Every field of the part shown to `status`, from `daemon_status`'s
    /// wire shape. A hand list drifts the moment the part gains a field.
    pub(crate) fn status_part_keys() -> Vec<&'static str> {
        let Shape::Object { parts, .. } = Status::shape() else {
            panic!("daemon_status is an object");
        };
        parts
            .into_iter()
            .find(|part| part.shown_to == Policy::Grant(Grant::Status))
            .expect("daemon_status has a status part")
            .fields
            .into_iter()
            .map(|field| field.name)
            .collect()
    }
}
