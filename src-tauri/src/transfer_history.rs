// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Project Engine receive-ledger + send-journal rows for the Transactions list.
//!
//! Mirrors the wallet-rpc merge (`collect_transfers` / `outgoing_transfer_view`
//! / `transfer_state`) without depending on the RPC crate. This module is the
//! GUI's projection and the `get_transfers` command that serves it; the
//! session reads the ledger and does not own the DTO.
//!
//! Divergences from the contract's `Transfer` / `get_transfers`:
//!
//! - No per-txid notes and no `spent_height`. Nothing in the GUI renders them.
//! - `direction`, `state`, `since_height` and `attribution` are optional
//!   filters on the projected rows, with wallet-rpc's semantics: `since_height`
//!   bounds *inclusion* height (a never-mined send has none and stays), and an
//!   attribution filter selects receives by kind and excludes every send.
//!   Unknown enum spellings fail serde deserialization.
//! - Incoming rows carry `attribution` (the contract's `ReceiveAttribution`).
//!   Outgoing rows omit the field.
//! - Newest-first display — same order key as wallet-rpc (ascending inclusion
//!   height, incoming before outgoing, never-mined last), then reversed.
//!
//! The JSON edge is [`TransferRow`]: amounts are [`AtomicUnitsString`]
//! (decimal strings), and `direction` / `state` / `unspendable_reason` use the
//! contract's `SCREAMING_SNAKE_CASE` spelling. Receive facts and the merge key
//! stay domain-typed (`TxHash`, `OutputIndexInTx`, `AtomicUnits`, `BlockHeight`,
//! the ledger's unspendable reason) until [`project_incoming_row`].

use std::cmp::Ordering;
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use shekyl_engine_state::{
    DisputeReason, InFlightSpendLocks, ReceiveAttribution, ReceivedOutput, SendRecord, SendState,
    UnspendableReason as LedgerUnspendableReason,
};
use shekyl_types::{BlockHeight, OutputIndexInTx, TxHash};
use shekyl_units::AtomicUnits;

use shekyl_units::AtomicUnitsString;
use tauri::State;

use crate::at_tip::GatedError;
use crate::state::AppState;

/// Lifecycle state on a projected history row (rule 82 — never collapse arms),
/// spelled as the contract's `Transfer.state` enum.
///
/// Outgoing arms map 1:1 from [`SendState`]. Incoming arms follow wallet-rpc
/// `transfer_state`: spent, then received-but-unspendable, then awaiting
/// confirmation, then confirmed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TransferState {
    Confirmed,
    Pending,
    Failed,
    Dropped,
    /// User-abandoned send (`abandon_tx`; outgoing only). Distinct from
    /// [`Self::Dropped`]: the release came from user intent, not
    /// confirmed-absent evidence, and a late confirmation still flips the
    /// row to [`Self::Confirmed`].
    Abandoned,
    /// The wallet can no longer see the coins the send spent, so it holds
    /// no evidence whether the send was mined (outgoing only; journal
    /// `OutOfView`). Distinct from [`Self::Dropped`], which is evidence the
    /// send did not reach the chain: read as dropped, a user who sends again
    /// may pay twice. A confirmation the scan later sees flips the row to
    /// [`Self::Confirmed`].
    Unwatched,
    /// Receive-side output already spent on chain (incoming only).
    Spent,
    /// Receive-side output whose chain leaf can never be spent (incoming only).
    /// [`TransferRow::unspendable_reason`] names which check failed.
    Unspendable,
}

/// Why an incoming row can never be spent. Spelled as the contract's
/// `Transfer.unspendable_reason`. The ledger enum stays on [`IncomingFact`];
/// this is the wire spelling.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum UnspendableReason {
    /// The published leaf does not open to this wallet's derivation.
    PqcLeafMismatch,
    /// The transaction carries no leaf entry for this output.
    PqcLeafEntryAbsent,
    /// The transaction paid this group and carries no group record.
    MultisigEntryAbsent,
    /// The record names a different group than this wallet.
    MultisigGroupSize,
    /// This wallet cannot open the group's record.
    MultisigHashesUndecryptable,
    /// This wallet cannot open its own part of the payment.
    MultisigMemberDecap,
    /// The record names a different key for this wallet.
    MultisigMemberKeyHash,
    /// The record repeats a member of this group.
    MultisigDuplicateKeyHash,
    /// The published record does not match this group.
    MultisigLeafMismatch,
}

