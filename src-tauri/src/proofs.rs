// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Payment proofs, reserve proofs, and the transaction-key file's status.
//!
//! The four proof methods, and `get_tx_keys_status` (the `tx_keys` member
//! of `get_wallet_info`). A proof that parses but does not check out is
//! `valid: false` — an answer, not an error. Framing failures, a missing
//! tx secret, and a syncing daemon are errors, mapped by
//! `shekyl-wallet-contract` so this wallet and the RPC server return the
//! same code. A transaction-key proof the file cannot back is said in this
//! wallet's words ([`crate::contract_error::wallet_message`]). Check is
//! wallet-less: it dials the daemon directly.
//!
//! A proof lives in a file ([`crate::proof_file`]): proving saves one and
//! answers with its path, checking asks for one. Neither answers with the
//! proof. An answer with no path, or no check, is a person who closed the
//! dialog.

use serde::Serialize;
use shekyl_address::{PaymentAddress, ShekylAddress};
use shekyl_engine_core::engine::proofs::{
    self, CheckedReserveProof, CheckedTxProof, GeneratedReserveProof, GeneratedTxProof, ProofKind,
};
use shekyl_engine_core::engine::TxKeysStatus;
use shekyl_engine_core::Network;
use shekyl_types::TxHash;
use shekyl_units::{AtomicUnits, AtomicUnitsString};
use shekyl_wallet_contract::error::WalletRpcError;
use shekyl_wallet_contract::wire_words::{ProofDirection, TxKeysStateWord};
use tauri::{State, WebviewWindow};

use crate::at_tip::Gated;
use crate::contract_error::{self, count_as_u64, open_engine, ContractError, TXID_FIELD};
use crate::engine_daemon;
use crate::engine_session::map_network;
use crate::proof_file;
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct TxProofOut {
    /// The file the proof was saved to; `None` when the dialog was closed.
    pub path: Option<String>,
    pub direction: String,
}

/// The transaction-key file's state for the Proofs page (`get_wallet_info`'s
/// `tx_keys`, IG-Q143), with the line the page shows.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct TxKeysOut {
    /// `present`, `missing` or `damaged`.
    pub state: &'static str,
    /// How many of the wallet's own payments have no key it can read.
    pub unprovable_count: u64,
    /// What the page says; `None` when the file holds every key.
    pub words: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ReserveProofOut {
    /// The file the proof was saved to; `None` when the dialog was closed.
    pub path: Option<String>,
    pub total: AtomicUnitsString,
    pub output_count: u64,
}

#[derive(Debug, Serialize)]
pub struct TxProofOutputOut {
    pub output_index: u64,
    pub amount: AtomicUnitsString,
}

/// `check_tx_proof`. Fields other than `valid` are present only when the
/// proof checks out.
#[derive(Debug, Serialize)]
pub struct TxCheckOut {
    pub valid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direction: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub received: Option<AtomicUnitsString>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outputs: Option<Vec<TxProofOutputOut>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_pool: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub confirmations: Option<u64>,
}

/// `check_reserve_proof`. The live reserve is `total - spent`.
#[derive(Debug, Serialize)]
pub struct ReserveCheckOut {
    pub valid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<AtomicUnitsString>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spent: Option<AtomicUnitsString>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_count: Option<u64>,
}

#[tauri::command]
pub async fn get_tx_proof(
    window: WebviewWindow,
    state: State<'_, AppState>,
    txid: String,
    address: String,
    message: Option<String>,
) -> Result<TxProofOut, ContractError> {
    let txid = contract_error::require_tx_hash(&txid, TXID_FIELD)?;
    let shared = open_engine(&state).await?;
    let decoded = proof_address(&address, shared.read().await.network())?;
    let gated = crate::at_tip::reached(shared)
        .await
        .map_err(ContractError::from_rpc)?;
    let message = message.as_deref().unwrap_or("");
    let generated = prove_tx(gated, txid, &decoded, message).await?;
    Ok(TxProofOut {
        path: saved(&window, ProofKind::Tx, generated.proof).await?,
        direction: ProofDirection::from(generated.direction)
            .as_str()
            .to_owned(),
    })
}

