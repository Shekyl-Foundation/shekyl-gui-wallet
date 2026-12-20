// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
//
// Redistribution and use in source and binary forms, with or without modification, are
// permitted provided that the following conditions are met:
//
// 1. Redistributions of source code must retain the above copyright notice, this list of
//    conditions and the following disclaimer.
//
// 2. Redistributions in binary form must reproduce the above copyright notice, this list
//    of conditions and the following disclaimer in the documentation and/or other
//    materials provided with the distribution.
//
// 3. Neither the name of the copyright holder nor the names of its contributors may be
//    used to endorse or promote products derived from this software without specific
//    prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
// EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
// MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL
// THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
// PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
// STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF
// THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

#![deny(unsafe_code)]

use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::Manager;

mod account_root;
mod at_tip;
mod balance;
mod chain_constants;
mod chain_reads;
mod clipboard;
mod commands;
mod contract_error;
mod daemon_connection;
mod daemon_manager;
mod daemon_rpc;
mod drain_balance;
mod engine_daemon;
mod engine_errors;
mod engine_session;
mod features;
#[cfg(test)]
mod grant_reach_tests;
mod gui_config;
mod lifecycle;
#[cfg(test)]
mod live_daemon_tests;
#[cfg(test)]
mod live_miner_tests;
#[cfg(test)]
mod live_own_node_tests;
#[cfg(test)]
mod live_tor_fix_tests;
mod main_window;
mod message_signing;
mod mining;
#[cfg(feature = "multisig")]
mod multisig;
mod node_commands;
mod node_launch;
mod node_link;
mod proof_file;
mod proofs;
mod receiving;
mod remote_node;
mod seed_phrase;
mod send;
mod shard_coverage;
mod shard_visual;
mod stake_request;
mod staking_actions;
mod staking_view;
mod state;
mod tor_fix;
mod tor_status;
mod transfer_history;
mod transfer_lookup;
mod tx_journal;
mod validate;
mod wallet_care;
mod wallet_name;
mod wallet_status;
#[cfg(test)]
mod wire_vectors;

/// The wallet's name as a program: the panic hook's line and the refusal
/// to start begin with it.
const PROGRAM: &str = "shekyl-wallet";

/// The status the wallet exits with when it cannot harden its process,
/// core's `EXIT_FAILED` for the same refusal.
const EXIT_NOT_HARDENED: i32 = 1;

/// Persist the open wallet and ask the node to stop. Runs off the window
/// thread: that thread waiting on the catch-up is what the desktop reports
/// as the wallet having stopped responding.
///
/// The app is ending, so this is the shutdown close, not a lock: it saves
/// whatever is outstanding and never keeps the wallet open
/// ([`engine_session::EngineSession::close_for_shutdown`]).
async fn release_window<R: tauri::Runtime>(window: &tauri::Window<R>) {
    let app_state: tauri::State<'_, state::AppState> = window.state();
    app_state.engine.lock().await.close_for_shutdown().await;
    let dm: tauri::State<'_, Arc<daemon_manager::DaemonManager>> = window.state();
    dm.inner().clone().shutdown().await;
}