impl From<LedgerUnspendableReason> for UnspendableReason {
    fn from(reason: LedgerUnspendableReason) -> Self {
        match reason {
            LedgerUnspendableReason::PqcLeafMismatch => Self::PqcLeafMismatch,
            LedgerUnspendableReason::PqcLeafEntryAbsent => Self::PqcLeafEntryAbsent,
            LedgerUnspendableReason::MultisigEntryAbsent => Self::MultisigEntryAbsent,
            LedgerUnspendableReason::MultisigGroupSize => Self::MultisigGroupSize,
            LedgerUnspendableReason::MultisigHashesUndecryptable => {
                Self::MultisigHashesUndecryptable
            }
            LedgerUnspendableReason::MultisigMemberDecap => Self::MultisigMemberDecap,
            LedgerUnspendableReason::MultisigMemberKeyHash => Self::MultisigMemberKeyHash,
            LedgerUnspendableReason::MultisigDuplicateKeyHash => Self::MultisigDuplicateKeyHash,
            LedgerUnspendableReason::MultisigLeafMismatch => Self::MultisigLeafMismatch,
        }
    }
}

/// Direction of a projected history row, spelled as the contract's
/// `Transfer.direction` enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TransferDirection {
    Incoming,
    Outgoing,
}

/// One row in the Transactions list: the contract fields the page renders.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TransferRow {
    /// Stable list key: `{tx_hash}:{output_index}` (incoming) or bare
    /// `{tx_hash}` (outgoing). `tx_hash` alone is not unique across rows.
    pub id: String,
    pub tx_hash: String,
    pub amount: AtomicUnitsString,
    pub fee: AtomicUnitsString,
    /// Inclusion height; absent exactly when the tx is not on chain (pending /
    /// failed / dropped / abandoned sends), as the contract specifies.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_height: Option<u64>,
    pub direction: TransferDirection,
    pub state: TransferState,
    /// Present exactly when [`Self::state`] is [`TransferState::Unspendable`].
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unspendable_reason: Option<UnspendableReason>,
    /// Present on incoming rows only: which payment request this receive
    /// arrived against (the contract's `Transfer.attribution`). An outgoing
    /// row omits it rather than carrying an invented `UNATTRIBUTED`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attribution: Option<ReceiveAttributionView>,
}

/// The contract's `ReceiveAttribution`. One arm per kind, so a matched row
/// cannot omit `request_id` and an unattributed row cannot carry one.
/// Serde's internal tag is the contract's `kind` field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReceiveAttributionView {
    Unattributed,
    /// Decimal `rid`.
    Matched {
        request_id: String,
    },
    /// Lowercase hex of the echoed label hash.
    LabelUnknown {
        echoed_label_hash: String,
    },
    /// Decimal `rid` the user linked by hand.
    ManualMatch {
        request_id: String,
    },
    /// `WrongLabel` / `WrongAmount` / `Other(..)`.
    Disputed {
        dispute_reason: String,
    },
}

fn dispute_reason_wire(reason: &DisputeReason) -> String {
    match reason {
        DisputeReason::WrongLabel => "WrongLabel".to_owned(),
        DisputeReason::WrongAmount => "WrongAmount".to_owned(),
        DisputeReason::Other(text) => format!("Other({text})"),
    }
}

impl From<&ReceiveAttribution> for ReceiveAttributionView {
    fn from(attr: &ReceiveAttribution) -> Self {
        match attr {
            ReceiveAttribution::Unattributed => Self::Unattributed,
            ReceiveAttribution::Matched(id) => Self::Matched {
                request_id: id.as_u64().to_string(),
            },
            ReceiveAttribution::LabelUnknown { echoed_label_hash } => Self::LabelUnknown {
                echoed_label_hash: hex::encode(echoed_label_hash),
            },
            ReceiveAttribution::ManualMatch(id) => Self::ManualMatch {
                request_id: id.as_u64().to_string(),
            },
            ReceiveAttribution::Disputed { reason } => Self::Disputed {
                dispute_reason: dispute_reason_wire(reason),
            },
        }
    }
}

/// The contract's `GetTransfersResult`.
#[derive(Debug, Serialize)]
pub struct Transfers {
    pub transfers: Vec<TransferRow>,
}

/// The contract's `get_transfers` with its four filters (`direction`,
/// `state`, `since_height`, `attribution`); unfiltered returns full history.
/// The enums deserialize the contract's spellings, so an unknown one fails
/// before this body runs. A closed wallet has no history: an empty list.
#[tauri::command]
pub async fn get_transfers(
    app: State<'_, AppState>,
    direction: Option<TransferDirection>,
    state: Option<TransferState>,
    since_height: Option<u64>,
    attribution: Option<ReceiveAttributionKind>,
) -> Result<Transfers, GatedError> {
    let filter = TransferFilter {
        direction,
        state,
        since_height,
        attribution,
    };
    let open = match crate::at_tip::open_at_tip(&app).await {
        Ok(open) => open,
        Err(refusal) if refusal.is_closed() => return Ok(Transfers { transfers: vec![] }),
        Err(refusal) => return Err(refusal),
    };
    let engine = open.read().await?;
    let transfers = crate::engine_session::EngineSession::list_transfers(&engine)
        .await?
        .into_iter()
        .filter(|row| filter.keeps(row))
        .collect();
    Ok(Transfers { transfers })
}

