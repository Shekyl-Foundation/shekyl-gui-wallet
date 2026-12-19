// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Closing the open wallet: the one close sequence a lock and the stake's
//! reopen share, which either finishes or leaves the wallet open as it was,
//! and the app's own close, which always closes.

use std::sync::Arc;

use shekyl_engine_core::StakeFacade;
use tokio::sync::RwLock;
use tracing::warn;

use crate::engine_errors::map_open_err;

use super::tasks::restart_tasks;
use super::{EngineSession, SharedEngine};

impl EngineSession {
    /// Persist and close the open Engine wallet. Returns once the wallet's
    /// stores have closed their files, so the wallet can be reopened at
    /// once (shekyl-core `CURVE_TREE_CLIENT.md` §11).
    ///
    /// A close either finishes or leaves the wallet open as it was: an
    /// `Err` is always a wallet still open, its tasks running again
    /// ([`Self::release_open`]).
    pub async fn close(&mut self) -> Result<(), String> {
        match self.release_open().await {
            Ok(()) | Err(CloseRefused::NotOpen) => {
                self.clear_open();
                Ok(())
            }
            Err(refused) => Err(refused.sentence("close", "close it again")),
        }
    }

    /// Close the open wallet because the app is stopping: the tasks first,
    /// then the shutdown save, then the stores released. The same as
    /// wallet-rpc's `close_for_shutdown`. The save does not refuse over
    /// outstanding reservations (`Engine::persist_for_shutdown`): a process
    /// that is ending has no wallet to keep open. If a task still holds the
    /// engine, the save runs through a read guard and the stores close with
    /// the process. Either way the session holds no wallet after.
    pub async fn close_for_shutdown(&mut self) {
        let Some(shared) = self.engine.take() else {
            self.clear_open();
            return;
        };
        std::mem::take(&mut self.tasks).shutdown().await;
        StakeFacade::pause_stake(&shared).await;
        match Arc::try_unwrap(shared) {
            Ok(lock) => {
                let engine = lock.into_inner();
                log_shutdown_save(tokio::task::block_in_place(|| {
                    engine.persist_for_shutdown()
                }));
                engine.release().await;
            }
            Err(shared) => {
                let engine = shared.read().await;
                log_shutdown_save(tokio::task::block_in_place(|| {
                    engine.persist_for_shutdown()
                }));
                warn!("stopping: a task still held the wallet, so its stores close with the app");
            }
        }
        self.clear_open();
    }

    /// The one close sequence, shared by [`Self::close`] and the stake's
    /// reopen so the two cannot diverge (wallet-rpc's
    /// `take_and_close_tenant`). On `Ok` the engine has been saved and its
    /// stores released, and the session holds no engine; its name, path,
    /// network and node are left for the caller, which clears them or opens
    /// again.
    ///
    /// The order is what makes the close deterministic:
    ///
    /// 1. The tasks are shut down and awaited, the cadence driver first, so
    ///    serving is down and no leg holds the engine. The sync leg's
    ///    teardown stops its pass at a chunk boundary, keeping the chunks
    ///    it scanned, and a call waiting on it ends as stopped.
    /// 2. A stake still gathering its shards is paused, so nothing pays for
    ///    it while the wallet saves and closes. A close that does not finish
    ///    takes it up again with the staker scan ([`restart_tasks`]).
    /// 3. Only then can sole ownership be taken back.
    ///
    /// Every refusal after the engine is taken puts it back as the open
    /// wallet ([`Self::reinstate`]), indistinguishable from one never
    /// closed:
    ///
    /// - another task still holds it, such as a send's proof or a stake
    ///   being signed;
    /// - the save refuses, such as over a send built and not yet submitted.
    pub(super) async fn release_open(&mut self) -> Result<(), CloseRefused> {
        let shared = self.engine.take().ok_or(CloseRefused::NotOpen)?;
        std::mem::take(&mut self.tasks).shutdown().await;
        StakeFacade::pause_stake(&shared).await;
        let lock = match Arc::try_unwrap(shared) {
            Ok(lock) => lock,
            Err(shared) => {
                self.reinstate(shared).await;
                return Err(CloseRefused::InUse);
            }
        };
        let engine = lock.into_inner();
        if let Err(e) = tokio::task::block_in_place(|| engine.persist_for_close()) {
            // A raw wrap, not `into_shared`: the reinstate starts the
            // cadence driver for both refusals alike, and a second wrap
            // here would start a second one.
            self.reinstate(Arc::new(RwLock::new(engine))).await;
            return Err(CloseRefused::Save(map_open_err(e)));
        }
        // Awaited, not dropped: the next open, or the stake's reopen, opens
        // the same stores, and a store still held is refused, not waited on.
        engine.release().await;
        Ok(())
    }

    /// Put back an engine whose close did not finish, as the open wallet:
    /// the tasks the close shut down are started again. The cadence driver
    /// always starts ([`Engine::start_cadence`]), and with it the sync leg
    /// the close stopped; a scan or serving host that cannot start
    /// is logged, and the driver's serving leg tries again at the next
    /// block ([`restart_tasks`]). The session's name, path, network and
    /// node were never cleared.
    pub(super) async fn reinstate(&mut self, shared: SharedEngine) {
        let tasks = restart_tasks(&shared, &self.tor_file()).await;
        self.engine = Some(shared);
        self.tasks = tasks;
    }
}

/// Why [`EngineSession::release_open`] did not close the wallet. Every
/// refusal but `NotOpen` leaves the wallet open, its tasks running again.
#[derive(Debug)]
pub(super) enum CloseRefused {
    /// No wallet was open.
    NotOpen,
    /// Another task still held the engine: a send's proof, a stake being
    /// signed, a read in flight.
    InUse,
    /// The save refused, in the wallet contract's words: a send built and
    /// not submitted, or the file could not be written.
    Save(String),
}

impl CloseRefused {
    /// The refusal as one sentence. `doing` is what could not happen
    /// ("close", "close to stake"); `again` is what the person does once
    /// the cause has passed.
    pub(super) fn sentence(&self, doing: &str, again: &str) -> String {
        match self {
            Self::NotOpen => "No wallet is open".to_owned(),
            Self::InUse => format!(
                "the wallet could not {doing}: a send or a stake is still using it; \
                 it is still open — {again} once that finishes"
            ),
            Self::Save(why) => {
                format!("the wallet could not {doing} ({why}); it is still open — {again}")
            }
        }
    }
}

/// The shutdown save's outcome, logged: a process that is ending has no
/// one to return it to.
fn log_shutdown_save(saved: Result<(), shekyl_engine_core::OpenError>) {
    match saved {
        Ok(()) => tracing::info!("stopping: the wallet is saved and closed"),
        Err(error) => tracing::error!(
            %error,
            "stopping: saving the wallet failed; what was saved before stands"
        ),
    }
}
