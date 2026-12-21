// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Asking for a stake: the terms first, then the stake on those terms
//! (shekyl-core `MARKET_STAKE_ENTRY.md` SL-D9, SL-D10).
//!
//! The wallet contract draws a quote's shards afresh on every call, so a
//! stake asked for by amount or by storage would hold other shards than the
//! ones the person was shown. [`stake`] therefore takes only what a quote
//! answered, its shards and its amount, and has no way to ask for a draw.
//!
//! Nothing here logs a request or a reply: each names the shards a bond
//! holds, or will (SL-D12).

use serde::Serialize;
use shekyl_engine_core::{ShardChoice, StakeFacade};
use shekyl_units::AtomicUnitsString;
use shekyl_wallet_contract::stake_request::{StakeChoiceParams, StakeQuoteResult};
use shekyl_wallet_contract::StakingRecordState;
use tauri::State;

use crate::at_tip::GatedError;
use crate::contract_error;
use crate::engine_session::StakeFault;
use crate::state::AppState;
use crate::validate;

/// The contract's `stake_quote`: what a stake on this choice would
/// commit to. Reads only.
///
/// No session lock is held: the quote reads the node, and no other command
/// should wait on the wallet for that.
#[tauri::command]
pub async fn stake_quote(
    state: State<'_, AppState>,
    choice: StakeChoiceParams,
) -> Result<StakeQuoteResult, GatedError> {
    let choice = choice.into_market().map_err(GatedError::from_rpc)?;
    let shared = contract_error::open_engine(&state)
        .await
        .map_err(GatedError::contract)?;
    let shared = crate::at_tip::reached(shared)
        .await
        .map_err(GatedError::from_rpc)?
        .checked()
        .await
        .map_err(GatedError::from_rpc)?;
    let quote = StakeFacade::stake_quote(shared, choice)
        .await
        .map_err(|refused| GatedError::from_rpc(refused.into()))?;
    Ok(quote.into())
}

/// The contract's `stake { shard, amount, password }`
/// (`SINGLE_STAKE_ENTRY.md` SV-Q1): fund a new persona with `amount`, plan
/// its bond on `shard` and send the funding. Both are a quote's own
/// ([`stake_quote`]). Posture is always `market`.
#[tauri::command]
pub async fn stake(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    shard: Vec<u64>,
    amount: AtomicUnitsString,
    password: String,
) -> Result<StakeOutcome, GatedError> {
    let amount = amount.to_atomic_units();
    validate::validate_amount(amount.to_raw())?;
    validate::validate_password(&password)?;
    let choice = ShardChoice::Named {
        shard_ids: shard,
        amount: Some(amount),
    };
    let mut eng = crate::at_tip::open_at_tip(&state).await?.checked().await?;
    let staked = eng.stake(&password, choice).await;
    // A stake whose reopen could not open the wallet again leaves none
    // open; the flags then say so, under the same guard.
    crate::lifecycle::publish_if_closed(&state, &node, &eng).await;
    // The session returns the engine's outcome and its own fault. This
    // command is the one place those become the wire reply.
    staked.map(StakeOutcome::from).map_err(GatedError::from)
}

impl From<StakeFault> for GatedError {
    fn from(fault: StakeFault) -> Self {
        match fault {
            StakeFault::Local(text) => text.into(),
            StakeFault::Refused(err) => Self::from_rpc(err.into()),
        }
    }
}

/// The contract's `StakeResult`: the funding was sent and the bond is
/// planned; its post is sent at its due block.
#[derive(Clone, Serialize)]
pub struct StakeOutcome {
    pub slot: u32,
    /// The funding send's transaction id, hex.
    pub funding_tx: String,
    /// The shards the bond will hold, ascending.
    pub shard: Vec<u64>,
    pub state: &'static str,
}

/// Leaves the shards out: nothing that names a bond's shard set is logged
/// (SL-D12).
impl std::fmt::Debug for StakeOutcome {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StakeOutcome")
            .field("slot", &self.slot)
            .field("funding_tx", &self.funding_tx)
            .field("state", &self.state)
            .finish_non_exhaustive()
    }
}