/// The contract's `GetTransfersParams`, applied to projected rows. `None`
/// on a leg means "any".
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TransferFilter {
    pub direction: Option<TransferDirection>,
    pub state: Option<TransferState>,
    /// Inclusion-height watermark: rows mined below it are excluded; rows
    /// not on chain have no height to compare and stay.
    pub since_height: Option<u64>,
    /// Receive attribution kind. Attribution exists on incoming rows only,
    /// so any value excludes every send.
    pub attribution: Option<ReceiveAttributionKind>,
}

impl TransferFilter {
    pub fn keeps(&self, row: &TransferRow) -> bool {
        self.direction.is_none_or(|d| d == row.direction)
            && self.state.is_none_or(|s| s == row.state)
            && !self.below_since(row)
            && self
                .attribution
                .is_none_or(|kind| row.attribution.as_ref().is_some_and(|a| a.kind() == kind))
    }

    /// Does `since_height` exclude this row? Same rule as wallet-rpc's
    /// `below_since`: only a mined row can be below the watermark.
    fn below_since(&self, row: &TransferRow) -> bool {
        matches!((row.block_height, self.since_height), (Some(h), Some(min)) if h < min)
    }
}

/// The contract's `GetTransfersParams.attribution`: a `ReceiveAttribution`
/// kind without its payload, spelled as the contract's enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReceiveAttributionKind {
    Unattributed,
    Matched,
    LabelUnknown,
    ManualMatch,
    Disputed,
}

impl ReceiveAttributionView {
    /// The kind this view carries — the `kind` tag serde writes.
    pub fn kind(&self) -> ReceiveAttributionKind {
        match self {
            Self::Unattributed => ReceiveAttributionKind::Unattributed,
            Self::Matched { .. } => ReceiveAttributionKind::Matched,
            Self::LabelUnknown { .. } => ReceiveAttributionKind::LabelUnknown,
            Self::ManualMatch { .. } => ReceiveAttributionKind::ManualMatch,
            Self::Disputed { .. } => ReceiveAttributionKind::Disputed,
        }
    }
}

/// A receipt's facts as the history projects them: a received output's
/// public facts and whether a send in flight spends it. Domain-typed on
/// purpose: this is still Rust, not the Tauri JSON edge — that unwrap
/// happens in [`project_incoming_row`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IncomingFact {
    pub tx_hash: TxHash,
    pub output_index: OutputIndexInTx,
    pub amount: AtomicUnits,
    pub block_height: BlockHeight,
    pub spent: bool,
    pub awaiting_confirmation: bool,
    /// Ledger classification. Converted to the wire enum in
    /// [`project_incoming_row`]; `None` when the output opened to this wallet.
    pub unspendable: Option<LedgerUnspendableReason>,
    /// Which payment request this receive arrived against, per the scan.
    pub attribution: ReceiveAttribution,
}

impl IncomingFact {
    /// Extract the projection facts from a received output, as core's
    /// ledger owner hands it out (`Engine::transfer_records`).
    ///
    /// PR-SJ-1b retired the persisted `awaiting_confirmation` field: the
    /// F14 lock is journal-derived on demand, so the spend locks come in the
    /// same read as the rows and are threaded here — same shape as
    /// wallet-rpc's `transfer_state(row, spend_locks)`.
    pub fn from_received(row: &ReceivedOutput, spend_locks: &InFlightSpendLocks) -> Self {
        Self {
            tx_hash: row.tx_hash,
            output_index: row.internal_output_index,
            amount: row.amount,
            block_height: row.block_height,
            spent: row.spent,
            awaiting_confirmation: spend_locks.contains(row.global_output_index),
            unspendable: row.unspendable,
            attribution: row.receive_attribution.clone(),
        }
    }
}

/// Merge scan-ledger receipts and send-journal sends into one newest-first list.
///
/// Pure so unit tests can exercise the projection without an open Engine.
pub fn merge_transfer_history(
    incoming: impl IntoIterator<Item = IncomingFact>,
    journal_rows: &BTreeMap<[u8; 32], SendRecord>,
) -> Result<Vec<TransferRow>, String> {
    let mut keyed: Vec<(HistoryOrder, TransferRow)> = Vec::new();

    for fact in incoming {
        let row = project_incoming_row(&fact);
        keyed.push((
            HistoryOrder {
                block_height: Some(fact.block_height),
                outgoing: false,
                tx_hash: fact.tx_hash,
                output_index: fact.output_index,
            },
            row,
        ));
    }

    for (txid, record) in journal_rows {
        let row = project_outgoing_row(txid, record)?;
        keyed.push((
            HistoryOrder {
                block_height: outgoing_block_height(record),
                outgoing: true,
                tx_hash: TxHash::from_bytes(*txid),
                output_index: OutputIndexInTx::ZERO,
            },
            row,
        ));
    }

    // Same key as wallet-rpc (ascending, unmined last), then reverse for the
    // Transactions "newest first" presentation.
    keyed.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(keyed.into_iter().rev().map(|(_, row)| row).collect())
}

