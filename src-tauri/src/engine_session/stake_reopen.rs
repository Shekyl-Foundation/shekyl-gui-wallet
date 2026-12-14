// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Reopen a wallet so its first stake can arm the persona scan.
//!
//! The catch-up started at open holds the engine, so it is finished before
//! the reopen takes the engine. Every path that leaves the wallet open
//! starts that scan again: the persona scan and the chain scan are
//! different work, and cancelling one does not replace the other. Every
//! such path starts core's cadence driver again too, and the reopen shuts
//! it down, waiting for it to exit, before it takes the engine.

use std::sync::Arc;

use shekyl_engine_core::{Credentials, Engine, OpenedEngine, SoloSigner};
use shekyl_engine_file::SafetyOverrides;
use tokio::sync::RwLock;
use tracing::warn;
use zeroize::Zeroizing;

use crate::engine_daemon::{make_daemon, EngineNode};
use crate::engine_errors::map_open_err;
use shekyl_engine_core::Network;

use super::{
    arm_intent_scan, restart_tasks, serve_or_leave_it_to_the_driver, wrap_and_start_tasks,
    EngineSession, OpenTasks, SharedEngine,
};

impl EngineSession {
    /// The open wallet's password check: `password` against the sealed keys
    /// of the handle that is already open, a wrong one refusing with the
    /// wallet still open.
    pub(super) async fn verify_password(&self, password: &[u8]) -> Result<(), String> {
        // The check reads a snapshot of the sealed bytes from the handle
        // that is already open — no second file read, no lock to take — and
        // the read guard is released before the verify, because verifying
        // runs the full Argon2id KDF and a reopen after it needs sole
        // ownership of the engine. Same shape as `shekyl-wallet-rpc`'s
        // stake choreography.
        let envelope = {
            let shared = self
                .engine
                .as_ref()
                .ok_or_else(|| "No wallet is open".to_string())?;
            let engine = shared.read().await;
            engine.file().sealed_keys_envelope()
        };
        tokio::task::block_in_place(|| envelope.verify_password(password)).map_err(|e| match e {
            shekyl_engine_file::WalletFileError::Envelope(_) => "incorrect password".to_string(),
            other => format!("password verification failed: {other}"),
        })
    }

