// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! The wallet's catch-up after it is open.
//!
//! Create, restore, open, and a stake reopen that leaves the wallet open
//! all start this scan and return. The handle stays here so closing the
//! window cancels it instead of waiting for the chain. A scan that has
//! finished is joined by the status read: a node the wallet refuses closes
//! the wallet through the same close as a person locking it.

use shekyl_engine_core::engine::refresh::RefreshHandle;
use shekyl_engine_core::{Engine, RefreshError, RefreshOptions};
use tracing::warn;

use crate::engine_errors::{is_identity_refusal, map_refresh_err};

use super::SharedEngine;

pub(super) struct CatchUp {
    handle: Option<RefreshHandle>,
}

impl CatchUp {
    pub(super) fn new() -> Self {
        Self { handle: None }
    }

    pub(super) fn is_running(&self) -> bool {
        self.handle.as_ref().is_some_and(RefreshHandle::is_running)
    }

    /// Cancel any scan already running, then start one on `shared`. A
    /// failure to start is logged: the wallet is already open, and the
    /// next refresh retries.
    pub(super) async fn begin(&mut self, shared: Option<SharedEngine>) {
        self.finish().await;
        let Some(shared) = shared else {
            return;
        };
        match Engine::start_refresh(shared, RefreshOptions::default()).await {
            Ok(handle) => self.handle = Some(handle),
            Err(e) => warn!(error = %map_refresh_err(e), "catch-up after open did not start"),
        }
    }

    /// Cancel the catch-up, if one is running, and wait until its task
    /// has released the engine. The wait is the current batch.
    pub(super) async fn finish(&mut self) {
        if let Some(handle) = self.handle.take() {
            handle.cancel();
            match handle.join().await {
                Ok(_) => {}
                Err(e) if is_identity_refusal(&e) => {
                    warn!(error = %map_refresh_err(e), "catch-up refused the node");
                }
                Err(RefreshError::Cancelled) => {}
                Err(e) => warn!(error = %map_refresh_err(e), "catch-up after open failed"),
            }
        }
    }

    /// `true` when the scan has finished and the node is one this wallet
    /// refuses. The handle is joined either way once the scan is done, so
    /// a later close does not wait for it. A scan still running is left
    /// alone.
    pub(super) async fn refused_identity(&mut self) -> bool {
        let Some(result) = self.take_if_finished().await else {
            return false;
        };
        match result {
            Err(e) if is_identity_refusal(&e) => {
                warn!(error = %map_refresh_err(e), "catch-up refused the node");
                true
            }
            Err(RefreshError::Cancelled) | Ok(_) => false,
            Err(e) => {
                warn!(error = %map_refresh_err(e), "catch-up after open failed");
                false
            }
        }
    }

    /// Join a scan that has already finished. A scan still running, or
    /// none, stays where it is.
    async fn take_if_finished(
        &mut self,
    ) -> Option<Result<shekyl_engine_core::RefreshSummary, RefreshError>> {
        if self.handle.as_ref().is_none_or(RefreshHandle::is_running) {
            return None;
        }
        Some(self.handle.take()?.join().await)
    }
}