/// Project one ledger receive output (no folding — one row per output, like
/// wallet-rpc).
/// Incoming settlement, in wallet-rpc order.
///
/// Spent wins, then the scan-time unspendable verdict (it outranks a lock
/// and `CONFIRMED`, which promises spendability), then awaiting confirmation.
/// The reason is returned only for [`TransferState::Unspendable`]: the
/// contract field is present exactly then, so a spent row omits it.
fn incoming_settlement(fact: &IncomingFact) -> (TransferState, Option<UnspendableReason>) {
    if fact.spent {
        (TransferState::Spent, None)
    } else if let Some(reason) = fact.unspendable {
        (
            TransferState::Unspendable,
            Some(UnspendableReason::from(reason)),
        )
    } else if fact.awaiting_confirmation {
        (TransferState::Pending, None)
    } else {
        (TransferState::Confirmed, None)
    }
}

pub(crate) fn project_incoming_row(fact: &IncomingFact) -> TransferRow {
    let (state, unspendable_reason) = incoming_settlement(fact);
    let tx_hash = fact.tx_hash.to_string();
    TransferRow {
        id: format!("{tx_hash}:{}", fact.output_index.to_raw()),
        tx_hash,
        amount: fact.amount.into(),
        fee: AtomicUnits::ZERO.into(),
        block_height: Some(fact.block_height.to_raw()),
        direction: TransferDirection::Incoming,
        state,
        unspendable_reason,
        attribution: Some(ReceiveAttributionView::from(&fact.attribution)),
    }
}

/// Project one send-journal record as an outgoing [`TransferRow`].
pub(crate) fn project_outgoing_row(
    txid: &[u8; 32],
    record: &SendRecord,
) -> Result<TransferRow, String> {
    let sent = record.sent_amount().ok_or_else(|| {
        format!(
            "send journal row {} has recipient amounts that do not sum",
            hex::encode(txid)
        )
    })?;
    let (state, block_height) = match record.state {
        SendState::Dispatched => (TransferState::Pending, None),
        SendState::Confirmed { height } => (TransferState::Confirmed, Some(height.to_raw())),
        SendState::TerminalRejected => (TransferState::Failed, None),
        SendState::PresumedDead => (TransferState::Dropped, None),
        SendState::Abandoned => (TransferState::Abandoned, None),
        SendState::OutOfView => (TransferState::Unwatched, None),
    };
    let tx_hash = hex::encode(txid);
    Ok(TransferRow {
        id: tx_hash.clone(),
        tx_hash,
        amount: AtomicUnits::from_raw(sent).into(),
        fee: AtomicUnits::from_raw(record.fee).into(),
        block_height,
        direction: TransferDirection::Outgoing,
        state,
        unspendable_reason: None,
        attribution: None,
    })
}

/// Inclusion height of a send, or `None` when it is not on chain.
///
/// Only refresh-observed `Confirmed { height }` yields a height — never
/// `dispatched_at_height` (rule 82; same rationale as wallet-rpc).
fn outgoing_block_height(record: &SendRecord) -> Option<BlockHeight> {
    match record.state {
        SendState::Confirmed { height } => Some(height),
        SendState::Dispatched
        | SendState::TerminalRejected
        | SendState::PresumedDead
        | SendState::Abandoned
        | SendState::OutOfView => None,
    }
}

/// Deterministic merge order (wallet-rpc `TransferOrder`).
#[derive(Debug, PartialEq, Eq)]
struct HistoryOrder {
    block_height: Option<BlockHeight>,
    outgoing: bool,
    tx_hash: TxHash,
    output_index: OutputIndexInTx,
}

impl Ord for HistoryOrder {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self.block_height, other.block_height) {
            (Some(a), Some(b)) => a.cmp(&b),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => Ordering::Equal,
        }
        .then_with(|| self.outgoing.cmp(&other.outgoing))
        .then_with(|| self.tx_hash.cmp(&other.tx_hash))
        .then_with(|| self.output_index.cmp(&other.output_index))
    }
}

impl PartialOrd for HistoryOrder {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[cfg(test)]
#[path = "transfer_history_tests.rs"]
mod tests;
