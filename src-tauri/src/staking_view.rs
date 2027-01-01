// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! WI-RPC-1 staking read projection for the GUI (GUI-PR3b).
//!
//! Single serializable DTO for the Tauri wire — the one projection of core
//! [`StakingReadView`]. Lives here (not inside [`crate::engine_session`]) so
//! the session stays a thin shell and so there is no second identity hop
//! through `commands.rs`. Same ownership pattern as [`crate::transfer_history`].
//!
//! The three balance legs stay distinct: confirmed bond principal, pending
//! (in-flight post) principal, and received-unspent rewards. Each of those
//! amounts, and each staked output's amount, is
//! [`AtomicUnitsString`] (a decimal string). Heights, slots, and
//! gindexes stay raw integers. `in_flight` and `outcomes` take their
//! keywords from `shekyl-wallet-contract`, the owner `staking_info` reads
//! them from too (WR-Q1, WR-Q2); the sentences
//! come from the engine, and nothing here names a staking identity.
//! A corrupt or version-mismatched seal is an `Err(String)` from the
//! session method, never an empty view.

use serde::Serialize;
use shekyl_engine_core::{InFlightRecord, ReportedOutcome, StakedOutput, StakingReadView};
use shekyl_units::AtomicUnitsString;
use shekyl_wallet_contract::{
    StakingOutcome, StakingOutcomeFunds, StakingRecordKind, StakingRecordState,
};

/// Wire projection of core [`StakingReadView`] (WI-RPC-1; GUI-PR3b).
///
/// No `Clone`: no caller needs a second copy (rule 21).
#[derive(Debug, Serialize)]
pub struct StakingView {
    pub staking_enabled: bool,
    /// Bond principal locked under confirmed live bonds (atomic units).
    pub bonded_principal_confirmed: AtomicUnitsString,
    /// Bond principal committed by in-flight (sealed, unconfirmed) posts.
    pub bonded_principal_pending: AtomicUnitsString,
    /// Emission-reward money received and still unspent in `P`-owned outputs.
    pub rewards_received_unspent: AtomicUnitsString,
    /// Unspent `P`-owned funding outputs, in scan order.
    pub staked_outputs: Vec<StakedOutputView>,
    /// P-scan sealed frontier height (`None`: never scanned as `P`).
    pub pscan_synced_height: Option<u64>,
    /// The bond watch adopted a staked slot **this session**, and that slot
    /// cannot become operational until the wallet is reopened: staking
    /// operations against it fail until then. Carried to the frontend
    /// rather than dropped here, because a wallet that shows staker-hood it
    /// cannot act on is the failure this flag exists to prevent (rule 82).
    pub recovery_pending_reopen: bool,
    /// Every staking record still outstanding (WR-Q1). Empty means none.
    pub in_flight: Vec<InFlightView>,
    /// The last ending of each kind of staking action (WR-Q2). Empty means none.
    pub outcomes: Vec<StakingOutcomeView>,
}

/// One outstanding staking record. `kind` and `state` are open strings:
/// `stake` / `claim` / `drain` / `exit`, and `gathering` / `ready` /
/// `pending` / `dispatched` / `refused` / `confirming` / `expired` / `held`.
/// An unknown value is shown as itself.
/// Its `Debug` redacts `reserved`, as core's `InFlightRecord` does.
#[derive(PartialEq, Eq, Serialize)]
pub struct InFlightView {
    pub kind: String,
    pub state: String,
    /// Tip height it was first offered to the node at. `None` when it never
    /// was.
    pub dispatched_at_height: Option<u64>,
    /// Times it was offered to the node, the first included. `0` when never.
    pub attempts: u32,
    /// For `refused`, `confirming` and `expired`, the block after which the
    /// transaction can no longer be mined. `None` in the other states.
    pub funds_return_at: Option<u64>,
    /// The engine's user sentence, when this state has one.
    pub reason: Option<String>,
    /// What the record still holds (WR-Q6): the unspent amounts of its
    /// reserved inputs, `"0"` when it holds nothing (a zero-fee reward
    /// claim). `None` before the staking scan has run, when what it holds
    /// cannot be read.
    pub reserved: Option<AtomicUnitsString>,
}