/// The transaction-key file's state, for the Proofs page: `None` while the
/// wallet is closing, when there is nothing to read it from.
#[tauri::command]
pub async fn get_tx_keys_status(
    state: State<'_, AppState>,
) -> Result<Option<TxKeysOut>, ContractError> {
    let shared = open_engine(&state).await?;
    let engine = shared.read().await;
    Ok(engine.tx_keys_status().await.ok().map(tx_keys_out))
}

fn tx_keys_out(status: TxKeysStatus) -> TxKeysOut {
    TxKeysOut {
        state: TxKeysStateWord::from(status.state).as_str(),
        unprovable_count: status.unprovable_count,
        words: crate::tx_keys_words::status_sentence(status.state, status.unprovable_count),
    }
}

/// Takes the gated wallet by value, so that every hold on it ends here. A
/// save dialog stays open as long as a person likes, and a close is refused
/// while anything holds the wallet, a clone of the engine included.
async fn prove_tx(
    gated: Gated,
    txid: TxHash,
    address: &ShekylAddress,
    message: &str,
) -> Result<GeneratedTxProof, ContractError> {
    let engine = gated.read().await.map_err(ContractError::from_rpc)?;
    engine
        .get_tx_proof(txid, address, message)
        .await
        .map_err(ContractError::from_engine)
}

#[tauri::command]
pub async fn get_reserve_proof(
    window: WebviewWindow,
    state: State<'_, AppState>,
    amount: Option<AtomicUnitsString>,
    message: Option<String>,
) -> Result<ReserveProofOut, ContractError> {
    let amount = amount.map(AtomicUnitsString::to_atomic_units);
    if amount == Some(AtomicUnits::ZERO) {
        return Err(ContractError::invalid("amount must be positive"));
    }
    let shared = open_engine(&state).await?;
    let gated = crate::at_tip::reached(shared)
        .await
        .map_err(ContractError::from_rpc)?;
    let generated = prove_reserve(gated, amount, message.as_deref().unwrap_or("")).await?;
    Ok(ReserveProofOut {
        path: saved(&window, ProofKind::Reserve, generated.proof).await?,
        total: generated.total.into(),
        output_count: count_as_u64(generated.output_count),
    })
}

/// Takes the gated wallet by value for the reason [`prove_tx`] does.
async fn prove_reserve(
    gated: Gated,
    amount: Option<AtomicUnits>,
    message: &str,
) -> Result<GeneratedReserveProof, ContractError> {
    let engine = gated.read().await.map_err(ContractError::from_rpc)?;
    engine
        .get_reserve_proof(amount, message)
        .await
        .map_err(ContractError::from_engine)
}

#[tauri::command]
pub async fn check_tx_proof(
    window: WebviewWindow,
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    txid: String,
    address: String,
    message: Option<String>,
) -> Result<Option<TxCheckOut>, ContractError> {
    let txid = contract_error::require_tx_hash(&txid, TXID_FIELD)?;
    let network = map_network(state.network().await);
    let decoded = proof_address(&address, network)?;
    let message = message.as_deref().unwrap_or("");
    proofs::check_proof_message(message).map_err(ContractError::from_engine)?;
    let Some(proof) = proof_file::open(&window, ProofKind::Tx).await? else {
        return Ok(None);
    };
    let daemon = proof_daemon(&state, &node, network).await?;
    let checked = proofs::check_tx_proof(&daemon, txid.to_bytes(), &decoded, message, &proof)
        .await
        .map_err(ContractError::from_engine)?;
    Ok(Some(project_tx_check(checked)))
}

#[tauri::command]
pub async fn check_reserve_proof(
    window: WebviewWindow,
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    address: String,
    message: Option<String>,
) -> Result<Option<ReserveCheckOut>, ContractError> {
    let network = map_network(state.network().await);
    let decoded = proof_address(&address, network)?;
    let message = message.as_deref().unwrap_or("");
    proofs::check_proof_message(message).map_err(ContractError::from_engine)?;
    let Some(proof) = proof_file::open(&window, ProofKind::Reserve).await? else {
        return Ok(None);
    };
    let daemon = proof_daemon(&state, &node, network).await?;
    let checked = proofs::check_reserve_proof(&daemon, &decoded, message, &proof)
        .await
        .map_err(ContractError::from_engine)?;
    Ok(Some(project_reserve_check(checked)))
}

