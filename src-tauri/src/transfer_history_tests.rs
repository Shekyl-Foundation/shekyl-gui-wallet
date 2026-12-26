// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Unit tests for [`super`]: the history projection and its filters.

use super::*;
use shekyl_engine_state::{KeySet, SendDestination, SendRecipient, SendState, WatchOrigin};

fn row(direction: TransferDirection, state: TransferState) -> TransferRow {
    TransferRow {
        id: "id".into(),
        tx_hash: "aa".repeat(32),
        amount: AtomicUnits::from_raw(1).into(),
        fee: AtomicUnits::ZERO.into(),
        block_height: Some(1),
        direction,
        state,
        unspendable_reason: None,
        attribution: None,
    }
}

#[test]
fn filter_legs_are_independent_and_none_means_any() {
    let incoming_spent = row(TransferDirection::Incoming, TransferState::Spent);
    let outgoing_pending = row(TransferDirection::Outgoing, TransferState::Pending);
    assert!(TransferFilter::default().keeps(&incoming_spent));
    assert!(TransferFilter::default().keeps(&outgoing_pending));
    let received = TransferFilter {
        direction: Some(TransferDirection::Incoming),
        state: None,
        ..TransferFilter::default()
    };
    assert!(received.keeps(&incoming_spent) && !received.keeps(&outgoing_pending));
    let pending = TransferFilter {
        direction: None,
        state: Some(TransferState::Pending),
        ..TransferFilter::default()
    };
    assert!(!pending.keeps(&incoming_spent) && pending.keeps(&outgoing_pending));
    let both = TransferFilter {
        direction: Some(TransferDirection::Outgoing),
        state: Some(TransferState::Spent),
        ..TransferFilter::default()
    };
    assert!(!both.keeps(&incoming_spent) && !both.keeps(&outgoing_pending));
}

#[test]
fn since_height_bounds_inclusion_height_and_keeps_never_mined_rows() {
    let mined_at_1 = row(TransferDirection::Incoming, TransferState::Confirmed);
    let never_mined = TransferRow {
        block_height: None,
        ..row(TransferDirection::Outgoing, TransferState::Pending)
    };
    let since = |h: u64| TransferFilter {
        since_height: Some(h),
        ..TransferFilter::default()
    };
    assert!(since(1).keeps(&mined_at_1), "at the watermark stays");
    assert!(!since(2).keeps(&mined_at_1), "below the watermark goes");
    assert!(since(u64::MAX).keeps(&never_mined), "no height to compare");
}

#[test]
fn attribution_filter_selects_receives_by_kind_and_excludes_every_send() {
    let matched = TransferRow {
        attribution: Some(ReceiveAttributionView::Matched {
            request_id: "42".into(),
        }),
        ..row(TransferDirection::Incoming, TransferState::Confirmed)
    };
    let unattributed = TransferRow {
        attribution: Some(ReceiveAttributionView::Unattributed),
        ..row(TransferDirection::Incoming, TransferState::Confirmed)
    };
    let sent = row(TransferDirection::Outgoing, TransferState::Confirmed);
    let want = |kind| TransferFilter {
        attribution: Some(kind),
        ..TransferFilter::default()
    };
    assert!(want(ReceiveAttributionKind::Matched).keeps(&matched));
    assert!(!want(ReceiveAttributionKind::Matched).keeps(&unattributed));
    assert!(want(ReceiveAttributionKind::Unattributed).keeps(&unattributed));
    for kind in [
        ReceiveAttributionKind::Unattributed,
        ReceiveAttributionKind::Matched,
        ReceiveAttributionKind::LabelUnknown,
        ReceiveAttributionKind::ManualMatch,
        ReceiveAttributionKind::Disputed,
    ] {
        assert!(!want(kind).keeps(&sent), "{kind:?} must exclude sends");
    }
    assert_eq!(
        serde_json::from_str::<ReceiveAttributionKind>("\"label-unknown\"").unwrap(),
        ReceiveAttributionKind::LabelUnknown
    );
    assert!(serde_json::from_str::<ReceiveAttributionKind>("\"MATCHED\"").is_err());
}

