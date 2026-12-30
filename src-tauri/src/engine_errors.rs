// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Engine errors as operator text.
//!
//! A projection, and projections live outside the session shell
//! (`.cursor/rules/227-composition-decomposition.mdc`) — `engine_session`
//! runs the choreography; this says what went wrong in words the person at
//! the wallet can act on. Every arm names a remedy or says plainly that
//! nothing was written, because an error a user cannot act on is a failure
//! of the wallet, not of the user (rule 82).

use serde::Serialize;
use shekyl_crypto_pq::wallet_envelope::WalletEnvelopeError;
use shekyl_engine_core::engine::sync::TipRefusal;
use shekyl_engine_core::{IoError, LedgerStopped, OpenError, RefreshError};
use shekyl_engine_file::WalletFileError;
use shekyl_rpc_client::DaemonFault;
use shekyl_wallet_contract::error::WalletRpcError;

/// Open, create and close failures as operator text: the wallet contract's
/// message for the cause (`shekyl-wallet-contract`), the same words the
/// wallet RPC answers with, or the wallet's own where it says more
/// ([`crate::contract_error::wallet_message`]: a transaction-key file in
/// the way of a create). It names the remedy and carries no local path —
/// the engine's own rendering can ("lock held on {path}").
pub(crate) fn map_open_err(e: OpenError) -> String {
    crate::contract_error::wallet_message(&WalletRpcError::from(e))
}

/// Sentence for a file that predates this release's format.
///
/// The engine refuses such a file and never reinterprets it (core
/// `NETWORK_IDENTITY.md` NI-Q8). Its backup does not bring it back either:
/// an earlier testnet wallet's hex seed is refused on restore, and earlier
/// 24 words derive other keys under this release, opening a different,
/// empty wallet. The sentence points at a new wallet.
pub(crate) const EARLIER_RELEASE: &str = "This wallet file was made by an earlier \
release, and this release cannot open it. Its backup words will not bring this \
wallet back here either. Create a new wallet to continue.";

/// Sentence for a password that does not open the file.
///
/// The contract's `InvalidPassword` text ("invalid password") names the
/// failure and not the next action, so the refusal carries this sentence
/// instead (rule 82).
pub(crate) const WRONG_PASSWORD: &str = "Incorrect password. Please try again.";

/// Which open refusal this is. The page shows `message` for every kind
/// and reads the kind only to choose the next action.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OpenRefusalKind {
    /// The file predates this release's format.
    EarlierRelease,
    /// A version this build cannot read wrote the file. Its recovery phrase
    /// restores the wallet here.
    VersionUnsupported,
    /// The password does not open the file.
    WrongPassword,
    /// Any other refusal, in the wallet contract's words.
    Other,
}

/// Why `open_wallet` refused. `message` is the sentence to show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenRefusal {
    pub kind: OpenRefusalKind,
    pub message: String,
}

impl OpenRefusal {
    pub(crate) fn earlier_release() -> Self {
        Self {
            kind: OpenRefusalKind::EarlierRelease,
            message: EARLIER_RELEASE.to_owned(),
        }
    }

    fn version_unsupported(message: String) -> Self {
        Self {
            kind: OpenRefusalKind::VersionUnsupported,
            message,
        }
    }

    pub(crate) fn wrong_password() -> Self {
        Self {
            kind: OpenRefusalKind::WrongPassword,
            message: WRONG_PASSWORD.to_owned(),
        }
    }

    pub(crate) fn other(message: impl Into<String>) -> Self {
        Self {
            kind: OpenRefusalKind::Other,
            message: message.into(),
        }
    }
}

/// An untyped open failure is [`OpenRefusalKind::Other`]: validation, a
/// missing file, a daemon that did not answer. The words pass through.
impl From<String> for OpenRefusal {
    fn from(message: String) -> Self {
        Self::other(message)
    }
}

/// `true` when the envelope's format predates this release.
///
/// The contract folds this together with a file that is too new, as
/// `WalletFileVersionUnsupported`. The kind is read from the envelope
/// variant until that contract grows a discriminant of its own
/// (`docs/FOLLOWUPS.md`). This is the only match on [`WalletEnvelopeError`]
/// in the crate.
fn envelope_format_retired(e: &OpenError) -> bool {
    matches!(
        e,
        OpenError::Io(IoError::WalletFile(WalletFileError::Envelope(
            WalletEnvelopeError::FormatVersionRetired { .. }
        )))
    )
}

