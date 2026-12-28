// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The open wallet's background tasks: core's cadence driver, a staker's
//! persona scan and its serving host, started at open and shut down, in
//! order, before a close takes the engine back.

use std::sync::Arc;

use shekyl_engine_core::{
    CadenceHandle, Engine, PScanHandle, PScanStartError, ServingOptions, ServingStartError,
    SoloSigner, StakeFacade,
};
use shekyl_wallet_contract::error::WalletRpcError;
use tracing::warn;

use super::SharedEngine;

/// The open wallet's background tasks, the same pair as wallet-rpc's.
///
/// The cadence driver is core's (`ENGINE_CADENCE_DRIVER.md`): it posts a
/// stopped stake's release once its cooldown ends, carries the serving host,
/// and runs the submit and pending-outcome legs. The persona scan is the
/// staker's. Dropping a handle only cancels its task; [`Self::shutdown`]
/// waits for each to exit, the driver first, so serving is down before the
/// engine is taken back.
#[derive(Default)]
pub(super) struct OpenTasks {
    pub(super) cadence: Option<CadenceHandle>,
    pub(super) pscan: Option<PScanHandle>,
}

impl OpenTasks {
    pub(super) async fn shutdown(self) {
        if let Some(cadence) = self.cadence {
            cadence.shutdown().await;
        }
        if let Some(pscan) = self.pscan {
            pscan.shutdown().await;
        }
    }
}

/// Shut the tasks down, then pause a stake that is still gathering.
///
/// The pause belongs to the shutdown. The scan funds a stake once its
/// shards are held, so the stake is paused only after the tasks have left
/// and before the engine is taken back. A close that does not finish starts
/// the tasks again ([`restart_tasks`]), and that start takes the stake up
/// with them.
pub(super) async fn shutdown_and_pause_stake(tasks: OpenTasks, shared: &SharedEngine) {
    tasks.shutdown().await;
    StakeFacade::pause_stake(shared).await;
}

/// Wrap the engine with core's cadence driver ([`Engine::into_shared`]),
/// then start a staker's persona scan and serving host, or abort the open.
/// The same choreography as wallet-rpc's `wrap_and_start_tasks`.
///
/// The driver runs for every wallet: it posts a stopped stake's release
/// once its cooldown ends, so without it the collateral stays bonded and
/// `collect_unstaked` finds nothing to collect. The scan reads through the
/// engine's own daemon: a stake is signed when it comes due, and signing
/// fills the shards the bond owes from it (RT-W12). A staker whose scan
/// cannot load, or whose serving host cannot be configured, does not open
/// (fail-closed: holdings not served accrue misses toward a slash). The
/// tasks are shut down and the stores released, so the aborted open can be
/// retried.
pub(super) async fn wrap_and_start_tasks(
    engine: Engine<SoloSigner>,
    options: &ServingOptions,
) -> Result<(SharedEngine, OpenTasks), String> {
    let (shared, cadence) = engine.into_shared(options);
    let pscan = match arm_staker_scan(&shared).await {
        Ok(handle) => handle,
        Err(e) => {
            warn!(
                error = %e,
                "staker P-scan failed to start; aborting open (fail-closed)"
            );
            let tasks = OpenTasks {
                cadence: Some(cadence),
                pscan: None,
            };
            release_uninstalled(shared, tasks).await;
            return Err(open_refused(e));
        }
    };
    match StakeFacade::start_serving_if_staker(shared.clone(), options).await {
        Ok(Some(handle)) => cadence.adopt_serving(handle),
        // `None`: nothing to serve. `AlreadyRunning`: the driver's first
        // tick started it and parked the handle itself.
        Ok(None) | Err(ServingStartError::AlreadyRunning) => {}
        Err(e) => {
            warn!(
                error = %e,
                "the stake's serving host could not start; aborting open (fail-closed)"
            );
            let tasks = OpenTasks {
                cadence: Some(cadence),
                pscan,
            };
            release_uninstalled(shared, tasks).await;
            return Err(open_refused(e));
        }
    }
    let tasks = OpenTasks {
        cadence: Some(cadence),
        pscan,
    };
    Ok((shared, tasks))
}