/// Save a generated proof and say where, for the page to show.
async fn saved(
    window: &WebviewWindow,
    kind: ProofKind,
    proof: String,
) -> Result<Option<String>, ContractError> {
    let path = proof_file::save(window, kind, proof).await?;
    Ok(path.map(|path| path.display().to_string()))
}

fn project_tx_check(checked: CheckedTxProof) -> TxCheckOut {
    match checked {
        CheckedTxProof::Invalid => TxCheckOut {
            valid: false,
            direction: None,
            received: None,
            outputs: None,
            in_pool: None,
            confirmations: None,
        },
        CheckedTxProof::Valid {
            direction,
            received,
            outputs,
            in_pool,
            confirmations,
        } => TxCheckOut {
            valid: true,
            direction: Some(ProofDirection::from(direction).as_str().to_owned()),
            received: Some(received.into()),
            outputs: Some(
                outputs
                    .iter()
                    .map(|output| TxProofOutputOut {
                        output_index: output.output_index,
                        amount: output.amount.into(),
                    })
                    .collect(),
            ),
            in_pool: Some(in_pool),
            confirmations: Some(confirmations),
        },
    }
}

fn project_reserve_check(checked: CheckedReserveProof) -> ReserveCheckOut {
    match checked {
        CheckedReserveProof::Invalid => ReserveCheckOut {
            valid: false,
            total: None,
            spent: None,
            output_count: None,
        },
        CheckedReserveProof::Valid {
            total,
            spent,
            output_count,
        } => ReserveCheckOut {
            valid: true,
            total: Some(total.into()),
            spent: Some(spent.into()),
            output_count: Some(count_as_u64(output_count)),
        },
    }
}

/// Full hybrid address of the wallet's network. The display form can never
/// verify, so it is refused as its class rather than reported as a confusing
/// `valid: false`; every refusal says, by its class, what to do.
fn proof_address(value: &str, network: Network) -> Result<ShekylAddress, ContractError> {
    crate::validate::validate_address(value, network)
        .map(PaymentAddress::into_inner)
        .map_err(|err| ContractError::from_rpc_on(err, network))
}

async fn proof_daemon(
    state: &AppState,
    node: &std::sync::Arc<crate::daemon_manager::DaemonManager>,
    network: Network,
) -> Result<shekyl_engine_core::DaemonClient, ContractError> {
    let internal = |err| ContractError::from_rpc(WalletRpcError::InternalError(err));
    let node = engine_daemon::EngineNode::of(state, node).await;
    engine_daemon::make_daemon(&node, network)
        .await
        .map_err(internal)
}

#[cfg(test)]
mod tests {
    use super::*;
    use shekyl_units::AtomicUnits;

    /// The page reads the wire's state word and the line to show; a file
    /// that holds every key has no line. Red edit: give present/0 a line,
    /// or send the engine's variant name for the state.
    #[test]
    fn the_tx_keys_status_carries_the_wire_word_and_the_line() {
        use shekyl_engine_core::engine::TxKeysState;
        let held = tx_keys_out(TxKeysStatus {
            state: TxKeysState::Present,
            unprovable_count: 0,
        });
        assert_eq!(
            serde_json::to_value(&held).unwrap(),
            serde_json::json!({ "state": "present", "unprovable_count": 0, "words": null })
        );
        let damaged = tx_keys_out(TxKeysStatus {
            state: TxKeysState::Damaged,
            unprovable_count: 2,
        });
        assert_eq!(damaged.state, "damaged");
        assert_eq!(
            damaged.words,
            crate::tx_keys_words::status_sentence(TxKeysState::Damaged, 2)
        );
    }

    #[test]
    fn an_invalid_payment_proof_omits_the_success_fields() {
        let json = serde_json::to_value(project_tx_check(CheckedTxProof::Invalid)).unwrap();
        assert_eq!(json["valid"], false);
        assert!(json.get("received").is_none());
        assert!(json.get("outputs").is_none());
        assert!(json.get("confirmations").is_none());
    }

    #[test]
    fn a_valid_reserve_proof_carries_the_output_count() {
        let json = serde_json::to_value(project_reserve_check(CheckedReserveProof::Valid {
            total: AtomicUnits::from_raw(5),
            spent: AtomicUnits::from_raw(2),
            output_count: 3,
        }))
        .unwrap();
        assert_eq!(json["valid"], true);
        assert_eq!(json["output_count"], 3);
        assert_eq!(json["spent"], "2");
    }
}