#[test]
fn attribution_spells_the_contract_and_omits_absent_fields() {
    use shekyl_engine_state::{DisputeReason, PaymentRequestId, ReceiveAttribution};
    let matched = serde_json::to_value(ReceiveAttributionView::from(&ReceiveAttribution::Matched(
        PaymentRequestId(42),
    )))
    .unwrap();
    assert_eq!(
        matched,
        serde_json::json!({ "kind": "matched", "request_id": "42" })
    );
    let unknown = serde_json::to_value(ReceiveAttributionView::from(
        &ReceiveAttribution::LabelUnknown {
            echoed_label_hash: [0xab; 32],
        },
    ))
    .unwrap();
    assert_eq!(unknown["kind"], "label-unknown");
    assert_eq!(unknown["echoed_label_hash"], "ab".repeat(32));
    assert!(unknown.get("request_id").is_none());
    let disputed = serde_json::to_value(ReceiveAttributionView::from(
        &ReceiveAttribution::Disputed {
            reason: DisputeReason::WrongAmount,
        },
    ))
    .unwrap();
    assert_eq!(
        disputed,
        serde_json::json!({ "kind": "disputed", "dispute_reason": "WrongAmount" })
    );
    let none = serde_json::to_value(ReceiveAttributionView::from(
        &ReceiveAttribution::Unattributed,
    ))
    .unwrap();
    assert_eq!(none, serde_json::json!({ "kind": "unattributed" }));
    let manual = serde_json::to_value(ReceiveAttributionView::from(
        &ReceiveAttribution::ManualMatch(PaymentRequestId(7)),
    ))
    .unwrap();
    assert_eq!(
        manual,
        serde_json::json!({ "kind": "manual-match", "request_id": "7" })
    );
    let other = serde_json::to_value(ReceiveAttributionView::from(
        &ReceiveAttribution::Disputed {
            reason: DisputeReason::Other("late".into()),
        },
    ))
    .unwrap();
    assert_eq!(other["dispute_reason"], "Other(late)");
}

#[test]
fn filter_spellings_deserialize_and_an_unknown_spelling_does_not() {
    assert_eq!(
        serde_json::from_str::<TransferDirection>("\"incoming\"").unwrap(),
        TransferDirection::Incoming
    );
    assert_eq!(
        serde_json::from_str::<TransferDirection>("\"outgoing\"").unwrap(),
        TransferDirection::Outgoing
    );
    assert!(serde_json::from_str::<TransferDirection>("\"SIDEWAYS\"").is_err());
    assert!(serde_json::from_str::<TransferDirection>("\"INCOMING\"").is_err());
    assert_eq!(
        serde_json::from_str::<TransferState>("\"unspendable\"").unwrap(),
        TransferState::Unspendable
    );
    assert_eq!(
        serde_json::from_str::<TransferState>("\"abandoned\"").unwrap(),
        TransferState::Abandoned
    );
    assert!(serde_json::from_str::<TransferState>("\"GHOST\"").is_err());
}

#[test]
fn outgoing_rows_carry_no_attribution_key_and_incoming_rows_do() {
    let outgoing =
        serde_json::to_value(row(TransferDirection::Outgoing, TransferState::Pending)).unwrap();
    assert!(outgoing.get("attribution").is_none());
    let fact = IncomingFact {
        tx_hash: TxHash::from_bytes([7; 32]),
        output_index: OutputIndexInTx::ZERO,
        amount: AtomicUnits::from_raw(5),
        block_height: BlockHeight::from_raw(9),
        spent: false,
        awaiting_confirmation: false,
        unspendable: None,
        attribution: shekyl_engine_state::ReceiveAttribution::Unattributed,
    };
    let incoming = serde_json::to_value(project_incoming_row(&fact)).unwrap();
    assert_eq!(incoming["attribution"]["kind"], "unattributed");
}