impl std::fmt::Debug for InFlightView {
    /// Redacts `reserved`: the amount ties a persona's funding to its
    /// staking work, and core redacts the same field
    /// (`shekyl_engine_core::InFlightRecord`). It reaches the page only
    /// through the wire serialization, never through a log or a panic.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InFlightView")
            .field("kind", &self.kind)
            .field("state", &self.state)
            .field("dispatched_at_height", &self.dispatched_at_height)
            .field("attempts", &self.attempts)
            .field("funds_return_at", &self.funds_return_at)
            .field("reason", &self.reason)
            .field("reserved", &"<redacted>")
            .finish()
    }
}

/// How one kind of staking action last ended (WR-Q2). `outcome` is an open
/// string: `rejected`, `expired`, `ended-unconfirmed`, `spent-elsewhere`,
/// `withdrawn`, `unbondable`, `waited-out`, `unfunded`, `cancelled`,
/// `unheld`, or `balance-short`.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct StakingOutcomeView {
    pub kind: String,
    pub outcome: String,
    /// The engine's user sentence. Never an enum name.
    pub reason: String,
    /// Tip height when the ending was written.
    pub at_height: u64,
    /// `returned`, or `none-held` when the record held no funds.
    pub funds: String,
}

/// One unspent staked (`P`-owned) funding output on the wire.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct StakedOutputView {
    pub gindex: u64,
    /// Recovered cleartext amount, atomic units.
    pub amount: AtomicUnitsString,
    /// Owning persona's slot ordinal.
    pub p_slot: u32,
    /// Height at which the output becomes spendable.
    pub unlock_height: u64,
    /// Finality-confirmed (always `true` at V3.0; part of the wire shape).
    pub confirmed: bool,
}

impl From<StakingReadView> for StakingView {
    fn from(view: StakingReadView) -> Self {
        Self {
            staking_enabled: view.staking_enabled,
            bonded_principal_confirmed: view.balance.bonded_principal_confirmed.into(),
            bonded_principal_pending: view.balance.bonded_principal_pending.into(),
            rewards_received_unspent: view.balance.rewards_received_unspent.into(),
            staked_outputs: view.outputs.iter().map(StakedOutputView::from).collect(),
            pscan_synced_height: view.pscan_synced_height.map(|h| h.to_raw()),
            recovery_pending_reopen: view.recovery_pending_reopen,
            in_flight: view.in_flight.iter().map(in_flight_view).collect(),
            outcomes: view.outcomes.iter().map(outcome_view).collect(),
        }
    }
}

fn in_flight_view(record: &InFlightRecord) -> InFlightView {
    InFlightView {
        kind: StakingRecordKind::from(record.kind).as_str().to_owned(),
        state: StakingRecordState::from(record.state).as_str().to_owned(),
        dispatched_at_height: record.sends.map(|sends| sends.first_at_height.to_raw()),
        attempts: record.sends.map_or(0, |sends| sends.attempts),
        funds_return_at: record.state.funds_return_at().map(|height| height.to_raw()),
        reason: record.state.reason(),
        reserved: record.reserved.map(AtomicUnitsString::from),
    }
}

fn outcome_view(outcome: &ReportedOutcome) -> StakingOutcomeView {
    StakingOutcomeView {
        kind: StakingRecordKind::from(outcome.kind).as_str().to_owned(),
        outcome: StakingOutcome::from(outcome.outcome).as_str().to_owned(),
        reason: outcome.reason(),
        at_height: outcome.at_height.to_raw(),
        funds: StakingOutcomeFunds::from(outcome).as_str().to_owned(),
    }
}

