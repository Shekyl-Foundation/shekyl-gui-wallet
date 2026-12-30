// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

use super::*;

const FILE: &str = "the transaction-key file (the .wallet.txkeys file beside the wallet file)";

/// Every status cell, in full. One payment and many payments agree, a zero
/// count is never spoken, and only a file that does not open says that
/// sends stop. Red edit: change one word of a cell, or speak zero as
/// "0 payments".
#[test]
fn each_status_cell_is_its_sentence() {
    let cases = [
        (TxKeysState::Present, 0, None),
        (
            TxKeysState::Present,
            1,
            Some(format!(
                "This wallet cannot prove 1 payment it sent: {FILE} holds no key for it. \
                 A copy of that file made after that payment may hold the key."
            )),
        ),
        (
            TxKeysState::Present,
            3,
            Some(format!(
                "This wallet cannot prove 3 payments it sent: {FILE} holds no key for them. \
                 A copy of that file made after those payments may hold the keys."
            )),
        ),
        (TxKeysState::Missing, 0, None),
        (
            TxKeysState::Missing,
            1,
            Some(format!(
                "This wallet cannot prove 1 payment it sent: {FILE} is not there. \
                 Put back a copy of it made after that payment."
            )),
        ),
        (
            TxKeysState::Missing,
            3,
            Some(format!(
                "This wallet cannot prove 3 payments it sent: {FILE} is not there. \
                 Put back a copy of it made after those payments."
            )),
        ),
        (
            TxKeysState::Damaged,
            0,
            Some(format!(
                "This wallet cannot read {FILE}, so it sends nothing until it can. \
                 Put a copy of that file in its place."
            )),
        ),
        (
            TxKeysState::Damaged,
            1,
            Some(format!(
                "This wallet cannot read {FILE}, so it sends nothing until it can, and it \
                 cannot prove 1 payment it sent. Put a copy of that file made after that \
                 payment in its place."
            )),
        ),
        (
            TxKeysState::Damaged,
            3,
            Some(format!(
                "This wallet cannot read {FILE}, so it sends nothing until it can, and it \
                 cannot prove 3 payments it sent. Put a copy of that file made after those \
                 payments in its place."
            )),
        ),
    ];
    for (state, count, expected) in cases {
        assert_eq!(status_sentence(state, count), expected, "{state:?} {count}");
    }
}

/// A refused proof says the wallet sent the payment only when it knows:
/// with the file missing or damaged it cannot tell (IG-Q142), so those
/// causes say "if this wallet sent it". Every cause names the copy, which
/// tells it apart from -29301's payment this wallet did not send. Red
/// edit: say "sent this payment" for a missing or damaged file.
#[test]
fn a_refused_proof_says_the_wallet_sent_it_only_when_it_knows() {
    for cause in [
        TxKeysCause::Missing,
        TxKeysCause::Damaged,
        TxKeysCause::Unrecorded,
    ] {
        let said = proof_refusal_sentence(cause);
        assert!(
            said.to_lowercase().contains("a copy of"),
            "{cause:?}: {said}"
        );
        assert!(said.contains(".wallet.txkeys"), "{cause:?}: {said}");
    }
    for cause in [TxKeysCause::Missing, TxKeysCause::Damaged] {
        let said = proof_refusal_sentence(cause);
        assert!(!said.contains("sent this payment"), "{cause:?}: {said}");
        assert!(said.contains("If this wallet sent it"), "{cause:?}: {said}");
    }
    let unrecorded = proof_refusal_sentence(TxKeysCause::Unrecorded);
    assert!(
        unrecorded.starts_with("This wallet sent this payment"),
        "{unrecorded}"
    );
}

/// The three causes say three things. Red edit: give two causes one
/// sentence.
#[test]
fn each_cause_has_its_own_sentence() {
    let missing = proof_refusal_sentence(TxKeysCause::Missing);
    let damaged = proof_refusal_sentence(TxKeysCause::Damaged);
    let unrecorded = proof_refusal_sentence(TxKeysCause::Unrecorded);
    assert!(missing.contains("is not there"));
    assert!(damaged.contains("cannot be read"));
    assert!(unrecorded.contains("holds no key for it"));
}

/// The wallet never removes the file in the way, and says so. Red edit:
/// drop "does not remove it".
#[test]
fn a_file_in_the_way_is_never_removed() {
    assert!(TX_KEYS_FILE_IN_THE_WAY.contains("does not remove it"));
    assert!(TX_KEYS_FILE_IN_THE_WAY.contains("choose another name"));
}