fn sample_record(state: SendState, fee: u64, amounts: &[u64]) -> SendRecord {
    SendRecord {
        signer: KeySet::Principal,
        dispatched_at_height: BlockHeight::from_raw(10),
        reference_height: BlockHeight::from_raw(10),
        fee,
        recipients: amounts
            .iter()
            .map(|&amount| SendRecipient {
                destination: SendDestination::Address("SkTestAddr".into()),
                amount,
                rid: None,
            })
            .collect(),
        change_amount: 0,
        inputs: vec![],
        lock_baseline: None,
        state,
        tx_bytes: None,
    }
}

fn incoming(
    seed: u8,
    amount: u64,
    height: u64,
    output_index: u64,
    spent: bool,
    awaiting: bool,
) -> IncomingFact {
    IncomingFact {
        tx_hash: TxHash::from_bytes([seed; 32]),
        output_index: OutputIndexInTx::from_raw(output_index),
        amount: AtomicUnits::from_raw(amount),
        block_height: BlockHeight::from_raw(height),
        spent,
        awaiting_confirmation: awaiting,
        unspendable: None,
        attribution: ReceiveAttribution::Unattributed,
    }
}

#[test]
fn outgoing_dispatched_is_pending_with_no_height() {
    let txid = [0xabu8; 32];
    let row = project_outgoing_row(&txid, &sample_record(SendState::Dispatched, 100, &[1_000]))
        .expect("project");
    assert_eq!(row.direction, TransferDirection::Outgoing);
    assert_eq!(row.state, TransferState::Pending);
    assert_eq!(row.block_height, None);
    assert_eq!(row.amount.to_atomic_units().to_raw(), 1_000);
    assert_eq!(row.fee.to_atomic_units().to_raw(), 100);
    assert_eq!(row.tx_hash, hex::encode(txid));
    assert_eq!(row.id, row.tx_hash);
    assert_eq!(row.unspendable_reason, None);
}

#[test]
fn outgoing_confirmed_carries_inclusion_height() {
    let row = project_outgoing_row(
        &[1u8; 32],
        &sample_record(
            SendState::Confirmed {
                height: BlockHeight::from_raw(42),
            },
            7,
            &[500, 250],
        ),
    )
    .expect("project");
    assert_eq!(row.state, TransferState::Confirmed);
    assert_eq!(row.block_height, Some(42));
    assert_eq!(row.amount.to_atomic_units().to_raw(), 750);
}

#[test]
fn outgoing_failed_and_dropped_never_look_pending_or_confirmed() {
    let failed = project_outgoing_row(
        &[2u8; 32],
        &sample_record(SendState::TerminalRejected, 1, &[9]),
    )
    .expect("failed");
    assert_eq!(failed.state, TransferState::Failed);
    assert_eq!(failed.block_height, None);

    let dropped =
        project_outgoing_row(&[3u8; 32], &sample_record(SendState::PresumedDead, 1, &[9]))
            .expect("dropped");
    assert_eq!(dropped.state, TransferState::Dropped);
    assert_eq!(dropped.block_height, None);
}

/// PR-SJ-3: a user-abandoned send keeps its own arm — it must not read
/// as dropped (evidence-based) or pending, and it carries no height.
#[test]
fn outgoing_abandoned_keeps_its_own_arm() {
    let row = project_outgoing_row(&[4u8; 32], &sample_record(SendState::Abandoned, 1, &[9]))
        .expect("abandoned");
    assert_eq!(row.state, TransferState::Abandoned);
    assert_eq!(row.block_height, None);
}