    /// SA-R1-a: close, reopen with first-stake intent, start P-scan. The
    /// caller has checked `password` ([`Self::verify_password`]), so a typo
    /// can never log the operator out.
    pub(super) async fn reopen_with_stake_intent(
        &mut self,
        base: &std::path::Path,
        network: Network,
        daemon_node: &EngineNode,
        name: &str,
        password: Zeroizing<Vec<u8>>,
        slot: u32,
    ) -> Result<SharedEngine, String> {
        let daemon = make_daemon(daemon_node, network).await?;
        let tor_file = self.tor_file();

        // The catch-up started at open holds the engine. It has to release
        // that hold before the reopen can take the engine for itself.
        self.finish_catch_up().await;

        // Close current session (persist + task shutdown, the cadence
        // driver and its serving host first).
        let shared = self
            .engine
            .take()
            .ok_or_else(|| "No wallet is open".to_string())?;
        std::mem::take(&mut self.tasks).shutdown().await;
        let lock = Arc::try_unwrap(shared).map_err(|_| {
            "cannot re-open for staking: wallet engine still in use by another task".to_string()
        })?;
        let engine = lock.into_inner();
        if let Err(e) = tokio::task::block_in_place(|| engine.persist_for_close()) {
            // Restore open without intent. The chain scan starts again:
            // finishing it above was only so this reopen could take the engine.
            let shared = Arc::new(RwLock::new(engine));
            let tasks = restart_tasks(&shared, &tor_file).await;
            self.remember_open(
                name,
                base.to_path_buf(),
                network,
                daemon_node,
                shared,
                tasks,
            );
            self.begin_catch_up().await;
            return Err(format!(
                "the wallet could not close to stake ({e}); it is still open — stake again"
            ));
        }
        // Awaited, not dropped: the reopen below opens the same stores, and
        // a store still held is refused, not waited on.
        engine.release().await;

        let reopened = tokio::task::block_in_place(|| {
            let creds = Credentials::password_only(password.as_slice());
            Engine::<SoloSigner>::open_full_with_stake_intent(
                base,
                &creds,
                network,
                daemon,
                SafetyOverrides::none(),
                slot,
            )
        });

        let engine = match reopened {
            Ok(OpenedEngine::Loaded(w)) | Ok(OpenedEngine::Restored { wallet: w, .. }) => w,
            Err(e) => {
                // Best-effort plain reopen so the user is not logged out.
                let restore = async {
                    let pw = Zeroizing::new(password.as_slice().to_vec());
                    let daemon = make_daemon(daemon_node, network).await?;
                    let creds = Credentials::password_only(pw.as_slice());
                    let opened = tokio::task::block_in_place(|| {
                        Engine::<SoloSigner>::open_full(
                            base,
                            &creds,
                            network,
                            daemon,
                            SafetyOverrides::none(),
                        )
                    })
                    .map_err(map_open_err)?;
                    Ok::<_, String>(match opened {
                        OpenedEngine::Loaded(w) | OpenedEngine::Restored { wallet: w, .. } => w,
                    })
                }
                .await;
                return match restore {
                    // The plain reopen is an open, so it starts the tasks as
                    // an open does, and refuses as an open does.
                    Ok(w) => match wrap_and_start_tasks(w, &tor_file).await {
                        Ok((shared, tasks)) => {
                            self.remember_open(
                                name,
                                base.to_path_buf(),
                                network,
                                daemon_node,
                                shared,
                                tasks,
                            );
                            self.begin_catch_up().await;
                            Err(format!(
                                "the wallet could not reopen to stake ({e}); it is still open — stake again"
                            ))
                        }
                        // The tasks could not start, so this open does not
                        // stand. The wrap has released the stores already: a
                        // dropped engine leaves them locked and the next open
                        // is refused.
                        Err(scan_err) => {
                            self.clear_open();
                            Err(format!(
                                "the wallet could not reopen to stake ({e}) nor open again ({scan_err}); \
                                 open the wallet again"
                            ))
                        }
                    },
                    Err(restore_err) => {
                        self.clear_open();
                        Err(format!(
                            "the wallet could not reopen to stake ({e}) nor open again ({restore_err}); \
                             open the wallet again"
                        ))
                    }
                };
            }
        };

        // On-demand scan under intent. A dark scan leaves the wallet open:
        // the next stake finds no scan and reopens. A target that cannot
        // be built is that same dark scan — the node is an input to it. The
        // cadence driver and the serving host run either way: they are not
        // the scan's, and the reopen took down the serving host an earlier
        // stake had, so a stake already bonded is served again whatever the
        // scan does. Serving is best-effort here, so a serving host that
        // does not start cannot block the stake the person is making; the
        // driver's serving leg tries again at the next block.
        let (shared, cadence) = engine.into_shared(&tor_file);
        let scan = arm_intent_scan(&shared).await;
        serve_or_leave_it_to_the_driver(&shared, &cadence, &tor_file).await;
        match scan {
            Ok(handle) => {
                let tasks = OpenTasks {
                    cadence: Some(cadence),
                    pscan: Some(handle),
                };
                self.remember_open(
                    name,
                    base.to_path_buf(),
                    network,
                    daemon_node,
                    shared.clone(),
                    tasks,
                );
                self.begin_catch_up().await;
                Ok(shared)
            }
            Err(e) => {
                warn!(
                    error = %e,
                    "first-stake intent reopen: P-scan failed; wallet open without scan"
                );
                let tasks = OpenTasks {
                    cadence: Some(cadence),
                    pscan: None,
                };
                self.remember_open(
                    name,
                    base.to_path_buf(),
                    network,
                    daemon_node,
                    shared,
                    tasks,
                );
                self.begin_catch_up().await;
                Err(format!(
                    "the stake's scan did not start ({e}); the wallet is still open — stake again"
                ))
            }
        }
    }
}