/// An open failure as a typed refusal.
///
/// `message` is the sentence to show. `kind` is how the page chooses the
/// next action. A retired format is separated here. Any other file this build
/// cannot read, too new or with a ledger of another version, keeps the
/// contract's sentence, whose remedy is the recovery phrase.
pub(crate) fn open_refusal(e: OpenError) -> OpenRefusal {
    if envelope_format_retired(&e) {
        return OpenRefusal::earlier_release();
    }
    match WalletRpcError::from(e) {
        WalletRpcError::InvalidPassword => OpenRefusal::wrong_password(),
        unreadable @ WalletRpcError::WalletFileVersionUnsupported => {
            OpenRefusal::version_unsupported(unreadable.message())
        }
        other => OpenRefusal::other(other.message()),
    }
}

/// A refusal of the tip gate as operator text, by the same contract
/// mapping: a daemon that refuses on identity reads as its axis and remedy
/// (another network, version or chain), an outage as an outage.
pub(crate) fn map_tip_refusal(e: TipRefusal) -> String {
    WalletRpcError::from(e).message()
}

/// The wallet closed while a read waited on its ledger: the session ended,
/// in the contract's sentence (`WALLET_SESSION_ENDED`), for a command whose
/// error is a sentence. A command that sends a code sends that code.
pub(crate) fn map_ledger_stopped(e: LedgerStopped) -> String {
    WalletRpcError::from(e).message()
}

/// Whether the tip gate refused because the daemon is not one this wallet
/// can use (`VC-4`). Read from the typed verdict the engine carries, never
/// from text. The gate reads the node itself first, so the refusal is
/// usually [`TipRefusal::Node`]; a gate that waited on the sync leg carries
/// the leg's pass failure as [`TipRefusal::Pass`], which is the same
/// verdict met by the scan.
pub(crate) fn is_identity_refusal(e: &TipRefusal) -> bool {
    match e {
        TipRefusal::Node(io) => is_identity_fault(io),
        TipRefusal::Pass(refresh) => is_identity_failure(refresh),
        _ => false,
    }
}

/// Whether a pass of the sync leg failed because the daemon is not one this
/// wallet can use (`VC-4`): the leg's failure a status read finds in
/// [`shekyl_engine_core::engine::sync::TipPosition::leg_failure`].
pub(crate) fn is_identity_failure(e: &RefreshError) -> bool {
    matches!(e, RefreshError::Io(io) if is_identity_fault(io))
}