/// A send whose coins the wallet can no longer see keeps its own arm:
/// read as dropped it would say a payment was not made that may have
/// been. Red edit: map `OutOfView` to `Dropped`.
#[test]
fn outgoing_out_of_view_is_unwatched_not_dropped() {
    // Either origin is unwatched. Red edit: map an abandoned origin to
    // `Abandoned`, which would say the wallet can still judge the send.
    for origin in [WatchOrigin::Dispatched, WatchOrigin::Abandoned] {
        let row = project_outgoing_row(
            &[5u8; 32],
            &sample_record(SendState::OutOfView { origin }, 1, &[9]),
        )
        .expect("out of view");
        assert_eq!(row.state, TransferState::Unwatched, "{origin:?}");
        assert_eq!(row.block_height, None);
        assert_eq!(
            serde_json::to_value(row.state).expect("serialize"),
            serde_json::json!("unwatched")
        );
    }
}

#[test]
fn outgoing_rejects_overflowing_recipient_sum() {
    let bad = SendRecord {
        signer: KeySet::Principal,
        dispatched_at_height: BlockHeight::from_raw(1),
        reference_height: BlockHeight::from_raw(1),
        fee: 0,
        recipients: vec![
            SendRecipient {
                destination: SendDestination::Address("a".into()),
                amount: u64::MAX,
                rid: None,
            },
            SendRecipient {
                destination: SendDestination::Address("b".into()),
                amount: 1,
                rid: None,
            },
        ],
        change_amount: 0,
        inputs: vec![],
        lock_baseline: None,
        state: SendState::Dispatched,
        tx_bytes: None,
    };
    let err = project_outgoing_row(&[0u8; 32], &bad).expect_err("overflow");
    assert!(err.contains("do not sum"), "{err}");
}

#[test]
fn incoming_status_matches_wallet_rpc_arms() {
    let confirmed = project_incoming_row(&incoming(1, 10, 100, 0, false, false));
    assert_eq!(confirmed.state, TransferState::Confirmed);
    assert_eq!(confirmed.block_height, Some(100));
    assert_eq!(confirmed.id, format!("{}:0", hex::encode([1u8; 32])));

    let pending = project_incoming_row(&incoming(1, 10, 100, 1, false, true));
    assert_eq!(pending.state, TransferState::Pending);

    let spent = project_incoming_row(&incoming(1, 10, 100, 2, true, false));
    assert_eq!(spent.state, TransferState::Spent);
    assert_eq!(spent.unspendable_reason, None);
}

/// The scan-time verdict outranks a lock and `confirmed`. Spent still
/// wins, and then the reason is omitted: the contract field is present
/// exactly when the state is `unspendable`.
#[test]
fn incoming_unspendable_names_the_reason_and_spent_omits_it() {
    let mut mismatch = incoming(1, 10, 100, 0, false, true);
    mismatch.unspendable = Some(LedgerUnspendableReason::PqcLeafMismatch);
    let row = project_incoming_row(&mismatch);
    assert_eq!(row.state, TransferState::Unspendable);
    assert_eq!(
        row.unspendable_reason,
        Some(UnspendableReason::PqcLeafMismatch)
    );
    let json = serde_json::to_value(&row).expect("serialize");
    assert_eq!(json["state"], "unspendable");
    assert_eq!(json["unspendable_reason"], "pqc-leaf-mismatch");

    let mut absent = incoming(2, 10, 100, 0, false, false);
    absent.unspendable = Some(LedgerUnspendableReason::PqcLeafEntryAbsent);
    let row = project_incoming_row(&absent);
    assert_eq!(
        row.unspendable_reason,
        Some(UnspendableReason::PqcLeafEntryAbsent)
    );
    assert_eq!(
        serde_json::to_value(&row).expect("serialize")["unspendable_reason"],
        "pqc-leaf-entry-absent"
    );

    let multisig = [
        (
            LedgerUnspendableReason::MultisigEntryAbsent,
            UnspendableReason::MultisigEntryAbsent,
            "multisig-entry-absent",
        ),
        (
            LedgerUnspendableReason::MultisigGroupSize,
            UnspendableReason::MultisigGroupSize,
            "multisig-group-size",
        ),
        (
            LedgerUnspendableReason::MultisigHashesUndecryptable,
            UnspendableReason::MultisigHashesUndecryptable,
            "multisig-hashes-undecryptable",
        ),
        (
            LedgerUnspendableReason::MultisigMemberDecap,
            UnspendableReason::MultisigMemberDecap,
            "multisig-member-decap",
        ),
        (
            LedgerUnspendableReason::MultisigMemberKeyHash,
            UnspendableReason::MultisigMemberKeyHash,
            "multisig-member-key-hash",
        ),
        (
            LedgerUnspendableReason::MultisigDuplicateKeyHash,
            UnspendableReason::MultisigDuplicateKeyHash,
            "multisig-duplicate-key-hash",
        ),
        (
            LedgerUnspendableReason::MultisigLeafMismatch,
            UnspendableReason::MultisigLeafMismatch,
            "multisig-leaf-mismatch",
        ),
    ];
    for (ledger, projected, wire) in multisig {
        assert_eq!(UnspendableReason::from(ledger), projected);
        assert_eq!(serde_json::to_value(projected).expect("serialize"), wire);
    }

    let mut spent = incoming(3, 10, 100, 0, true, true);
    spent.unspendable = Some(LedgerUnspendableReason::PqcLeafMismatch);
    let row = project_incoming_row(&spent);
    assert_eq!(row.state, TransferState::Spent);
    assert_eq!(row.unspendable_reason, None);
    assert!(serde_json::to_value(&row)
        .expect("serialize")
        .get("unspendable_reason")
        .is_none());

    let confirmed = project_incoming_row(&incoming(4, 10, 100, 0, false, false));
    assert!(serde_json::to_value(&confirmed)
        .expect("serialize")
        .get("unspendable_reason")
        .is_none());
}