impl From<shekyl_engine_core::StakeOutcome> for StakeOutcome {
    fn from(o: shekyl_engine_core::StakeOutcome) -> Self {
        Self {
            slot: o.p_slot,
            funding_tx: o.funding_tx.to_string(),
            shard: o.shard_ids,
            state: StakingRecordState::Pending.as_str(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use shekyl_engine_core::{NothingToBond, StakeError};
    use shekyl_types::BlockHeight;

    /// A refusal keeps the contract's code and data, which the page reads to
    /// say what to wait for, and how much more is needed. A session check
    /// stays a sentence. Red edit: map `StakeFault::Refused` through the
    /// sentence only, as this command did.
    #[test]
    fn a_refused_stake_keeps_its_code_and_its_data() {
        let nothing = GatedError::from(StakeFault::Refused(StakeError::NothingToBond(
            NothingToBond::NoneFinal {
                final_at: BlockHeight::from_raw(1_588),
            },
        )));
        assert_eq!(nothing.code, Some("STAKE_NOTHING_TO_BOND"));
        assert_eq!(
            nothing.data,
            Some(serde_json::json!({ "cause": "unfinal", "height": 1_588 }))
        );

        let short = GatedError::from(StakeFault::Refused(StakeError::AmountCannotBond {
            amount: 300,
            required: 1_000,
        }));
        let local = GatedError::from(StakeFault::Local("incorrect password".to_owned()));
        assert_eq!(local.code, None);
        assert_eq!(local.message, "incorrect password");
        assert!(local.data.is_none());
        assert_eq!(short.code, Some("STAKE_AMOUNT_CANNOT_BOND"));
        assert_eq!(
            short.data,
            Some(serde_json::json!({ "required": "1000", "shortfall": "700" }))
        );
    }

    /// A choice that names nothing, or two things, is refused as the wallet
    /// RPC refuses it. Red edit: prefer one field over the other.
    #[test]
    fn a_choice_is_read_by_the_contracts_rule() {
        for wrong in [
            serde_json::json!({}),
            serde_json::json!({ "archival_size": 9, "amount": "7" }),
        ] {
            let choice: StakeChoiceParams = serde_json::from_value(wrong).expect("it parses");
            let refused = GatedError::from_rpc(choice.into_market().expect_err("refused"));
            assert_eq!(refused.code, Some("INVALID_PARAMS"));
        }
    }

    /// The page's tests read the same file, so a name the contract changes
    /// fails here and cannot pass there alone. Red edit: rename a field or a
    /// cause in the file.
    #[test]
    fn the_pages_sample_replies_are_the_contracts() {
        let wire: serde_json::Value =
            serde_json::from_str(include_str!("../../src/test/stakeWire.json")).expect("it parses");

        let quote: StakeQuoteResult =
            serde_json::from_value(wire["quote"].clone()).expect("the contract's quote");
        assert_eq!(
            serde_json::to_value(&quote).expect("it serializes"),
            wire["quote"]
        );

        let choices = wire["choices"].as_array().expect("a list");
        assert_eq!(choices.len(), 3);
        for choice in choices {
            let read: StakeChoiceParams =
                serde_json::from_value(choice.clone()).expect("it parses");
            assert!(read.into_market().is_ok(), "{choice}");
        }

        let nothing = &wire["nothing_to_bond"];
        for (why, sample) in [
            (NothingToBond::NoneClosed, &nothing["open"]),
            (
                NothingToBond::NoneFinal {
                    final_at: BlockHeight::from_raw(1_030),
                },
                &nothing["unfinal"],
            ),
            (
                NothingToBond::NonePriced {
                    admissible_at: BlockHeight::from_raw(20_000),
                },
                &nothing["unpriced"],
            ),
        ] {
            let refused = GatedError::from(StakeFault::Refused(StakeError::NothingToBond(why)));
            assert_eq!(refused.data.as_ref(), Some(sample));
        }
    }

    /// The shards a stake will hold reach the page and never a log line.
    /// Red edit: derive `Debug`.
    #[test]
    fn a_stakes_shards_reach_the_page_and_not_its_debug() {
        let outcome = StakeOutcome {
            slot: 0,
            funding_tx: "ab".repeat(32),
            shard: vec![70_707, 80_808],
            state: StakingRecordState::Pending.as_str(),
        };
        let wire = serde_json::to_value(&outcome).expect("it serializes");
        assert_eq!(wire["shard"], serde_json::json!([70_707, 80_808]));
        for printed in [format!("{outcome:?}"), format!("{outcome:#?}")] {
            assert!(
                !printed.contains("70707") && !printed.contains("80808"),
                "{printed}"
            );
        }
    }
}