pub fn run() {
    // The first statement, before the root is made, a window opened or a
    // wallet unlocked: no core, no same-account tracer, and the panic hook
    // (shekyl-core `shekyl_process::start`, DC-Q21, DC-F46). This process
    // holds keys, so one that cannot apply the hardening does not start. A
    // closed standard error must not turn the refusal into a panic.
    if let Err(e) = shekyl_process::start(PROGRAM) {
        drop(writeln!(
            std::io::stderr(),
            "{PROGRAM}: process hardening {e}; not starting"
        ));
        std::process::exit(EXIT_NOT_HARDENED);
    }
    // The per-account root first, as the node makes it: the settings and
    // the wallets are made inside it, and only when it was made with its
    // protections.
    let root = account_root::AccountRoot::ensure();
    // The network the person chose last, or mainnet on a fresh install.
    let settings = gui_config::Store::in_root(&root);
    let startup_network = settings.load().startup_network();
    // The GUI's settings directory in the per-account root (core rule 83
    // IG-13), never Tauri's config folder: without a root (no home, or one
    // the start could not make) the node says it has nowhere to keep its
    // settings, and why.
    let config_dir = root.settings_dir();
    // The window's web view keeps its data in the root too, never in
    // Tauri's app-data folder.
    let webview_dir = main_window::webview_dir_in(&root);
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        // The network is read before anything starts: the node starts on
        // it, and no node runs on another network first.
        .manage(state::AppState::on(startup_network, settings, root))
        .manage(clipboard::ClipboardOwner::new())
        .setup(move |app| {
            let resource_dir = app.path().resource_dir();
            if let Err(e) = &resource_dir {
                // Without the resource directory the wallet cannot name its
                // Tor; the daemon then searches for one and announces what
                // it found.
                tracing::warn!("no resource directory for the bundled Tor: {e}");
            }
            let env = daemon_manager::LaunchEnv::bundled(resource_dir.ok().as_deref());
            // A stake's serving host runs the same Tor as the node, named
            // before the window opens, so no wallet opens before it is.
            engine_session::name_serving_tor(
                &app.state::<state::AppState>().tor_file,
                env.tor_file.clone(),
            );
            main_window::open(app, webview_dir.clone())?;
            let dm = daemon_manager::DaemonManager::new(config_dir, env);
            app.manage(dm.clone());

            let network = startup_network;
            tauri::async_runtime::spawn(async move {
                dm.start(network).await;
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Daemon / chain
            wallet_status::get_wallet_status,
            daemon_connection::get_chain_health,
            daemon_connection::set_daemon_connection,
            daemon_connection::import_node_bundle,
            daemon_connection::node_access,
            daemon_connection::reconnect_node,
            daemon_connection::daemon_connection_disclosures,
            commands::get_pqc_status,
            commands::get_security_status,
            features::get_feature_flags,
            clipboard::copy_to_clipboard,
            clipboard::clear_clipboard,
            // Mining
            chain_constants::get_chain_constants,
            mining::get_mining_status,
            mining::set_mining_address,
            mining::start_mining_cmd,
            mining::stop_mining_cmd,
            // Wallet startup
            commands::check_wallet_files,
            commands::check_wallet_dir,
            commands::set_wallet_dir,
            commands::reset_wallet_dir,
            commands::get_wallet_dir,
            // Wallet lifecycle
            lifecycle::create_wallet,
            lifecycle::open_wallet,
            lifecycle::close_wallet,
            lifecycle::restore_wallet,
            commands::get_staker_status,
            stake_request::stake_quote,
            stake_request::stake,
            stake_request::stake_confirm,
            stake_request::stake_cancel,
            staking_actions::drain,
            staking_actions::unstake,
            staking_actions::collect_unstaked,
            proofs::get_tx_proof,
            proofs::check_tx_proof,
            proofs::get_reserve_proof,
            proofs::check_reserve_proof,
            message_signing::sign_message,
            message_signing::verify_message,
            wallet_care::refresh,
            wallet_care::rescan_blockchain,
            wallet_care::change_password,
            tx_journal::set_tx_note,
            tx_journal::get_tx_note,
            tx_journal::abandon_tx,
            transfer_lookup::get_transfer_by_id,
            // Wallet data
            chain_reads::get_balance,
            chain_reads::get_drain_balance,
            chain_reads::get_staking_view,
            commands::get_primary_address,
            send::get_default_fee_priority,
            send::build_pending_tx,
            send::submit_pending_tx,
            send::discard_pending_tx,
            transfer_history::get_transfers,
            // Receiving: payment requests and the shekyl: URI (contract names).
            // `make_uri` is the contract's freeform composer; this GUI shows
            // the stored link from the list instead, so it is not registered.
            receiving::create_payment_request,
            receiving::list_payment_requests,
            receiving::parse_uri,
            // Shards and staking: daemon coverage (app shell) + the contract's
            // get_shard_view, drawn here (SHARD_VIEW_FETCH.md SV-D)
            shard_coverage::list_shards,
            shard_coverage::get_shard_view,
            // PQC Multisig — only under the `multisig` cargo feature (see multisig.rs)
            #[cfg(feature = "multisig")]
            multisig::create_multisig_group,
            #[cfg(feature = "multisig")]
            multisig::get_multisig_info,
            #[cfg(feature = "multisig")]
            multisig::sign_multisig_partial,
            #[cfg(feature = "multisig")]
            multisig::export_group_descriptor,
            #[cfg(feature = "multisig")]
            multisig::import_group_descriptor,
            #[cfg(feature = "multisig")]
            multisig::export_signing_request_file,
            #[cfg(feature = "multisig")]
            multisig::import_signing_request_file,
            #[cfg(feature = "multisig")]
            multisig::export_signature_response_file,
            // Daemon lifecycle
            node_commands::daemon_status,
            node_commands::get_daemon_settings,
            node_commands::set_daemon_settings,
            node_commands::replace_found_node,
            node_commands::start_node,
            node_commands::force_stop_node,
            node_commands::stop_waiting_for_node,
            node_commands::set_tor_fix,
            tor_status::get_tor_status,
        ])
        .on_window_event({
            // One close. A second click, and the destroy that follows the
            // exit, must not start another.
            let closing = Arc::new(AtomicBool::new(false));
            move |window, event| match event {
                // The window thread returns at once. Waiting here for the
                // catch-up is the freeze: the desktop then says the wallet
                // has stopped responding, and the only way out is a force
                // quit. The window is hidden so it is already gone, and the
                // scan is cancelled on the runtime before the wallet is
                // written and the node is asked to stop.
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    if closing.swap(true, Ordering::AcqRel) {
                        return;
                    }
                    clipboard::clear_on_window_destroy(window.app_handle());
                    let _ = window.hide();
                    let window = window.clone();
                    tauri::async_runtime::spawn(async move {
                        release_window(&window).await;
                        window.app_handle().exit(0);
                    });
                }
                // A destroy that did not come through the close request
                // (the process is already leaving). Persist on this thread
                // so the write finishes before exit. The scan is cancelled
                // first, so this is one batch, not the rest of the chain.
                tauri::WindowEvent::Destroyed => {
                    if closing.swap(true, Ordering::AcqRel) {
                        return;
                    }
                    clipboard::clear_on_window_destroy(window.app_handle());
                    tauri::async_runtime::block_on(release_window(window));
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Shekyl Wallet");
}
