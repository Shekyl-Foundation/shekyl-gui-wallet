// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

use super::*;

/// A file that opens and holds every key has nothing to say. Red edit:
/// say something for present with no unprovable payment.
#[test]
fn a_file_that_holds_every_key_says_nothing() {
    assert_eq!(status_sentence(TxKeysState::Present, 0), None);
}

/// Each other cell names how many payments cannot be proven, and what
/// brings their keys back: a copy of the file made after them. Red edit:
/// drop the count, or the copy, from any cell.
#[test]
fn each_unprovable_cell_counts_the_payments_and_names_the_copy() {
    for state in [
        TxKeysState::Present,
        TxKeysState::Missing,
        TxKeysState::Damaged,
    ] {
        let one = status_sentence(state, 1).expect("one payment is said");
        assert!(one.contains("1 payment "), "{state:?}: {one}");
        let three = status_sentence(state, 3).expect("three payments are said");
        assert!(three.contains("3 payments"), "{state:?}: {three}");
        assert!(
            three.to_lowercase().contains("a copy of"),
            "{state:?}: {three}"
        );
        assert!(three.contains(".wallet.txkeys"), "{state:?}: {three}");
    }
}

/// A file that does not open is said even when no payment is unprovable,
/// since it stops sends; a missing file with nothing unprovable says
/// nothing, and no cell counts "0 payments". Red edit: say nothing for a
/// damaged file at zero.
#[test]
fn a_damaged_file_is_said_at_zero_and_no_cell_counts_zero() {
    let damaged = status_sentence(TxKeysState::Damaged, 0).expect("said");
    assert!(damaged.contains("sends nothing until it can"), "{damaged}");
    assert!(!damaged.contains("0 payments"), "{damaged}");
    assert_eq!(status_sentence(TxKeysState::Missing, 0), None);
}

/// Only a file that does not open stops the wallet's sends, so only that
/// cell says so. Red edit: say sends stop when the file is missing.
#[test]
fn only_a_damaged_file_says_the_wallet_sends_nothing() {
    let damaged = status_sentence(TxKeysState::Damaged, 2).expect("said");
    assert!(damaged.starts_with("The transaction-key file"), "{damaged}");
    assert!(damaged.contains("sends nothing until it can"), "{damaged}");
    for state in [TxKeysState::Present, TxKeysState::Missing] {
        let said = status_sentence(state, 2).expect("said");
        assert!(!said.contains("sends nothing"), "{state:?}: {said}");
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
