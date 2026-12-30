// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! What the wallet says about its transaction-key file, the
//! `<name>.wallet.txkeys` beside the wallet file that holds the key of each
//! payment it sent (shekyl-core `INPUT_GRAMMAR.md` IG-Q141 to IG-Q143).
//!
//! The sentences for three surfaces live here: the Proofs page's status
//! line, a payment proof the file cannot back, and a create or restore the
//! file is in the way of. A key the file does not hold comes back only from
//! a copy of the file made after that payment: the wallet's backup words do
//! not bring it back (IG-Q142's remedy).
//!
//! A send whose key file did not open is not one of the three. The core this
//! wallet builds against answers it with `WALLET_FILE_UNUSABLE` (`-29023`),
//! the same code as a file that is a link or another account's, so
//! [`crate::contract_error::wallet_message`] leaves that sentence as the
//! contract wrote it. IG-Q144 gives the send its own code, `TX_KEY_UNSTORED`;
//! the sentence moves there with the variant.

use std::num::NonZeroU64;

use shekyl_engine_core::engine::TxKeysState;
use shekyl_wallet_contract::error::TxKeysCause;

/// The file, as every sentence names it.
const THE_FILE: &str = "the transaction-key file (the .wallet.txkeys file beside the wallet file)";

/// How a positive count of payments is spoken. Zero is not a value: a file
/// that holds every key, or a missing file with nothing unprovable, has no
/// count to say, and a damaged file at zero says that it cannot be read.
struct SpokenPayments {
    /// "1 payment" or "3 payments", with no article.
    noun: String,
    /// "that payment" or "those payments".
    those: &'static str,
    /// "it" or "them": the payments the noun just named.
    them: &'static str,
    /// "the key" or "the keys".
    keys: &'static str,
}

impl SpokenPayments {
    /// `None` when `count` is zero, so a sentence cannot say "0 payments".
    fn from_count(count: u64) -> Option<Self> {
        let count = NonZeroU64::new(count)?;
        Some(if count.get() == 1 {
            Self {
                noun: "1 payment".to_owned(),
                those: "that payment",
                them: "it",
                keys: "the key",
            }
        } else {
            Self {
                noun: format!("{count} payments"),
                those: "those payments",
                them: "them",
                keys: "the keys",
            }
        })
    }
}

/// The Proofs page's line about the file, or `None` when there is nothing
/// to say: the file opens and holds the key of every payment the wallet
/// sent. A missing file at zero is the same silence. The file's name stays
/// inside the sentence, so no line capitalizes it on its own.
pub(crate) fn status_sentence(state: TxKeysState, unprovable: u64) -> Option<String> {
    let spoken = SpokenPayments::from_count(unprovable);
    match (state, spoken) {
        (TxKeysState::Present | TxKeysState::Missing, None) => None,
        (TxKeysState::Present, Some(spoken)) => Some(format!(
            "This wallet cannot prove {noun} it sent: {THE_FILE} holds no key for {them}. \
             A copy of that file made after {those} may hold {keys}.",
            noun = spoken.noun,
            them = spoken.them,
            those = spoken.those,
            keys = spoken.keys,
        )),
        // Missing is a wallet that has sent and has no file.
        (TxKeysState::Missing, Some(spoken)) => Some(format!(
            "This wallet cannot prove {noun} it sent: {THE_FILE} is not there. \
             Put back a copy of it made after {those}.",
            noun = spoken.noun,
            those = spoken.those,
        )),
        // A file that does not open stops sends whatever it holds.
        (TxKeysState::Damaged, None) => Some(format!(
            "This wallet cannot read {THE_FILE}, so it sends nothing until it can. \
             Put a copy of that file in its place."
        )),
        (TxKeysState::Damaged, Some(spoken)) => Some(format!(
            "This wallet cannot read {THE_FILE}, so it sends nothing until it can, and it \
             cannot prove {noun} it sent. Put a copy of that file made after {those} in its place.",
            noun = spoken.noun,
            those = spoken.those,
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

#[cfg(test)]
#[path = "tx_keys_words_tests.rs"]
mod tests;
