// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Staking money movement.
//!
//! A persona's one drain is the automatic one at its exit
//! (`MARKET_STAKE_ENTRY.md` SL-D13), so nothing here times one.
//! `unstake` returns [`UnstakeReceipt`]: `STOPPED` when the stake was serving
//! (its exit is sent later, on its own), or `WITHDRAWN` when the stake was
//! still a plan and nothing was sent (`SINGLE_STAKE_ENTRY.md` SV-Q5).
//! `collect_unstaked` is a different fact — a pass, swept or queued, carries
//! its amounts, and an empty pool carries none. Staking itself is the one
//! `stake` command (SV-Q1, `commands.rs`).

use serde::Serialize;
use shekyl_engine_core::{CollectOutcome, StakeFacade, SweepPass, UnstakeOutcome};
use shekyl_units::AtomicUnitsString;
use tauri::State;

use crate::contract_error::{open_engine, ContractError};
use crate::state::AppState;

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

/// One pass of `collect_unstaked`. It cannot omit either half of the
/// completion fact.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct CollectPass {
    pub tx_hash: String,
    pub swept: AtomicUnitsString,
    pub remainder: AtomicUnitsString,
    pub another_pool_remains: bool,
}

impl From<SweepPass> for CollectPass {
    fn from(pass: SweepPass) -> Self {
        Self {
            tx_hash: pass.tx_hash.to_string(),
            swept: pass.swept.into(),
            remainder: pass.remainder.into(),
            another_pool_remains: pass.another_pool_remains,
        }
    }
}

/// `collect_unstaked`. An empty pool cannot invent amounts.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CollectReceipt {
    Swept(CollectPass),
    /// The node has the pass and has not judged it yet. Never shown as sent.
    Queued(CollectPass),
    NothingLeft,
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
    Ok(collect_receipt(outcome))
}

fn collect_receipt(outcome: CollectOutcome) -> CollectReceipt {
    match outcome {
        CollectOutcome::Swept(pass) => CollectReceipt::Swept(pass.into()),
        CollectOutcome::Queued(pass) => CollectReceipt::Queued(pass.into()),
        CollectOutcome::NothingLeft => CollectReceipt::NothingLeft,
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
    use shekyl_types::TxHash;
    use shekyl_units::AtomicUnits;

    const HASH: TxHash = TxHash::from_bytes([0x11; 32]);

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
        let json = serde_json::to_value(collect_receipt(CollectOutcome::NothingLeft)).unwrap();
        assert_eq!(json, serde_json::json!({ "status": "NOTHING_LEFT" }));
    }

    /// A pass carries both completion facts whether the node took it or only
    /// queued it, and the status tells the two apart. Red edit: map the
    /// engine's `Queued` pass to `Swept`.
    #[test]
    fn a_collect_pass_carries_both_completion_facts_swept_or_queued() {
        let pass = SweepPass {
            tx_hash: HASH,
            swept: AtomicUnits::from_raw(9),
            remainder: AtomicUnits::ZERO,
            another_pool_remains: true,
        };
        for (outcome, status) in [
            (CollectOutcome::Swept(pass), "SWEPT"),
            (CollectOutcome::Queued(pass), "QUEUED"),
        ] {
            let json = serde_json::to_value(collect_receipt(outcome)).unwrap();
            assert_eq!(
                json,
                serde_json::json!({
                    "status": status,
                    "tx_hash": HASH.to_string(),
                    "swept": "9",
                    "remainder": "0",
                    "another_pool_remains": true,
                })
            );
        }
    }
}
