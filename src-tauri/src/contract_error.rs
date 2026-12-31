// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The desktop wallet's view of a contract error.
//!
//! Every contract command returns this one shape: the contract's code name
//! and the sentence [`shekyl_wallet_contract::error::WalletRpcError`] already
//! chose. Surfaces do not keep a second map. The wallet speaks for itself
//! where the contract names a class and the person needs a next step:
//! [`wallet_message`] words two transaction-key refusals
//! ([`crate::tx_keys_words`]), and [`address_sentence`] says what the person
//! holding a refused address should do. An address is refused only by a
//! command that reads one, and each of those knows the wallet's network, so
//! it words the refusal with [`ContractError::from_rpc_on`]; the
//! wrong-network sentence names it.

use serde::Serialize;
use shekyl_address::{AddressClass, Network};
use shekyl_engine_file::FamilyFile;
use shekyl_types::TxHash;
use shekyl_wallet_contract::canonical_hex::{self, HEX32_BYTES};
use shekyl_wallet_contract::error::{WalletRpcError, WalletRpcErrorCode};

use crate::engine_session::SharedEngine;
use crate::send;
use crate::state::AppState;

/// A contract failure, as the page reads it (`code` + `message`, and the
/// contract's `data` when the code carries any: `WALLET_BEHIND`'s
/// `blocks_behind`, for one).
#[derive(Debug, Serialize)]
pub struct ContractError {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
}

/// A network as the wallet names it to a person: where the wallet is
/// ("the test network"), and what an address of it is ("a test-network
/// address").
const fn network_words(network: Network) -> (&'static str, &'static str) {
    match network {
        Network::Mainnet => ("the main network", "a main-network address"),
        Network::Testnet => ("the test network", "a test-network address"),
        Network::Stagenet => ("the stage network", "a stage-network address"),
        Network::Regtest => (
            "the regression-test network",
            "a regression-test-network address",
        ),
    }
}

/// What the wallet on `wallet` says when it refuses an address, by the class
/// core gives the refusal (`AddressError::class`). The match names every
/// class with no catch-all, so a class core adds has no words until it is
/// given some here.
pub(crate) fn address_sentence(class: AddressClass, wallet: Network) -> String {
    match class {
        AddressClass::EarlierVersion => {
            "This address is from an earlier version of Shekyl. Ask the person you are paying for a current address.".into()
        }
        AddressClass::WrongNetwork => {
            let (on, address) = network_words(wallet);
            format!("This address is for another Shekyl network. This wallet is on {on}: ask the person you are paying for {address}.")
        }
        AddressClass::Damaged => {
            "This address has a mistake in it or is cut short. Copy it again from the person you are paying.".into()
        }
        AddressClass::Spliced => {
            "The parts of this address do not belong together, and someone may have changed it. Do not pay it. Get the address again from the person you are paying, another way if you can.".into()
        }
        AddressClass::DisplayOnly => {
            "This is the short form of an address, which names a wallet but cannot be paid. Ask the person you are paying for their full address.".into()
        }
        AddressClass::NewerVersion => {
            "This address is from a newer version of Shekyl. Update this wallet to pay it.".into()
        }
        AddressClass::Uppercase => {
            "This address is written in capital letters, and a Shekyl address is always in small letters. Copy it again from the person you are paying.".into()
        }
        AddressClass::NotShekyl => {
            "This is not a Shekyl address. Check that you copied the right one.".into()
        }
    }
}

/// The sentence the page shows for `err`.
///
/// Two refusals are this wallet's ([`crate::tx_keys_words`]): a proof the
/// transaction-key file cannot back, and a transaction-key file in the way
/// of a create. Every other refusal is the contract's sentence.
/// `WALLET_FILE_UNUSABLE` stays there on purpose: a send whose key file did
/// not open shares that code, on the core this wallet builds against, with
/// a file that is a link or another account's. Wording the code would give
/// both causes one sentence. IG-Q144 moves the send to `TX_KEY_UNSTORED`.
pub(crate) fn wallet_message(err: &WalletRpcError) -> String {
    match err {
        WalletRpcError::ProofTxKeysUnavailable { cause } => {
            crate::tx_keys_words::proof_refusal_sentence(*cause)
        }
        WalletRpcError::WalletFileExists {
            file: FamilyFile::TxKeys,
        } => crate::tx_keys_words::TX_KEYS_FILE_IN_THE_WAY.to_owned(),
        // `WALLET_FILE_UNUSABLE`, for `tx-keys` and every other file, is
        // the contract's sentence. See the comment above.
        other => other.message(),
    }
}