impl From<&StakedOutput> for StakedOutputView {
    fn from(o: &StakedOutput) -> Self {
        Self {
            gindex: o.gindex.to_raw(),
            amount: o.amount.into(),
            p_slot: o.p_slot.to_raw(),
            unlock_height: o.unlock_height.to_raw(),
            confirmed: o.confirmed,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use shekyl_engine_core::engine::staking_outcomes::Sends;
    use shekyl_engine_core::{
        InFlightRecord, InFlightState, ReportedOutcome, ShardProgress, StakedBalance,
    };
    use shekyl_engine_state::pending_post_block::{
        OutcomeKind, PlanWait, RecordKind, TerminalCause,
    };
    use shekyl_types::{BlockHeight, GlobalOutputIndex, PSlot};
    use shekyl_units::AtomicUnits;

    fn core_output(gindex: u64, amount: u64, slot: u32, unlock: u64) -> StakedOutput {
        StakedOutput {
            gindex: GlobalOutputIndex::from_raw(gindex),
            amount: AtomicUnits::from_raw(amount),
            p_slot: PSlot::from_raw(slot),
            unlock_height: BlockHeight::from_raw(unlock),
            confirmed: true,
        }
    }

    /// The one `StakingReadView` literal. `StakingReadView` has no `Default`,
    /// and a default would compile straight through the next field core adds,
    /// which is how `in_flight` and `outcomes` would have been dropped from
    /// the projection without a test noticing. A new field fails here.
    fn staking_read(
        balance: StakedBalance,
        outputs: Vec<StakedOutput>,
        pscan_synced_height: Option<BlockHeight>,
        recovery_pending_reopen: bool,
    ) -> StakingReadView {
        StakingReadView {
            staking_enabled: true,
            balance,
            outputs,
            pscan_synced_height,
            recovery_pending_reopen,
            in_flight: Vec::new(),
            outcomes: Vec::new(),
        }
    }

    /// The three balance legs stay distinct across the projection — a swap
    /// (or a conflating sum) would misreport confirmed principal as pending
    /// or rewards, which the WI-RPC-1 shape exists to prevent.
    #[test]
    fn staking_view_keeps_balance_legs_distinct() {
        let view = staking_read(
            StakedBalance {
                bonded_principal_confirmed: AtomicUnits::from_raw(1_000),
                bonded_principal_pending: AtomicUnits::from_raw(2_000),
                rewards_received_unspent: AtomicUnits::from_raw(3_000),
            },
            Vec::new(),
            None,
            false,
        );
        let read = StakingView::from(view);
        assert!(read.staking_enabled);
        assert_eq!(
            read.bonded_principal_confirmed.to_atomic_units().to_raw(),
            1_000
        );
        assert_eq!(
            read.bonded_principal_pending.to_atomic_units().to_raw(),
            2_000
        );
        assert_eq!(
            read.rewards_received_unspent.to_atomic_units().to_raw(),
            3_000
        );
        assert!(read.staked_outputs.is_empty());
        assert_eq!(read.pscan_synced_height, None);
        assert!(read.in_flight.is_empty());
        assert!(read.outcomes.is_empty());
    }

    #[test]
    fn staking_view_projects_outputs_and_frontier() {
        let view = staking_read(
            StakedBalance {
                bonded_principal_confirmed: AtomicUnits::ZERO,
                bonded_principal_pending: AtomicUnits::ZERO,
                rewards_received_unspent: AtomicUnits::ZERO,
            },
            vec![core_output(42, 5_000_000_000, 3, 12_345)],
            Some(BlockHeight::from_raw(99_000)),
            false,
        );
        let read = StakingView::from(view);
        assert_eq!(
            read.staked_outputs,
            vec![StakedOutputView {
                gindex: 42,
                amount: AtomicUnits::from_raw(5_000_000_000).into(),
                p_slot: 3,
                unlock_height: 12_345,
                confirmed: true,
            }]
        );
        assert_eq!(read.pscan_synced_height, Some(99_000));
        assert!(!read.recovery_pending_reopen);
    }

    /// A slot the bond watch adopted this session cannot be acted on until
    /// the wallet is reopened, and the projection is what carries that to
    /// the panel that has to say so. The edit that turns this red is
    /// dropping the field from `From<StakingReadView>` — which is how the
    /// wallet would come to show staker-hood it cannot act on (rule 82).
    #[test]
    fn recovery_pending_reopen_reaches_the_wire() {
        let view = staking_read(
            StakedBalance {
                bonded_principal_confirmed: AtomicUnits::ZERO,
                bonded_principal_pending: AtomicUnits::ZERO,
                rewards_received_unspent: AtomicUnits::ZERO,
            },
            Vec::new(),
            None,
            true,
        );
        assert!(StakingView::from(view).recovery_pending_reopen);
    }

    /// A record's `Debug` never prints what it holds, as core's does not:
    /// the amount ties a persona's funding to its staking work. The wire
    /// keeps it. Red edit: derive `Debug` on `InFlightView`.
    #[test]
    fn a_record_s_debug_redacts_what_it_holds() {
        let view = InFlightView {
            kind: "stake".to_owned(),
            state: "pending".to_owned(),
            dispatched_at_height: None,
            attempts: 0,
            funds_return_at: None,
            reason: None,
            reserved: Some(AtomicUnits::from_raw(2_500_000_000).into()),
        };
        let printed = format!("{view:?}");
        assert!(!printed.contains("2500000000"), "{printed}");
        assert!(printed.contains("<redacted>"), "{printed}");
        let wire = serde_json::to_value(&view).expect("the view encodes");
        assert_eq!(wire["reserved"], "2500000000");
    }

    /// Dropping `in_flight` or `outcomes` from `From` is how the panel would
    /// show a stake that is still outstanding, or one that ended, as if
    /// nothing had happened (WR-Q1, WR-Q2). The sentences are the engine's.
    #[test]
    fn in_flight_and_outcomes_reach_the_wire() {
        let refused = InFlightRecord {
            kind: RecordKind::Post,
            state: InFlightState::Refused {
                cause: TerminalCause::JoinMarketUnsupported,
                funds_return_at: BlockHeight::from_raw(5_100),
            },
            sends: Some(Sends {
                first_at_height: BlockHeight::from_raw(5_000),
                attempts: 2,
            }),
            reserved: Some(AtomicUnits::from_raw(2_500_000_000)),
        };
        let rejected = ReportedOutcome {
            kind: RecordKind::Post,
            outcome: OutcomeKind::Rejected(TerminalCause::FeeTooLow),
            at_height: BlockHeight::from_raw(5_200),
            sent: true,
        };
        let unconfirmed = ReportedOutcome {
            kind: RecordKind::Claim,
            outcome: OutcomeKind::EndedUnconfirmed(None),
            at_height: BlockHeight::from_raw(5_300),
            sent: false,
        };
        let view = StakingReadView {
            in_flight: vec![refused],
            outcomes: vec![rejected, unconfirmed],
            ..staking_read(
                StakedBalance {
                    bonded_principal_confirmed: AtomicUnits::ZERO,
                    bonded_principal_pending: AtomicUnits::ZERO,
                    rewards_received_unspent: AtomicUnits::ZERO,
                },
                Vec::new(),
                None,
                false,
            )
        };
        let read = StakingView::from(view);
        assert_eq!(
            read.in_flight,
            vec![InFlightView {
                kind: "stake".to_owned(),
                state: "refused".to_owned(),
                dispatched_at_height: Some(5_000),
                attempts: 2,
                funds_return_at: Some(5_100),
                reason: refused.state.reason(),
                reserved: Some(AtomicUnits::from_raw(2_500_000_000).into()),
            }]
        );
        assert_eq!(
            read.outcomes,
            vec![
                StakingOutcomeView {
                    kind: "stake".to_owned(),
                    outcome: "rejected".to_owned(),
                    reason: rejected.reason(),
                    at_height: 5_200,
                    funds: "returned".to_owned(),
                },
                StakingOutcomeView {
                    kind: "claim".to_owned(),
                    outcome: "ended-unconfirmed".to_owned(),
                    reason: unconfirmed.reason(),
                    at_height: 5_300,
                    funds: "none-held".to_owned(),
                },
            ]
        );
    }

    /// A stake that has not been signed is `pending` (WR-Q1). While it waits,
    /// the wire carries the engine's sentence. Dropping `reason` is how a due
    /// stake would show as merely not sent.
    #[test]
    fn a_planned_stake_is_pending_with_the_engines_reason() {
        let waiting = InFlightRecord {
            kind: RecordKind::Post,
            state: InFlightState::Planned {
                wait: Some(PlanWait::NodeUnreachable),
            },
            sends: None,
            reserved: None,
        };
        let view = in_flight_view(&waiting);
        assert_eq!(view.state, "pending");
        assert_eq!(view.funds_return_at, None);
        assert_eq!(view.reason, waiting.state.reason());
        assert!(view.reason.is_some());

        let not_yet_due = InFlightRecord {
            state: InFlightState::Planned { wait: None },
            ..waiting
        };
        let quiet = in_flight_view(&not_yet_due);
        assert_eq!(quiet.state, "pending");
        assert_eq!(quiet.reason, None);
    }

    /// A stake not funded yet reads `gathering`, then `ready` when
    /// its owner's agreement is asked for (SL-D19). The page offers its
    /// actions by these two words.
    #[test]
    fn an_unfunded_stake_says_which_stage_it_is_in() {
        for (state, word) in [
            (
                InFlightState::Gathering {
                    shards: Some(ShardProgress { held: 3, owed: 7 }),
                    wait: None,
                },
                "gathering",
            ),
            (
                InFlightState::Ready {
                    amount: AtomicUnits::from_raw(6_000_000_000),
                },
                "ready",
            ),
        ] {
            let record = InFlightRecord {
                kind: RecordKind::Post,
                state,
                sends: None,
                reserved: Some(AtomicUnits::ZERO),
            };
            let view = in_flight_view(&record);
            assert_eq!(view.state, word);
            assert_eq!(view.reason, state.reason());
            assert!(view.reason.is_some());
            assert_eq!(view.funds_return_at, None);
        }
    }

    /// A plan's endings keep the spellings `staking_info` uses. The panel
    /// shows the engine's sentence; a renamed arm here would disagree with it.
    #[test]
    fn a_plans_endings_keep_their_wire_spellings() {
        let endings = [
            (OutcomeKind::Withdrawn, "withdrawn"),
            (OutcomeKind::Unbondable, "unbondable"),
            (OutcomeKind::WaitedOut, "waited-out"),
        ];
        for (outcome, spelling) in endings {
            let reported = ReportedOutcome {
                kind: RecordKind::Post,
                outcome,
                at_height: BlockHeight::from_raw(9),
                sent: false,
            };
            let view = outcome_view(&reported);
            assert_eq!(view.kind, "stake");
            assert_eq!(view.outcome, spelling);
            assert_eq!(view.reason, reported.reason());
            assert_eq!(view.funds, "returned");
            assert_eq!(view.at_height, 9);
        }
    }

    /// A stake whose funding never landed (`SINGLE_STAKE_ENTRY.md` SV-Q2),
    /// or that ended before it was funded (SL-D11), held nothing at the
    /// persona, so the panel says nothing was set aside.
    #[test]
    fn an_unfunded_stake_reports_that_nothing_was_held() {
        for (outcome, spelling) in [
            (OutcomeKind::Unfunded, "unfunded"),
            (OutcomeKind::Cancelled, "cancelled"),
            (OutcomeKind::Unheld, "unheld"),
            (OutcomeKind::BalanceShort, "balance-short"),
        ] {
            let reported = ReportedOutcome {
                kind: RecordKind::Post,
                outcome,
                at_height: BlockHeight::from_raw(9),
                sent: false,
            };
            let view = outcome_view(&reported);
            assert_eq!(view.outcome, spelling);
            assert_eq!(view.funds, "none-held");
            assert_eq!(view.reason, reported.reason());
        }
    }
}
