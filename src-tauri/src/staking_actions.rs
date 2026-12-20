// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Staking money movement.
//!
//! `drain` seals before it broadcasts and returns [`SealedReceipt`]:
//! `BROADCAST`, or `ALREADY_IN_CHAIN` with the height the daemon claimed.
//! `unstake` returns [`UnstakeReceipt`]: `STOPPED` when the stake was serving
//! (its exit is sent later, on its own), or `WITHDRAWN` when the stake was
//! still a plan and nothing was sent (`SINGLE_STAKE_ENTRY.md` SV-Q5).
//! `collect_unstaked` is a different fact — a swept pass carries its
//! amounts, and an empty pool carries none. Staking itself is the one
//! `stake` command (SV-Q1, `commands.rs`).

use serde::Serialize;
use shekyl_engine_core::{CollectOutcome, DrainOutcome, StakeFacade, UnstakeOutcome};
use shekyl_types::TxHash;
use shekyl_units::AtomicUnitsString;
use tauri::State;

use crate::contract_error::{open_engine, ContractError};
use crate::state::AppState;

/// Dispatch verdict of a drain.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DispatchVerdict {
    Broadcast,
    AlreadyInChain,
}

/// Receipt for `drain`.
///
/// `confirmed_height` is present only for [`DispatchVerdict::AlreadyInChain`].
/// `unstake` sends nothing itself, so it returns [`UnstakeReceipt`].
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct SealedReceipt {
    pub tx_hash: String,
    pub verdict: DispatchVerdict,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub confirmed_height: Option<u64>,
}

/// `unstake` (`SINGLE_STAKE_ENTRY.md` SV-Q5), tagged on `verdict` like the
/// wallet RPC's `UnstakeResult`. Neither arm carries a transaction:
/// `unstake` sends none.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "verdict", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum UnstakeReceipt {
    /// The stake was stopped and is not served again. Its exit is sent on
    /// its own once its cooldown ends; `collect_unstaked` then returns the
    /// collateral. `onion_down` is whether its onion was seen taken down
    /// before the reply.
    Stopped { onion_down: bool },
    /// The stake was still a plan and was withdrawn. Nothing was sent; its
    /// funds return to this wallet.
    Withdrawn,
}

/// `collect_unstaked`. A swept pass cannot omit either half of the
/// completion fact, and an empty pool cannot invent amounts.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CollectReceipt {
    Swept {
        tx_hash: String,
        swept: AtomicUnitsString,
        remainder: AtomicUnitsString,
        another_pool_remains: bool,
    },
    NothingLeft,
}

#[tauri::command]
pub async fn drain(
    state: State<'_, AppState>,
    amount: AtomicUnitsString,
) -> Result<SealedReceipt, ContractError> {
    let payment = amount.to_atomic_units();
    if payment.is_zero() {
        return Err(ContractError::invalid(
            "the amount must be greater than zero",
        ));
    }
    let shared = crate::at_tip::reached(open_engine(&state).await?)
        .await
        .map_err(ContractError::from_rpc)?
        .checked()
        .await
        .map_err(ContractError::from_rpc)?;
    let outcome = StakeFacade::drain_to_principal(shared, payment)
        .await
        .map_err(ContractError::from_engine)?;
    Ok(seal_drain(outcome))
}

#[tauri::command]
pub async fn unstake(state: State<'_, AppState>) -> Result<UnstakeReceipt, ContractError> {
    // Core signs the unstake from the client the wallet opened with, a
    // clone of "this computer"'s one connection: a peer check latched since
    // refuses its first call without a dial (`-29213`), and the withdraw of
    // a planned stake, which calls nothing, goes ahead (Rick, 2026-12-10).
    let shared = crate::at_tip::reached(open_engine(&state).await?)
        .await
        .map_err(ContractError::from_rpc)?
        .checked()
        .await
        .map_err(ContractError::from_rpc)?;
    let outcome = StakeFacade::unstake(shared)
        .await
        .map_err(ContractError::from_engine)?;
    Ok(seal_unstake(outcome))
}