#[test]
fn no_fold_keeps_one_row_per_output() {
    let facts = vec![
        incoming(0xAA, 100, 50, 0, false, false),
        incoming(0xAA, 200, 50, 1, false, false),
    ];
    let rows = merge_transfer_history(facts, &BTreeMap::new()).expect("merge");
    assert_eq!(rows.len(), 2);
    assert_eq!(
        rows[0].amount.to_atomic_units().to_raw() + rows[1].amount.to_atomic_units().to_raw(),
        300
    );
    assert_ne!(rows[0].id, rows[1].id);
}

/// A stake coming back: the send the wallet makes on its own from a stake's
/// keys (slot 3) to its own address, confirmed at `height`.
fn stake_return(height: u64, fee: u64, payments: &[u64]) -> SendRecord {
    SendRecord {
        signer: KeySet::ExitSlot(3),
        ..sample_record(
            SendState::Confirmed {
                height: BlockHeight::from_raw(height),
            },
            fee,
            payments,
        )
    }
}

#[test]
fn a_returned_stake_is_one_row_of_what_arrived() {
    let returned = [0xD0; 32];
    let paid = [0x11; 32];
    let mut journal = BTreeMap::new();
    // Two payments to the wallet's own address and no change, as a return
    // is built: 470 + 500 arrive, 30 went to the network.
    journal.insert(returned, stake_return(60, 30, &[470, 500]));
    journal.insert(
        paid,
        sample_record(
            SendState::Confirmed {
                height: BlockHeight::from_raw(60),
            },
            5,
            &[100],
        ),
    );
    let facts = vec![
        incoming(0xD0, 470, 60, 0, false, false),
        incoming(0xD0, 500, 60, 1, false, false),
        // An ordinary send's change stays a receive of its own.
        incoming(0x11, 40, 60, 1, false, false),
        incoming(0x33, 9, 61, 0, false, false),
    ];

    let rows = merge_transfer_history(facts, &journal).expect("merge");
    let returned_hex = hex::encode(returned);
    let of_return: Vec<&TransferRow> = rows.iter().filter(|r| r.tx_hash == returned_hex).collect();
    assert_eq!(
        of_return.len(),
        1,
        "the return's own outputs are not shown again: {rows:?}"
    );
    let stake = of_return[0];
    assert_eq!(stake.direction, TransferDirection::StakeReturned);
    assert_eq!(stake.amount.to_atomic_units().to_raw(), 970, "what arrived");
    assert_eq!(stake.fee.to_atomic_units().to_raw(), 30);
    assert_eq!(stake.state, TransferState::Confirmed);
    assert_eq!(stake.block_height, Some(60));
    assert_eq!(stake.id, returned_hex);
    assert_eq!(stake.attribution, None);
    assert_eq!(
        rows.len(),
        4,
        "the send, its change and the other receive stay"
    );
    assert_eq!(
        rows.iter()
            .filter(|r| r.direction == TransferDirection::Outgoing)
            .count(),
        1
    );
}