/// The sentence the page shows for `err` on a wallet on `wallet`: the
/// wallet's own for a refused address, [`wallet_message`] for everything
/// else.
pub(crate) fn contract_message_on(err: &WalletRpcError, wallet: Network) -> String {
    match err {
        WalletRpcError::Address { class } => address_sentence(*class, wallet),
        other => wallet_message(other),
    }
}

impl ContractError {
    pub(crate) fn from_rpc(err: WalletRpcError) -> Self {
        Self {
            code: err.code().name(),
            message: wallet_message(&err),
            data: err.data(),
        }
    }

    /// [`Self::from_rpc`] for a command that reads an address: a refused
    /// address is said in the wallet's words, for the wallet's network.
    pub(crate) fn from_rpc_on(err: WalletRpcError, wallet: Network) -> Self {
        Self {
            code: err.code().name(),
            message: contract_message_on(&err, wallet),
            data: err.data(),
        }
    }

    pub(crate) fn from_engine(err: impl Into<WalletRpcError>) -> Self {
        Self::from_rpc(err.into())
    }

    pub(crate) fn closed() -> Self {
        Self::from_rpc(WalletRpcError::WalletClosed)
    }

    /// `code` with a sentence of this wallet's own, where the contract's
    /// says less than the wallet knows.
    pub(crate) fn said(code: WalletRpcErrorCode, message: String) -> Self {
        Self {
            code: code.name(),
            message,
            data: None,
        }
    }

    pub(crate) fn invalid(message: impl Into<String>) -> Self {
        Self::from_rpc(WalletRpcError::InvalidParams(message.into()))
    }
}

/// The open engine, or [`ContractError::closed`].
pub(crate) async fn open_engine(state: &AppState) -> Result<SharedEngine, ContractError> {
    send::shared_engine(state)
        .await
        .map_err(|_| ContractError::closed())
}

/// A producer count onto this edge.
///
/// The engine counts in `u64` or `usize`. A count that does not fit is
/// reported as [`u64::MAX`] rather than truncated with `as`.
pub(crate) fn count_as_u64(count: impl TryInto<u64>) -> u64 {
    count.try_into().unwrap_or(u64::MAX)
}

/// Fold a pasted id into the spelling the contract grammar accepts.
///
/// History emits lowercase hex and no surrounding space. A person pastes
/// the case their tool showed, often with a trailing newline. The grammar
/// stays that one spelling; this edge is where a paste becomes it.
pub(crate) fn canonicalize_pasted_id(value: &str) -> String {
    value.trim().to_ascii_lowercase()
}

/// A canonical tx hash, or invalid params naming `field`.
///
/// Case and surrounding space are folded first. A character the grammar
/// rejects is still invalid, and the sentence still names the canonical
/// spelling.
pub(crate) fn require_tx_hash(value: &str, field: &str) -> Result<TxHash, ContractError> {
    let pasted = canonicalize_pasted_id(value);
    canonical_hex::parse_lowercase_hex32(&pasted)
        .map(TxHash::from_bytes)
        .ok_or_else(|| ContractError::invalid(canonical_hex::invalid_hex32_message(field)))
}

/// Proofs name the field `txid`. Notes and abandon name it `tx_hash`.
pub(crate) const TXID_FIELD: &str = "txid";
pub(crate) const TX_HASH_FIELD: &str = "tx_hash";