const fn is_identity_fault(e: &IoError) -> bool {
    matches!(
        e,
        IoError::Daemon {
            fault: DaemonFault::Identity(_),
            ..
        }
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use shekyl_engine_core::StakeError;
    use shekyl_engine_state::WalletLedgerError;

    /// A refused stake's sentence, as the page receives it.
    fn map_stake_err(e: StakeError) -> String {
        crate::at_tip::GatedError::from_rpc(e.into()).message
    }

    /// A stake already in flight and an ended stake whose funds are still
    /// returning are different refusals. Each is the contract's sentence.
    #[test]
    fn an_owed_return_is_not_a_stake_already_in_flight() {
        let in_flight = map_stake_err(StakeError::BondInFlight);
        let returning = map_stake_err(StakeError::EndedStakeReturning);
        assert_eq!(in_flight, WalletRpcError::StakeInFlight.message());
        assert_eq!(returning, WalletRpcError::StakeFundsReturning.message());
        assert_ne!(in_flight, returning);
    }

    /// A stake on a wallet that has not synced a block is refused with the
    /// send path's not-synced sentence, whose remedy is the same: let the
    /// wallet sync, then stake again. Never the internal-error sentence.
    #[test]
    fn an_unsynced_stake_is_refused_as_not_synced() {
        let msg = map_stake_err(StakeError::NotSynced);
        assert_eq!(msg, WalletRpcError::WalletUnsynced.message());
        assert_ne!(
            msg,
            map_stake_err(StakeError::State("tree unreadable".into()))
        );
    }

    /// An amount too small to bond names how far short it is, in the
    /// contract's words, and sends nothing (`SINGLE_STAKE_ENTRY.md` SV-Q1).
    #[test]
    fn a_stake_too_small_to_bond_names_the_shortfall() {
        let msg = map_stake_err(StakeError::AmountCannotBond {
            amount: 300,
            required: 1_000,
        });
        assert!(msg.contains("1000") && msg.contains("700"), "{msg}");
        assert!(msg.to_lowercase().contains("nothing was sent"), "{msg}");
    }

    use shekyl_rpc_client::{IdentityMismatch, Network};

    use std::sync::Arc;

    fn daemon_io(fault: DaemonFault) -> IoError {
        IoError::Daemon {
            fault,
            detail: "reply from /home/user/.shekyl: missing field".into(),
        }
    }

    /// The gate's two ways of carrying a node's fault: its own read of the
    /// node, and the sync leg's pass it waited on.
    fn both_arms(fault: DaemonFault) -> [TipRefusal; 2] {
        [
            TipRefusal::Node(Arc::new(daemon_io(fault))),
            TipRefusal::Pass(Arc::new(RefreshError::Io(daemon_io(fault)))),
        ]
    }

    /// A VC-4 refusal is recognised by its type through either arm, and
    /// reads as the axis and the remedy — both networks named — rather than
    /// as a refresh failure. Red edit: match only `TipRefusal::Node`, and
    /// the pass arm is missed.
    #[test]
    fn an_identity_refusal_is_recognised_by_type_and_names_its_remedy() {
        for refused in both_arms(DaemonFault::Identity(IdentityMismatch::Network {
            ours: Network::Stagenet,
            theirs: Network::Mainnet,
        })) {
            assert!(is_identity_refusal(&refused), "{refused:?}");
            let msg = map_tip_refusal(refused);
            assert!(
                msg.contains("mainnet") && msg.contains("stagenet"),
                "the person sees which daemon to use instead: {msg}"
            );
        }
    }

    /// Only an identity verdict is a refusal: a daemon that did not answer,
    /// or answered badly, is not a reason to close the wallet, and neither
    /// is a node still syncing, a wallet behind it, a leg that stopped, or
    /// a wallet already closing.
    #[test]
    fn an_outage_or_bad_reply_is_not_an_identity_refusal() {
        for other in [
            TipRefusal::NodeSyncing,
            TipRefusal::Stopped,
            TipRefusal::NotFollowing,
            TipRefusal::LedgerStopped,
        ] {
            assert!(!is_identity_refusal(&other), "{other:?}");
        }
        for err in [DaemonFault::Unreachable, DaemonFault::Protocol]
            .into_iter()
            .flat_map(both_arms)
        {
            assert!(!is_identity_refusal(&err), "{err:?}");
            let msg = map_tip_refusal(err);
            assert!(
                !msg.contains("/home/user") && !msg.contains("missing field"),
                "the daemon's text and local paths stay in the log: {msg}"
            );
        }
    }

    /// A stake whose bond read met a channel fault reads as that fault's
    /// remedy (enroll this wallet), never as "the daemon did not answer",
    /// whose remedy (start the node) would not help. Red edit: map
    /// `StakeError::Daemon` to the unreachable sentence.
    #[test]
    fn a_stake_channel_fault_keeps_its_enrollment_remedy() {
        let not_enrolled = map_stake_err(StakeError::Daemon(DaemonFault::Channel(
            shekyl_rpc_client::WalletChannelFault::NotEnrolled {
                network: shekyl_rpc_client::Network::Testnet,
                fingerprint: [7; 32],
            },
        )));
        assert!(
            not_enrolled.contains("rpc client add"),
            "the enrollment command: {not_enrolled}"
        );
        assert_ne!(
            not_enrolled,
            map_stake_err(StakeError::Daemon(DaemonFault::Unreachable)),
        );
    }

    /// A wallet whose stakes in progress another version wrote keeps the
    /// contract's own remedy: that file is the only record of them, so
    /// neither the recovery phrase nor moving the file is offered. Red edit:
    /// give it the remedy of a wallet file this version cannot read.
    #[test]
    fn stakes_another_version_wrote_are_never_moved_aside() {
        let refusal = open_refusal(OpenError::PendingStakeVersionUnsupported {
            path: "/home/user/wallets/main.wallet.pending".into(),
            found: 20,
            expected: 22,
        });
        assert_eq!(refusal.kind, OpenRefusalKind::Other);
        let said = refusal.message;
        assert!(said.contains("main.wallet.pending"));
        assert!(said.contains("Do not move or delete it"));
        assert!(!said.contains("/home/user"));
    }

    /// Create or restore that finds another wallet's transaction-key file
    /// under the new name says so in the wallet's words, and says the file
    /// is the person's to move. Red edit: map it through the contract's
    /// message alone.
    #[test]
    fn another_wallet_s_transaction_key_file_is_the_person_s_to_move() {
        use shekyl_engine_file::tx_key_store::TxKeyStoreError;
        let said = map_open_err(OpenError::TxKeysLeftover {
            cause: TxKeyStoreError::OtherWallet,
        });
        assert_eq!(said, crate::tx_keys_words::TX_KEYS_FILE_IN_THE_WAY);
    }

    /// An open failure reads as the contract's remedy for its cause, not the
    /// engine's rendering, which names the local path ("lock held on …").
    #[test]
    fn an_open_failure_names_its_remedy_without_a_path() {
        let locked = OpenError::Io(IoError::WalletFile(
            shekyl_engine_file::WalletFileError::AlreadyLocked {
                path: "/home/user/wallets/main.wallet.keys".into(),
            },
        ));
        assert!(
            locked.to_string().contains("/home/user"),
            "the engine's rendering is the leak this mapping closes"
        );
        let msg = map_open_err(locked);
        assert!(!msg.contains("/home/user"), "{msg}");
        assert!(
            msg.contains("another process"),
            "the remedy names the cause: {msg}"
        );
    }

    fn envelope(error: WalletEnvelopeError) -> OpenError {
        OpenError::Io(IoError::WalletFile(WalletFileError::Envelope(error)))
    }

    /// A retired format is its own kind and sentence. The version bytes ride
    /// along and are not a code. A file that is too new keeps the contract's
    /// "version unsupported" sentence under its own kind, so the page offers
    /// its restore and does not tell that person to abandon the file.
    #[test]
    fn a_retired_format_is_an_earlier_release_and_a_newer_file_can_be_restored() {
        for error in [
            WalletEnvelopeError::FormatVersionRetired { got: 1, current: 2 },
            WalletEnvelopeError::FormatVersionRetired { got: 4, current: 5 },
        ] {
            let refusal = open_refusal(envelope(error));
            assert_eq!(refusal, OpenRefusal::earlier_release());
            let wire = serde_json::to_value(&refusal).unwrap();
            assert_eq!(wire["kind"], "earlier_release");
            assert_eq!(wire["message"], EARLIER_RELEASE);
        }

        let newer = open_refusal(envelope(WalletEnvelopeError::FormatVersionTooNew {
            got: 9,
            max: 2,
        }));
        assert_eq!(newer.kind, OpenRefusalKind::VersionUnsupported);
        assert_eq!(
            newer.message,
            WalletRpcError::WalletFileVersionUnsupported.message()
        );
        let wire = serde_json::to_value(&newer).unwrap();
        assert_eq!(wire["kind"], "version_unsupported");
    }

    /// A wallet whose ledger or one of its blocks has another version is
    /// refused with the sentence that names the recovery phrase, and never
    /// with the earlier-release sentence, which says the words will not help.
    /// Red edit: drop the `WalletFileVersionUnsupported` arm of `open_refusal`.
    #[test]
    fn a_ledger_of_another_version_offers_the_recovery_phrase() {
        for error in [
            WalletLedgerError::UnsupportedFormatVersion {
                file: 26,
                binary: 27,
            },
            WalletLedgerError::UnsupportedBlockVersion {
                block: "send_journal",
                file: 6,
                binary: 7,
            },
        ] {
            let refusal = open_refusal(OpenError::Io(IoError::WalletFile(
                WalletFileError::Ledger(error),
            )));
            assert_eq!(refusal.kind, OpenRefusalKind::VersionUnsupported);
            assert_eq!(
                refusal.message,
                WalletRpcError::WalletFileVersionUnsupported.message()
            );
            assert!(refusal
                .message
                .contains("restore the wallet from your seed"));
            assert_ne!(refusal.message, EARLIER_RELEASE);
        }
    }

    /// Both producers of a bad password — the envelope and the engine's own
    /// variant — are one kind, and the sentence is the one the page shows.
    #[test]
    fn a_wrong_password_is_its_own_kind_and_sentence() {
        for error in [
            envelope(WalletEnvelopeError::InvalidPasswordOrCorrupt),
            OpenError::IncorrectPassword,
        ] {
            let refusal = open_refusal(error);
            assert_eq!(refusal, OpenRefusal::wrong_password());
            let wire = serde_json::to_value(&refusal).unwrap();
            assert_eq!(wire["kind"], "wrong_password");
            assert_eq!(wire["message"], WRONG_PASSWORD);
        }
    }

    /// A string the command already wrote (validation, a missing file) stays
    /// that sentence, as `other`.
    #[test]
    fn a_string_refusal_is_other_and_keeps_its_words() {
        let refusal = OpenRefusal::from(String::from("Wallet file not found"));
        assert_eq!(refusal.kind, OpenRefusalKind::Other);
        assert_eq!(refusal.message, "Wallet file not found");
    }

    /// A stake whose seal could not be saved answers the save's own cause
    /// and remedy, in the staking wording: nothing was sent, try again — never
    /// the mid-flow "call activate again" text, which would send the user
    /// back into the same unsaved write.
    #[test]
    fn an_unsaved_stake_seal_names_the_save_cause() {
        use shekyl_engine_core::PersistenceError;
        use shekyl_engine_file::Unconfirmed;
        let message = map_stake_err(StakeError::SealNotSaved(
            PersistenceError::DurabilityUnconfirmed(Unconfirmed::Remote("NTFS".to_owned())),
        ));
        assert!(
            message.starts_with("the staking transaction was not sent")
                && message.contains("local drive")
                && !message.contains("activate")
                && !message.contains("discard"),
            "{message}"
        );
    }
}
