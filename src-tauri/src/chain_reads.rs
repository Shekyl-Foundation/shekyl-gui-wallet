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
use crate::staking_view::StakingView;
use crate::state::AppState;

/// The contract's `get_balance`. A closed wallet is a non-value — an error
/// the card renders as "—" — never a fabricated zero balance (rule 82).
#[tauri::command]
pub async fn get_balance(state: State<'_, AppState>) -> Result<Balance, GatedError> {
    if !*state.wallet_open.read().await {
        return Err("No wallet is open".into());
    }
    crate::at_tip::reached_in(&state).await?;
    let eng = state.engine.lock().await;
    if !eng.is_open() {
        return Err("No wallet is open".into());
    }
    Ok(Balance::from(eng.balance_view().await?))
}

/// F-D2 aggregate drainable-`P` read (DS-PR-3 PR-B). Staker-only figure.
///
/// Returns the single wire DTO from [`crate::drain_balance`] — no second
/// identity map. A closed / not-yet-open wallet is a *non-value*, not a zero:
/// it returns `Err("No wallet is open")` so the frontend `.catch` renders
/// "—". An *open* wallet with no P-scan seal is an honest
/// `Ready { spendable: 0 }`. Transient anchor lag surfaces as `Syncing`; a
/// non-transient read fault propagates as `Err(String)`.
#[tauri::command]
pub async fn get_drain_balance(state: State<'_, AppState>) -> Result<DrainBalance, GatedError> {
    if !*state.wallet_open.read().await {
        return Err("No wallet is open".into());
    }
    crate::at_tip::reached_in(&state).await?;
    let eng = state.engine.lock().await;
    if !eng.is_open() {
        return Err("No wallet is open".into());
    }
    Ok(eng.drain_balance().await?)
}

/// Authoritative staking read (`StakeFacade::staking_read_view`, WI-RPC-1).
///
/// Returns the single wire DTO from [`crate::staking_view`] — no second
/// identity map. Fail-closed like `get_drain_balance`: a closed wallet and a
/// corrupt / version-mismatched seal are both `Err(String)` — the frontend
/// `.catch` renders a non-value, never "nothing staked" over a bad read
/// (rule 82). An open non-staker wallet is an honest all-zero / empty view
/// from the core.
#[tauri::command]
pub async fn get_staking_view(state: State<'_, AppState>) -> Result<StakingView, GatedError> {
    if !*state.wallet_open.read().await {
        return Err("No wallet is open".into());
    }
    crate::at_tip::reached_in(&state).await?;
    let eng = state.engine.lock().await;
    if !eng.is_open() {
        return Err("No wallet is open".into());
    }
    Ok(eng.staking_view().await?)
}