const _: () = assert!(HEX32_BYTES == 32);

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> String {
        "ab".repeat(HEX32_BYTES)
    }

    /// A proof the transaction-key file cannot back, and a file of that
    /// kind in a create's way, are said in the wallet's words; the contract
    /// code and data stay the contract's. Red edit: drop either arm of
    /// `wallet_message`.
    #[test]
    fn the_transaction_key_file_s_refusals_are_the_wallet_s_words() {
        use shekyl_wallet_contract::error::TxKeysCause;
        let refused = ContractError::from_rpc(WalletRpcError::ProofTxKeysUnavailable {
            cause: TxKeysCause::Unrecorded,
        });
        assert_eq!(refused.code, "PROOF_TX_KEYS_UNAVAILABLE");
        assert_eq!(
            refused.message,
            crate::tx_keys_words::proof_refusal_sentence(TxKeysCause::Unrecorded)
        );
        assert_eq!(
            refused.data,
            Some(serde_json::json!({ "cause": "unrecorded" }))
        );

        let in_the_way = WalletRpcError::WalletFileExists {
            file: FamilyFile::TxKeys,
        };
        assert_eq!(
            wallet_message(&in_the_way),
            crate::tx_keys_words::TX_KEYS_FILE_IN_THE_WAY
        );
        // Another file in the way keeps the contract's sentence.
        let wallet_file = WalletRpcError::WalletFileExists {
            file: FamilyFile::Wallet,
        };
        assert_eq!(wallet_message(&wallet_file), wallet_file.message());
    }

    /// A send whose key file did not open, and a transaction-key file this
    /// account cannot make private, share `WALLET_FILE_UNUSABLE` on the core
    /// this wallet builds against. Both keep the contract's sentence. Red
    /// edit: word `WalletFileUnusable` for `FamilyFile::TxKeys`.
    #[test]
    fn an_unusable_transaction_key_file_keeps_the_contract_sentence() {
        let unusable = WalletRpcError::WalletFileUnusable {
            file: FamilyFile::TxKeys,
        };
        assert_eq!(wallet_message(&unusable), unusable.message());
    }

    #[test]
    fn a_pasted_hash_folds_case_and_surrounding_space() {
        let canonical = sample();
        let pasted = format!("  {}\n", canonical.to_ascii_uppercase());
        let parsed = require_tx_hash(&pasted, TX_HASH_FIELD).expect("folded paste");
        assert_eq!(parsed.to_string(), canonical);
    }

    #[test]
    fn a_non_hex_paste_is_still_invalid_params() {
        let mut bad = sample();
        bad.replace_range(0..1, "g");
        let err = require_tx_hash(&bad, TXID_FIELD).expect_err("not hex");
        assert_eq!(err.code, "INVALID_PARAMS");
        assert_eq!(
            err.message,
            "invalid params: txid must be 64 lowercase hex characters"
        );
    }

    /// Every address class has its own sentence on every network, and a
    /// refused address carries the contract's code for its class with that
    /// sentence. The wrong-network sentence names the wallet's network.
    /// Red edits: two classes sharing words, `from_rpc_on` keeping the
    /// contract's "address refused: ..." message, or a network left unnamed.
    #[test]
    fn each_address_class_has_its_own_sentence_under_its_own_code() {
        for wallet in Network::ALL {
            let mut said = std::collections::BTreeSet::new();
            let mut codes = std::collections::BTreeSet::new();
            for class in AddressClass::ALL {
                let sentence = address_sentence(class, wallet);
                assert!(sentence.ends_with('.'), "{class:?}");
                assert!(said.insert(sentence.clone()), "{class:?} shares its words");
                let err = ContractError::from_rpc_on(WalletRpcError::Address { class }, wallet);
                assert_eq!(err.message, sentence, "{class:?}");
                assert_eq!(
                    err.code,
                    WalletRpcError::Address { class }.code().name(),
                    "{class:?}"
                );
                assert!(codes.insert(err.code), "{class:?} shares its code");
            }
            let (on, address) = network_words(wallet);
            let wrong = address_sentence(AddressClass::WrongNetwork, wallet);
            assert!(wrong.contains(on) && wrong.contains(address), "{wrong}");
        }
        assert!(
            address_sentence(AddressClass::WrongNetwork, Network::Testnet)
                .contains("This wallet is on the test network")
        );
    }
}
