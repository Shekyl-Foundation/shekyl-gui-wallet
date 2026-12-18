// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Wallet lifecycle — `create_wallet`, `open_wallet`, `close_wallet`,
//! `restore_wallet` — under the wallet contract's names and result shapes.
//! A feature module (rule 227) over `EngineSession`, which does the opening.
//!
//! Every call that leaves a wallet open returns the contract's
//! `WalletHandle` and nothing else: the address is read from
//! `get_primary_address`, its one source. `restore_height_hint` follows
//! wallet-rpc — omitted on create, on a restore from genesis, and on a
//! cache-hit open; present for a higher restore floor and for an open that
//! rebuilt the ledger (`OpenedEngine::Restored`, including a zero floor).
//! `create_wallet` adds the backup exactly once — `mnemonic`, the seed's 24
//! BIP-39 words, on every network — and the session keeps no copy of it. Its
//! reply also says where the new wallet's scan starts (`restore_height`).

use std::sync::Arc;

use serde::Serialize;
use shekyl_engine_core::Capability;
use tauri::State;
use zeroize::Zeroizing;

use crate::daemon_manager::DaemonManager;
use crate::engine_daemon::EngineNode;
use crate::engine_errors::OpenRefusal;
use crate::engine_session;
use crate::seed_phrase;
use crate::state::{AppState, NetworkType};
use crate::validate;
use crate::wallet_name;

/// The contract's `WalletHandle`: returned by every lifecycle call that
/// leaves a wallet open. Informational, not a bearer token.
#[derive(Debug, Clone, Serialize)]
pub struct WalletHandle {
    /// Wallet file stem within the wallet directory.
    pub name: String,
    /// `CapabilityMode` — the envelope's own capability, never inferred.
    pub capability: &'static str,
    /// `MAINNET | TESTNET | STAGENET`.
    pub network: &'static str,
    /// Present when a restore used a floor above genesis, or when open rebuilt
    /// the ledger. Omitted on create, on a genesis restore, and on a cache-hit open.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restore_height_hint: Option<u64>,
}

/// `open_wallet` / `restore_wallet`: the contract's `OpenWalletResult` /
/// `RestoreWalletResult`. No address here — `get_primary_address` is the
/// one source for it.
#[derive(Debug, Serialize)]
pub struct OpenedWallet {
    pub wallet: WalletHandle,
}

/// `create_wallet`: the contract's `CreateWalletResult`. Backup material is
/// returned exactly once: `mnemonic`, the seed's 24 BIP-39 words, the same
/// encoding on every network.
#[derive(Debug, Serialize)]
pub struct CreatedWallet {
    pub wallet: WalletHandle,
    pub mnemonic: String,
    /// Where the new wallet's scan starts, as core chose it
    /// (`shekyl_engine_core::creation_floor`): a little below the node's
    /// height, or 0 on a short chain or with no node to read.
    pub restore_height: u32,
}

/// The contract's spellings for a handle.
pub mod contract {
    pub const CAPABILITY_FULL: &str = "FULL";
    pub const NETWORK_MAINNET: &str = "MAINNET";
    pub const NETWORK_TESTNET: &str = "TESTNET";
    pub const NETWORK_STAGENET: &str = "STAGENET";
}

fn network_str(network: NetworkType) -> &'static str {
    match network {
        NetworkType::Mainnet => contract::NETWORK_MAINNET,
        NetworkType::Testnet => contract::NETWORK_TESTNET,
        NetworkType::Stagenet => contract::NETWORK_STAGENET,
    }
}

fn capability_str(capability: Capability) -> &'static str {
    match capability {
        Capability::Full => contract::CAPABILITY_FULL,
    }
}

/// The handle for a wallet the session just opened. Infallible: the facts
/// were taken from the engine before it was published as open.
fn wallet_handle(
    name: String,
    network: NetworkType,
    facts: &engine_session::WalletFacts,
) -> WalletHandle {
    WalletHandle {
        name,
        capability: capability_str(facts.capability),
        network: network_str(network),
        restore_height_hint: facts.restore_height_hint,
    }
}

