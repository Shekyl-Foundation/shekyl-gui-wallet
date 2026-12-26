// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Project Engine receive-ledger + send-journal rows for the Transactions list.
//!
//! Mirrors the wallet-rpc merge (`collect_transfers` / `outgoing_transfer_view`)
//! without depending on the RPC crate. The journal's wire state and its
//! inclusion height are the contract's ([`outgoing_transfer_state_of`],
//! [`outgoing_block_height`]). This module is the GUI's projection and the
//! `get_transfers` command that serves it; the session reads the ledger and
//! does not own the DTO.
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
//! - A returned stake is a row of its own, `STAKE_RETURNED`, which the
//!   contract's `Transfer.direction` does not have yet. The wallet sends it
//!   on its own: a send whose inputs the stake's keys signed
//!   ([`KeySet::ExitSlot`]), paid to the wallet's own address. Its row
//!   shows what arrived, which is what the send paid, and its fee. The
//!   outputs it paid are folded into that row rather than shown again as
//!   receives. The `INCOMING` filter keeps it, because it is money arriving;
//!   the `OUTGOING` filter and every attribution filter leave it out.
//!
//! The JSON edge is [`TransferRow`]: amounts are [`AtomicUnitsString`]
//! (decimal strings), and `direction` / `state` / `unspendable_reason` use the
//! contract's `SCREAMING_SNAKE_CASE` spelling. Receive facts and the merge key
//! stay domain-typed (`TxHash`, `OutputIndexInTx`, `AtomicUnits`, `BlockHeight`,
//! the ledger's unspendable reason) until [`project_incoming_row`].

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use shekyl_engine_state::{
    DisputeReason, InFlightSpendLocks, KeySet, ReceiveAttribution, ReceivedOutput, SendRecord,
    UnspendableReason as LedgerUnspendableReason,
};
use shekyl_types::{BlockHeight, OutputIndexInTx, TxHash};
use shekyl_units::AtomicUnits;
use shekyl_wallet_contract::{outgoing_block_height, outgoing_transfer_state_of};

use shekyl_units::AtomicUnitsString;
use tauri::State;

use crate::at_tip::GatedError;
use crate::state::AppState;

/// The contract's `Transfer.state`. Outgoing arms are
/// [`outgoing_transfer_state_of`]. Incoming arms are [`incoming_settlement`]:
/// spent, then received-but-unspendable, then awaiting confirmation, then
/// confirmed.
pub use shekyl_wallet_contract::TransferState;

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
/// `Transfer.direction` enum, with one arm the contract does not have yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TransferDirection {
    Incoming,
    Outgoing,
    /// A stake coming back to this wallet: the send the wallet makes on its
    /// own from a stake's keys to its own address. The user never asked for
    /// it, so it is never shown as money sent.
    StakeReturned,
}

impl TransferDirection {
    /// The row kind of a send-journal record: the key set that signed it
    /// says whether it was the user's payment or a stake coming back.
    fn of_send(record: &SendRecord) -> Self {
        match record.signer {
            KeySet::Principal => Self::Outgoing,
            KeySet::ExitSlot(_) => Self::StakeReturned,
        }
    }

    /// Whether a `direction` filter of `self` keeps a row of `row`. A
    /// returned stake is money arriving, so the incoming filter keeps it.
    fn keeps(self, row: Self) -> bool {
        self == row || (self == Self::Incoming && row == Self::StakeReturned)
    }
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
    /// Inclusion height; absent exactly when the tx is not on chain (a pending,
    /// failed, dropped, abandoned, or unwatched send), as the contract specifies.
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
        self.direction.is_none_or(|d| d.keeps(row.direction))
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

    // A returned stake pays the wallet's own address. Its row shows what
    // arrived, so the outputs it paid are not shown again as receives.
    let returned: BTreeSet<TxHash> = journal_rows
        .iter()
        .filter(|(_, record)| {
            TransferDirection::of_send(record) == TransferDirection::StakeReturned
        })
        .map(|(txid, _)| TxHash::from_bytes(*txid))
        .collect();

    for fact in incoming
        .into_iter()
        .filter(|fact| !returned.contains(&fact.tx_hash))
    {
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
                block_height: row.block_height.map(BlockHeight::from_raw),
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

/// Project one send-journal record as an outgoing [`TransferRow`], or as a
/// returned stake when the stake's keys signed it: its amount, what the
/// send paid, is then what arrived.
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
    let state = outgoing_transfer_state_of(record.state);
    let block_height = outgoing_block_height(record.state);
    let tx_hash = hex::encode(txid);
    Ok(TransferRow {
        id: tx_hash.clone(),
        tx_hash,
        amount: AtomicUnits::from_raw(sent).into(),
        fee: AtomicUnits::from_raw(record.fee).into(),
        block_height: block_height.map(BlockHeight::to_raw),
        direction: TransferDirection::of_send(record),
        state,
        unspendable_reason: None,
        attribution: None,
    })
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
