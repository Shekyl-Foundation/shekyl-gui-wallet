// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The figures the open wallet reads from chain state: the balance, what can
//! be drained, and the staking view.
//!
//! Each is a projection of one engine read, and each answers the same way: a
//! closed wallet is a non-value, and the read waits behind the tip gate
//! ([`crate::at_tip`]), so a figure is never one from a height the wallet
//! has since fallen behind.

use tauri::State;

use crate::at_tip::GatedError;
use crate::balance::Balance;
use crate::drain_balance::DrainBalance;
use crate::engine_session::EngineSession;
use crate::staking_view::StakingView;
use crate::state::AppState;

/// The contract's `get_balance`. A closed wallet is a non-value — an error
/// the card renders as "—" — never a fabricated zero balance (rule 82).
#[tauri::command]
pub async fn get_balance(state: State<'_, AppState>) -> Result<Balance, GatedError> {
    let open = crate::at_tip::open_at_tip(&state).await?;
    let engine = open.read().await?;
    Ok(Balance::from(EngineSession::balance_view(&engine)?))
}

/// F-D2 aggregate drainable-`P` read (DS-PR-3 PR-B). Staker-only figure.
///
/// Returns the single wire DTO from [`crate::drain_balance`] — no second
/// identity map. A closed / not-yet-open wallet is a *non-value*, not a zero:
/// it is refused with `WALLET_NOT_OPEN` so the frontend `.catch` renders
/// "—". An *open* wallet with no P-scan seal is an honest
/// `Ready { spendable: 0 }`. Transient anchor lag surfaces as `Syncing`; a
/// non-transient read fault is refused with its own sentence.
#[tauri::command]
pub async fn get_drain_balance(state: State<'_, AppState>) -> Result<DrainBalance, GatedError> {
    // Core sums the figure under its own guards. The pass is checked after
    // it, so a rescan's reset since the gate refuses the read; one after
    // the check changes nothing read.
    let open = crate::at_tip::open_at_tip(&state).await?;
    let figure = open.session().drain_balance().await;
    drop(open.read().await?);
    Ok(figure?)
}

/// Authoritative staking read (`StakeFacade::staking_read_view`, WI-RPC-1).
///
/// Returns the single wire DTO from [`crate::staking_view`] — no second
/// identity map. Fail-closed like `get_drain_balance`: a closed wallet and a
/// corrupt / version-mismatched seal are both refused — the frontend
/// `.catch` renders a non-value, never "nothing staked" over a bad read
/// (rule 82). An open non-staker wallet is an honest all-zero / empty view
/// from the core.
#[tauri::command]
pub async fn get_staking_view(state: State<'_, AppState>) -> Result<StakingView, GatedError> {
    let open = crate::at_tip::open_at_tip(&state).await?;
    let engine = open.read().await?;
    Ok(EngineSession::staking_view(&engine)?)
}