/// `restore_wallet`'s floor, as the keys file stores it (`u32`).
///
/// Omitted and `0` both scan from genesis. A height above `u32::MAX` is
/// refused, matching wallet-rpc, so the file never stores a truncated floor.
fn restore_floor(restore_height: Option<u64>) -> Result<u32, String> {
    match restore_height {
        None => Ok(0),
        Some(height) => u32::try_from(height).map_err(|_| {
            "Restore height is outside the range the wallet file can store".to_owned()
        }),
    }
}

#[tauri::command]
pub async fn create_wallet(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    name: String,
    password: String,
) -> Result<CreatedWallet, String> {
    // Sanitize first (collapses whitespace, replaces spaces with '_') so
    // the on-disk name is filesystem-friendly regardless of what the
    // user typed.
    let sanitized = wallet_name::sanitize(&name);
    validate::validate_wallet_name(&sanitized)?;
    validate::validate_password(&password)?;

    // The session guard: the network, its wallet directory and the node are
    // read inside it, the directory from the same read of the network.
    let mut eng = state.engine.lock().await;
    let network = state.network().await;
    let wallet_dir = state.wallet_dir_on(network).await?;
    wallet_name::ensure_dir_exists(&wallet_dir)?;
    let daemon = EngineNode::of(&state, &node).await;
    let created = eng
        .create(&wallet_dir, &sanitized, &password, network, &daemon)
        .await?;
    publish_open(&state, &node, &eng, &sanitized).await;
    let wallet = wallet_handle(sanitized, network, &created.facts);
    Ok(CreatedWallet {
        wallet,
        mnemonic: created.backup.into_mnemonic(),
        restore_height: created.restore_height,
    })
}

#[tauri::command]
pub async fn open_wallet(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    filename: String,
    password: String,
) -> Result<OpenedWallet, OpenRefusal> {
    open_wallet_in(&state, &node, filename, password).await
}

/// A wallet was opened: the state says so, and the node's manager is told
/// its address, which a running miner is moved to beside the open and
/// never inside it (Rick, 2026-11-17; `DaemonManager::wallet_is`). Called
/// inside the session guard, which `eng` is, so the manager hears of opens
/// and closes in the order they happened: an open told late would move
/// the miner back to a wallet since closed.
async fn publish_open(
    state: &AppState,
    node: &Arc<DaemonManager>,
    eng: &engine_session::EngineSession,
    name: &str,
) {
    *state.wallet_open.write().await = true;
    *state.wallet_name.write().await = Some(name.to_owned());
    if let Ok(address) = eng.primary_address().await {
        node.wallet_is(Some(address)).await;
    }
}

/// `open_wallet`'s body, on the state and the node's manager, so a test
/// can drive it.
pub(crate) async fn open_wallet_in(
    state: &AppState,
    node: &Arc<DaemonManager>,
    filename: String,
    password: String,
) -> Result<OpenedWallet, OpenRefusal> {
    validate::validate_password(&password)?;

    let sanitized = wallet_name::sanitize(&filename);
    validate::validate_wallet_name(&sanitized)?;

    // The session guard: the network, its wallet directory and the node are
    // read inside it, the directory from the same read of the network.
    let mut eng = state.engine.lock().await;
    let network = state.network().await;
    // A directory not made yet holds no wallet; an open makes none.
    let wallet_dir = state.wallet_dir_on(network).await?;

    if !engine_session::engine_wallet_exists(&wallet_dir, &sanitized) {
        return Err(format!(
            "no wallet found for '{sanitized}' (expected {sanitized}.wallet.keys)"
        )
        .into());
    }

    let daemon = EngineNode::of(state, node).await;
    let facts = eng
        .open(&wallet_dir, &sanitized, &password, network, &daemon)
        .await?;
    publish_open(state, node, &eng, &sanitized).await;
    Ok(OpenedWallet {
        wallet: wallet_handle(sanitized, network, &facts),
    })
}

