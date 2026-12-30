// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! What the wallet says about its transaction-key file, the
//! `<name>.wallet.txkeys` beside the wallet file that holds the key of each
//! payment it sent (shekyl-core `INPUT_GRAMMAR.md` IG-Q141 to IG-Q143).
//!
//! One owner for every sentence about that file: the Proofs page's status
//! line, a payment proof the file cannot back, and a create or restore it
//! is in the way of. A key the file does not hold comes back only from a
//! copy of the file made after that payment: the wallet's backup words do
//! not bring it back (IG-Q142's remedy).

use shekyl_engine_core::engine::TxKeysState;
use shekyl_wallet_contract::error::TxKeysCause;

/// The file, as every sentence names it.
const THE_FILE: &str = "the transaction-key file (the .wallet.txkeys file beside the wallet file)";

/// "1 payment" or "3 payments".
fn payments(count: u64) -> String {
    if count == 1 {
        "1 payment".to_owned()
    } else {
        format!("{count} payments")
    }
}

/// The Proofs page's line about the file, or `None` when there is nothing
/// to say: the file opens and holds the key of every payment the wallet
/// sent.
pub(crate) fn status_sentence(state: TxKeysState, unprovable: u64) -> Option<String> {
    match state {
        TxKeysState::Present if unprovable == 0 => None,
        TxKeysState::Present => Some(format!(
            "This wallet cannot prove {sent} it sent: {THE_FILE} holds no key for them. \
             A copy of that file made after those payments may hold them.",
            sent = payments(unprovable),
        )),
        // Missing is a wallet that has sent and has no file, so its count
        // is at least one; at zero there is nothing it cannot prove.
        TxKeysState::Missing if unprovable == 0 => None,
        TxKeysState::Missing => Some(format!(
            "This wallet cannot prove the {sent} it sent: {THE_FILE} is not there. \
             Put back a copy of it made after those payments.",
            sent = payments(unprovable),
        )),
        // A file that does not open stops sends whatever it holds.
        TxKeysState::Damaged if unprovable == 0 => Some(format!(
            "{File} cannot be read. This wallet sends nothing until it can. Put a copy of it \
             in its place.",
            File = capitalized(THE_FILE),
        )),
        TxKeysState::Damaged => Some(format!(
            "{File} cannot be read. This wallet sends nothing until it can, and cannot prove \
             the {sent} it sent. Put a copy of it made after those payments in its place.",
            File = capitalized(THE_FILE),
            sent = payments(unprovable),
        )),
    }
}

/// A payment proof refused because the key it needs cannot be read
/// (`PROOF_TX_KEYS_UNAVAILABLE`), by why. With the file missing or
/// damaged the wallet cannot tell whether it sent the payment, so only
/// `unrecorded` says it did (IG-Q142).
pub(crate) fn proof_refusal_sentence(cause: TxKeysCause) -> String {
    match cause {
        TxKeysCause::Missing => format!(
            "This wallet cannot prove this payment: {THE_FILE} is not there. If this wallet \
             sent it, put back a copy of that file made after this payment, then prove it again."
        ),
        TxKeysCause::Damaged => format!(
            "This wallet cannot prove this payment: the key it needs, in {THE_FILE}, cannot be \
             read. If this wallet sent it, put a copy of that file made after this payment in \
             its place, then prove it again."
        ),
        TxKeysCause::Unrecorded => format!(
            "This wallet sent this payment and cannot prove it: {THE_FILE} holds no key for it. \
             A copy of that file made after this payment may hold it."
        ),
    }
}

/// A create or restore refused because a transaction-key file under the
/// new wallet's name is another wallet's, or one this version does not
/// read (`WALLET_FILE_EXISTS`, `tx-keys`). The wallet never removes or
/// renames it (Rick, 2026-12-29).
pub(crate) const TX_KEYS_FILE_IN_THE_WAY: &str = "A transaction-key file under this name \
belongs to another wallet, or to a version of Shekyl this one does not read. The wallet does \
not remove it: move it out of the wallet folder, or choose another name.";

fn capitalized(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

#[cfg(test)]
#[path = "tx_keys_words_tests.rs"]
mod tests;