#[test]
fn the_received_filter_keeps_a_returned_stake_and_no_send_filter_does() {
    let stake = row(TransferDirection::StakeReturned, TransferState::Confirmed);
    let sent = row(TransferDirection::Outgoing, TransferState::Confirmed);
    let filter = |direction| TransferFilter {
        direction: Some(direction),
        ..TransferFilter::default()
    };
    assert!(filter(TransferDirection::Incoming).keeps(&stake));
    assert!(filter(TransferDirection::StakeReturned).keeps(&stake));
    assert!(!filter(TransferDirection::Outgoing).keeps(&stake));
    assert!(!filter(TransferDirection::Incoming).keeps(&sent));
    assert!(!filter(TransferDirection::StakeReturned).keeps(&sent));
    let by_request = TransferFilter {
        attribution: Some(ReceiveAttributionKind::Unattributed),
        ..TransferFilter::default()
    };
    assert!(!by_request.keeps(&stake));
    assert_eq!(
        serde_json::to_value(TransferDirection::StakeReturned).unwrap(),
        "stake-returned"
    );
}

#[test]
fn newest_first_is_reverse_of_wallet_rpc_order() {
    let mut journal = BTreeMap::new();
    journal.insert([0x11; 32], sample_record(SendState::Dispatched, 1, &[100]));
    journal.insert(
        [0x22; 32],
        sample_record(
            SendState::Confirmed {
                height: BlockHeight::from_raw(5),
            },
            1,
            &[200],
        ),
    );
    let facts = vec![incoming(0x33, 50, 5, 0, false, false)];

    let rows = merge_transfer_history(facts, &journal).expect("merge");
    assert_eq!(rows.len(), 3);
    // Ascending wallet-rpc order is [IN@5, OUT@5, unmined]; reverse →
    // unmined first, then OUT@5, then IN@5.
    assert_eq!(rows[0].state, TransferState::Pending);
    assert_eq!(rows[0].direction, TransferDirection::Outgoing);
    assert_eq!(rows[1].direction, TransferDirection::Outgoing);
    assert_eq!(rows[1].state, TransferState::Confirmed);
    assert_eq!(rows[1].block_height, Some(5));
    assert_eq!(rows[2].direction, TransferDirection::Incoming);
    assert_eq!(rows[2].block_height, Some(5));
}

#[test]
fn merge_fails_when_any_journal_row_overflows() {
    let mut journal = BTreeMap::new();
    journal.insert(
        [0x01; 32],
        SendRecord {
            signer: KeySet::Principal,
            dispatched_at_height: BlockHeight::from_raw(1),
            reference_height: BlockHeight::from_raw(1),
            fee: 0,
            recipients: vec![
                SendRecipient {
                    destination: SendDestination::Address("a".into()),
                    amount: u64::MAX,
                    rid: None,
                },
                SendRecipient {
                    destination: SendDestination::Address("b".into()),
                    amount: 1,
                    rid: None,
                },
            ],
            change_amount: 0,
            inputs: vec![],
            lock_baseline: None,
            state: SendState::Dispatched,
            tx_bytes: None,
        },
    );
    let err = merge_transfer_history(std::iter::empty(), &journal).expect_err("overflow");
    assert!(err.contains("do not sum"), "{err}");
}