#[tauri::command]
pub async fn collect_unstaked(state: State<'_, AppState>) -> Result<CollectReceipt, ContractError> {
    let shared = crate::at_tip::reached(open_engine(&state).await?)
        .await
        .map_err(ContractError::from_rpc)?
        .checked()
        .await
        .map_err(ContractError::from_rpc)?;
    let outcome = StakeFacade::collect_unstaked(shared)
        .await
        .map_err(ContractError::from_engine)?;
    Ok(match outcome {
        CollectOutcome::Swept {
            tx_hash,
            swept,
            remainder,
            another_pool_remains,
        } => CollectReceipt::Swept {
            tx_hash: tx_hash.to_string(),
            swept: swept.into(),
            remainder: remainder.into(),
            another_pool_remains,
        },
        CollectOutcome::NothingLeft => CollectReceipt::NothingLeft,
    })
}

fn seal(tx_hash: TxHash, confirmed_height: Option<u64>) -> SealedReceipt {
    SealedReceipt {
        tx_hash: tx_hash.to_string(),
        verdict: match confirmed_height {
            Some(_) => DispatchVerdict::AlreadyInChain,
            None => DispatchVerdict::Broadcast,
        },
        confirmed_height,
    }
}

fn seal_drain(outcome: DrainOutcome) -> SealedReceipt {
    match outcome {
        DrainOutcome::Broadcast { tx_hash } => seal(tx_hash, None),
        DrainOutcome::AlreadyInChain { tx_hash, height } => seal(tx_hash, Some(height)),
    }
}

fn seal_unstake(outcome: UnstakeOutcome) -> UnstakeReceipt {
    match outcome {
        UnstakeOutcome::Stopped { onion_down } => UnstakeReceipt::Stopped { onion_down },
        UnstakeOutcome::Withdrawn => UnstakeReceipt::Withdrawn,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use shekyl_units::AtomicUnits;

    #[test]
    fn a_broadcast_receipt_omits_the_height() {
        let json = serde_json::to_value(seal(TxHash::from_bytes([0x11; 32]), None)).unwrap();
        assert_eq!(json["verdict"], "BROADCAST");
        assert!(json.get("confirmed_height").is_none());
    }

    #[test]
    fn a_withdrawn_stake_receipt_carries_no_transaction() {
        let json = serde_json::to_value(seal_unstake(UnstakeOutcome::Withdrawn)).unwrap();
        assert_eq!(json, serde_json::json!({ "verdict": "WITHDRAWN" }));
        assert!(json.get("tx_hash").is_none());
    }

    #[test]
    fn a_stopped_stake_receipt_carries_the_onion_and_no_transaction() {
        let json = serde_json::to_value(seal_unstake(UnstakeOutcome::Stopped { onion_down: true }))
            .unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "verdict": "STOPPED", "onion_down": true })
        );
        assert!(json.get("tx_hash").is_none());
    }

    #[test]
    fn an_already_in_chain_receipt_carries_the_height() {
        let json = serde_json::to_value(seal(TxHash::from_bytes([0x11; 32]), Some(42))).unwrap();
        assert_eq!(json["verdict"], "ALREADY_IN_CHAIN");
        assert_eq!(json["confirmed_height"], 42);
    }

    /// The page shows this sentence as a wait and finds the refusal by this
    /// code. Red edit: change the code or the sentence, or stop passing the
    /// sentence through to the page.
    #[test]
    fn a_collect_before_the_last_claims_keeps_the_contract_sentence() {
        let refused =
            ContractError::from_engine(shekyl_engine_core::CollectUnstakedError::ClaimsOwed);
        assert_eq!(refused.code, "COLLECT_CLAIMS_OWED");
        assert_eq!(
            refused.message,
            "the last rewards are still being claimed — the wallet returns them \
             with the collateral once they confirm"
        );
    }

    #[test]
    fn collect_nothing_left_has_no_amounts() {
        let json = serde_json::to_value(CollectReceipt::NothingLeft).unwrap();
        assert_eq!(json, serde_json::json!({ "status": "NOTHING_LEFT" }));
    }

    #[test]
    fn collect_swept_requires_both_completion_facts() {
        let json = serde_json::to_value(CollectReceipt::Swept {
            tx_hash: "ab".repeat(32),
            swept: AtomicUnits::from_raw(9).into(),
            remainder: AtomicUnits::ZERO.into(),
            another_pool_remains: true,
        })
        .unwrap();
        assert_eq!(json["status"], "SWEPT");
        assert_eq!(json["remainder"], "0");
        assert_eq!(json["another_pool_remains"], true);
        assert!(json.get("kind").is_none());
    }
}