#[tauri::command]
pub async fn close_wallet(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
) -> Result<bool, String> {
    close_wallet_in(&state, &node).await
}

/// `close_wallet`'s body, on the state and the node's manager, so a test
/// can drive it.
pub(crate) async fn close_wallet_in(
    state: &AppState,
    node: &Arc<DaemonManager>,
) -> Result<bool, String> {
    let eng = state.engine.lock().await;
    close_guarded(state, node, eng).await
}

/// Close the wallet whose engine is `refused`, for a node it refuses. The
/// refusal was read without the session guard: if that wallet has closed
/// since, whatever is open now is another wallet and stays open.
pub(crate) async fn close_refused_wallet(
    state: &AppState,
    node: &Arc<DaemonManager>,
    refused: &engine_session::WeakEngine,
) -> Result<bool, String> {
    let eng = state.engine.lock().await;
    if !eng.holds(refused) {
        return Ok(false);
    }
    close_guarded(state, node, eng).await
}

/// Close what the session holds, under its guard, held until the manager
/// has been told.
async fn close_guarded(
    state: &AppState,
    node: &Arc<DaemonManager>,
    mut eng: tokio::sync::MutexGuard<'_, engine_session::EngineSession>,
) -> Result<bool, String> {
    let closed = eng.close().await;
    // A close that could not finish left the wallet open, and the flags say
    // so; the refusal is returned for the page to show.
    publish_if_closed(state, node, &eng).await;
    drop(eng);
    closed?;
    Ok(true)
}

/// Clear the open flags when the session holds no wallet: after a close,
/// and after a stake whose reopen could not open the wallet again. The flags
/// follow the session and never run ahead of it. A miner is moved to no
/// wallet.
pub(crate) async fn publish_if_closed(
    state: &AppState,
    node: &Arc<DaemonManager>,
    eng: &engine_session::EngineSession,
) {
    if eng.is_open() {
        return;
    }
    *state.wallet_open.write().await = false;
    *state.wallet_name.write().await = None;
    node.wallet_is(None).await;
}

/// The contract's `restore_wallet`. `mnemonic` is the 24 BIP-39 words.
/// [`seed_phrase::seed_from_phrase`] decodes them before any directory or
/// daemon work; the session installs the resulting seed.
#[tauri::command]
pub async fn restore_wallet(
    state: State<'_, AppState>,
    node: State<'_, std::sync::Arc<crate::daemon_manager::DaemonManager>>,
    name: String,
    password: String,
    mnemonic: String,
    restore_height: Option<u64>,
) -> Result<OpenedWallet, String> {
    // The words are key material: into `Zeroizing` before any other work,
    // and dropped as soon as they are a seed.
    let mnemonic = Zeroizing::new(mnemonic);
    let sanitized = wallet_name::sanitize(&name);
    validate::validate_wallet_name(&sanitized)?;
    let seed = seed_phrase::seed_from_phrase(mnemonic.as_str())?;
    drop(mnemonic);
    validate::validate_password(&password)?;

    let height = restore_floor(restore_height)?;

    // The session guard: the network, its wallet directory and the node are
    // read inside it, the directory from the same read of the network.
    let mut eng = state.engine.lock().await;
    let network = state.network().await;
    let wallet_dir = state.wallet_dir_on(network).await?;
    wallet_name::ensure_dir_exists(&wallet_dir)?;
    let daemon = EngineNode::of(&state, &node).await;
    let facts = eng
        .restore_from_seed(
            &wallet_dir,
            &sanitized,
            seed,
            &password,
            height,
            network,
            &daemon,
        )
        .await?;
    publish_open(&state, &node, &eng, &sanitized).await;
    Ok(OpenedWallet {
        wallet: wallet_handle(sanitized, network, &facts),
    })
}

#[cfg(test)]
mod close_tests;
#[cfg(test)]
mod tests;