/// Why the wallet did not open, in the contract's sentence for it. The raw
/// error names the wallet's folder and this code's own parts, so it goes to
/// the log only.
fn open_refused(err: impl Into<WalletRpcError>) -> String {
    format!("This wallet was not opened: {}.", err.into().message())
}

/// Re-arm the tasks after a close that did not finish. The wallet stays
/// open whatever starts: the cadence driver always does
/// ([`Engine::start_cadence`]), and a scan or serving host that cannot
/// start is logged, the driver's serving leg trying again at the next block.
pub(super) async fn restart_tasks(shared: &SharedEngine, options: &ServingOptions) -> OpenTasks {
    let cadence = Engine::start_cadence(shared, options).await;
    let pscan = match arm_staker_scan(shared).await {
        Ok(handle) => handle,
        Err(e) => {
            warn!(error = %e, "failed to re-arm P-scan while restoring open wallet");
            None
        }
    };
    serve_or_leave_it_to_the_driver(shared, &cadence, options).await;
    OpenTasks {
        cadence: Some(cadence),
        pscan,
    }
}

/// Start a staker's serving host where a failure must not close the
/// wallet: the driver's serving leg tries again at the next block.
pub(super) async fn serve_or_leave_it_to_the_driver(
    shared: &SharedEngine,
    cadence: &CadenceHandle,
    options: &ServingOptions,
) {
    match StakeFacade::start_serving_if_staker(shared.clone(), options).await {
        Ok(Some(handle)) => cadence.adopt_serving(handle),
        Ok(None) | Err(ServingStartError::AlreadyRunning) => {}
        Err(e) => warn!(
            error = %e,
            "the stake's serving host did not start; the cadence driver tries again at the \
             next block"
        ),
    }
}

/// The session's node, then the staker scan. It signs a stake at its due
/// block from the engine's own daemon (RT-W12).
///
/// `Ok(None)` is a wallet that is not staking. `Err` is the scan's start
/// error. The caller decides whether the wallet stays open. A refusal
/// latched at the node is met by the scan's own calls, without a dial.
pub(super) async fn arm_staker_scan(
    shared: &SharedEngine,
) -> Result<Option<PScanHandle>, PScanStartError> {
    StakeFacade::start_pscan_if_staker(shared.clone()).await
}

/// The session's node, then the on-demand scan under first-stake intent.
///
/// `Err` is the scan's start error. The caller keeps the wallet open and
/// the next activation retries the scan. A refusal latched at the node is
/// met by the scan's own calls, without a dial.
pub(super) async fn arm_intent_scan(shared: &SharedEngine) -> Result<PScanHandle, PScanStartError> {
    Engine::start_pscan(shared.clone()).await
}

/// Release an engine this session is not keeping, after its tasks have
/// exited and a stake its scan took up again is paused. Awaited so a later open is not refused as locked.
pub(super) async fn release_uninstalled(shared: SharedEngine, tasks: OpenTasks) {
    shutdown_and_pause_stake(tasks, &shared).await;
    match Arc::try_unwrap(shared) {
        Ok(lock) => lock.into_inner().release().await,
        Err(still_shared) => {
            warn!("engine still shared after its open was aborted; dropping it without waiting");
            drop(still_shared);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Red edit: put the raw error in the sentence.
    #[test]
    fn a_stake_that_cannot_load_is_refused_in_the_contracts_words() {
        let source = std::io::Error::other("/wallets/alice.wallet.pscan: the seal does not open");
        let shown = open_refused(PScanStartError::LoadFailed(Box::new(source)));
        assert!(shown.starts_with("This wallet was not opened: "), "{shown}");
        for inner in ["/wallets", "P-scan", "fail-closed"] {
            assert!(!shown.contains(inner), "{inner} in: {shown}");
        }
    }
}
