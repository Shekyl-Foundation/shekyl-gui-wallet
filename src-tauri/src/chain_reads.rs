// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The figures the open wallet reads from chain state: the balance and
//! the staking view.
//!
//! Each is a projection of one engine read, and each answers the same way: a
//! closed wallet is a non-value, and the read waits behind the tip gate
//! ([`crate::at_tip`]), so a figure is never one from a height the wallet
//! has since fallen behind.

use tauri::State;

use crate::at_tip::GatedError;
use crate::balance::Balance;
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

/// Authoritative staking read (`StakeFacade::staking_read_view`, WI-RPC-1).
///
/// Returns the single wire DTO from [`crate::staking_view`] — no second
/// identity map. Fail-closed: a closed wallet and a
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
