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

//! The send flow — a feature module (rule 227), and the GUI's adoption of the
//! wallet contract's own three-step shape and names:
//!
//! `get_default_fee_priority` → `build_pending_tx` → `submit_pending_tx`
//! (or `discard_pending_tx`).
//!
//! What this replaces, and why. The one-shot `transfer` built and submitted in
//! a single call, and `estimate_fee` ran the FULL build — selection, `AssembleTx`,
//! FCMP++ proving, signing, reservation — on every 500 ms typing pause, then
//! discarded it. So every pause produced a complete signed transaction to the
//! typed address and amount; the fee the user saw belonged to a transaction
//! that was thrown away; `transfer` built a *different* one; and a submit-time
//! `ContentChanged` (the realized fee or change moved on re-anchor) was
//! resubmitted silently, with nobody on the other side of the consent the
//! engine exists to ask for.
//!
//! The invariant now: **one built transaction per user intent, and the fee the
//! user confirms is the fee of the transaction that ships.** The typing-time
//! figure is the daemon's tier quote for the canonical 2-in/2-out shape —
//! weight × rate, never a proof — fetched once per page, not per keystroke.
//! Review builds once and shows the exact fee. Confirm submits that
//! reservation with its `content_gen`. If the engine reports the content
//! changed, the reservation is discarded and rebuilt so the user re-confirms
//! numbers they can read: the engine exposes no view of a live reservation's
//! re-anchored fee, and asking for consent to a fee nobody can see would be the
//! one-shot defect with a button on it. Cancel, leaving the page, or closing the
//! window discards.
//!
//! Locking: the session's outer mutex is held only long enough to clone the
//! shared engine. The build and submit run under the engine's own read guard
//! (the same shape as wallet-rpc), so balance and status polling never wait
//! behind a proof.

use serde::Serialize;
use shekyl_engine_core::engine::{ReservationAfterSubmit, SubmitError};
use shekyl_engine_core::{
    FeePriority, InputCount, OutputCount, ReservationId, SubmitOutcome, TxDestination, TxRecipient,
    TxRequest,
};
use shekyl_wallet_contract::error::{WalletRpcError, WalletRpcErrorCode};
use tauri::State;

use crate::engine_session::SharedEngine;
use crate::state::AppState;
use crate::validate;
use shekyl_address::Network;
use shekyl_engine_state::PaymentRequestId;
use shekyl_units::AtomicUnitsString;

/// The wallet contract's vocabulary (`wallet_rpc.yaml`), so the page branches
/// on the same names the CLI and RPC clients see. Strings, not an enum, because
/// they cross the Tauri edge as the contract spells them.
pub mod contract {
    // Fee tiers are not listed here: their one spelling is the engine's
    // `FeePriority` (`economy`, `standard`, `high`; IG-Q52).

    /// Submit verdicts (`SubmitVerdictView`).
    pub const VERDICT_ACCEPTED: &str = "accepted";
    pub const VERDICT_ALREADY_IN_POOL: &str = "already-in-pool";
    pub const VERDICT_ALREADY_IN_CHAIN: &str = "already-in-chain";
    pub const VERDICT_QUEUED: &str = "queued";

    // Error names are not listed here: every one comes from
    // `shekyl_wallet_contract`, which owns the code table and the mapping of
    // each engine error onto it.
}

/// The shape the typing-time tier quote is priced for: one payment output and
/// its change, funded from two inputs — the canonical transfer, the same
/// default wallet-rpc's `get_default_fee_priority` uses when the caller gives
/// no shape.
const CANONICAL_INPUT_COUNT: usize = 2;
const CANONICAL_OUTPUT_COUNT: usize = 2;

/// The contract's tier names (`wallet_rpc.yaml`, `build_pending_tx.priority`):
/// `economy`, `standard`, `high`, lowercase, with one spelling each.
pub fn parse_priority(tier: &str) -> Result<FeePriority, SendError> {
    FeePriority::from_name(tier).ok_or_else(|| {
        SendError::invalid(format!(
            "unknown fee priority tier: {tier} (expected {})",
            FeePriority::NAMES.join(", ")
        ))
    })
}

/// `get_default_fee_priority` result: the daemon's tier quotes for the
/// canonical shape. An estimate for choosing a tier — never the fee the user
/// confirms; that comes from the build.
#[derive(Debug, Serialize)]
pub struct FeeTierQuote {
    pub economy: AtomicUnitsString,
    pub standard: AtomicUnitsString,
    pub high: AtomicUnitsString,
    pub tree_depth: u8,
}

/// `build_pending_tx` result: the reservation the user is asked to confirm.
/// Only what consent is about — the exact fee for this transaction, and the
/// generation it was reviewed at.
#[derive(Debug, Serialize)]
pub struct BuiltPendingTx {
    /// Opaque reservation handle (`ReservationId::raw` as a decimal string).
    pub pending_tx_id: String,
    /// The exact fee of this transaction.
    pub fee: AtomicUnitsString,
    /// Pass back as `seen_gen` on submit.
    pub content_gen: u64,
}

/// `submit_pending_tx` success verdict, 1:1 with the contract's
/// `SubmitVerdictView` strings.
#[derive(Debug, Serialize)]
pub struct SubmitResult {
    pub tx_hash: String,
    pub verdict: &'static str,
    /// `false` when the send went out and stands but the wallet could not
    /// save what the node's verdict changed (shekyl-core A19). The send is
    /// not undone; the next save writes it.
    pub verdict_saved: bool,
    /// Present iff `verdict` is `already-in-chain`: the daemon-claimed height,
    /// display metadata only — refresh remains the settlement authority.
    pub confirmed_height: Option<u64>,
}

/// Where a reservation stands after a send command failed, for the page:
/// the engine's [`ReservationAfterSubmit`], one for one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Reservation {
    /// Still the page's: nothing was sent. It submits again or discards.
    Held,
    /// The daemon may have it: the engine holds it, and the page lets go.
    InFlight,
    /// Released, or none was touched.
    Gone,
}

impl From<ReservationAfterSubmit> for Reservation {
    fn from(after: ReservationAfterSubmit) -> Self {
        match after {
            ReservationAfterSubmit::Held => Self::Held,
            ReservationAfterSubmit::InFlight => Self::InFlight,
            ReservationAfterSubmit::Gone => Self::Gone,
        }
    }
}

/// The typed error the send commands reject with. `code` and `message` are
/// the wallet contract's (`shekyl_wallet_contract`: the same mapping the
/// wallet RPC answers with), so the page branches on the same vocabulary the
/// CLI and RPC clients see, and every cause has its own code. `reservation`
/// tells the page where the reservation stands: one it still holds it keeps,
/// to submit again or discard (forgetting it would leave the inputs locked
/// with nothing to release them); one in flight it lets go and never
/// discards, since it may already be on the network.
#[derive(Debug, Serialize)]
pub struct SendError {
    pub code: &'static str,
    pub message: String,
    pub reservation: Reservation,
    /// The contract's `data` when the code carries any (`WALLET_BEHIND`'s
    /// `blocks_behind`, for one).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
}

impl SendError {
    /// A request the page itself got wrong: the contract's code, with the
    /// GUI's own wording of what to fix.
    fn invalid(message: String) -> Self {
        Self {
            code: WalletRpcErrorCode::InvalidParams.name(),
            message,
            reservation: Reservation::Gone,
            data: None,
        }
    }

    fn wallet_closed() -> Self {
        Self::from_contract(WalletRpcError::WalletClosed, Reservation::Gone)
    }

    /// The contract's answer for a failure, with where the reservation
    /// stands.
    fn from_contract(err: WalletRpcError, reservation: Reservation) -> Self {
        Self {
            code: err.code().name(),
            message: crate::contract_error::wallet_message(&err),
            data: err.data(),
            reservation,
        }
    }

    /// [`Self::from_contract`] for a step that reads the address: a refused
    /// address is said in the wallet's words, for the wallet's network.
    fn from_contract_on(err: WalletRpcError, reservation: Reservation, wallet: Network) -> Self {
        Self {
            code: err.code().name(),
            message: crate::contract_error::contract_message_on(&err, wallet),
            data: err.data(),
            reservation,
        }
    }

    /// A failed submit: the contract's answer, and where the reservation
    /// stands, which the engine alone answers
    /// (`SubmitError::reservation_after`, exhaustive over its arms). The
    /// wallet re-derives none of it.
    fn from_submit(err: SubmitError) -> Self {
        let after = err.reservation_after().into();
        Self::from_contract(err.into(), after)
    }
}

fn parse_pending_tx_id(s: &str) -> Result<ReservationId, SendError> {
    let raw: u64 = s
        .parse()
        .map_err(|_| SendError::invalid("pending_tx_id must be a decimal reservation id".into()))?;
    Ok(ReservationId::from_raw(raw))
}

/// Clone the shared engine out from under the session lock, so the caller can
/// drop that lock before doing anything slow.
pub(crate) async fn shared_engine(state: &AppState) -> Result<SharedEngine, SendError> {
    if !*state.wallet_open.read().await {
        return Err(SendError::wallet_closed());
    }
    let eng = state.engine.lock().await;
    eng.shared_engine().ok_or_else(SendError::wallet_closed)
}

#[tauri::command]
pub async fn get_default_fee_priority(
    state: State<'_, AppState>,
) -> Result<FeeTierQuote, SendError> {
    let shared = shared_engine(&state).await?;
    let engine = shared.read().await;
    let quote = engine
        .quote_fee_tiers(
            InputCount::clamped(CANONICAL_INPUT_COUNT),
            OutputCount::clamped(CANONICAL_OUTPUT_COUNT),
        )
        .await
        .map_err(|e| SendError::from_contract(e.into(), Reservation::Gone))?;
    Ok(FeeTierQuote {
        economy: quote.economy.into(),
        standard: quote.standard.into(),
        high: quote.high.into(),
        tree_depth: quote.tree_depth,
    })
}

/// The payment request a send answers, from the `rid` of the pasted
/// `shekyl:` link (`parse_uri`): the contract's `PaymentRequestId`, through
/// the id type's own grammar (`^[1-9][0-9]*$`, u48). A value the label cannot
/// echo is refused with the other invalid inputs, never dropped to a
/// sentinel the payer did not ask for.
fn parse_rid(rid: &str) -> Result<PaymentRequestId, SendError> {
    rid.parse::<PaymentRequestId>()
        .map_err(|_| SendError::invalid("The payment link's request id is not valid.".into()))
}

/// What `build_pending_tx` was asked to send, every field checked, so a
/// malformed request is refused for its shape whatever the wallet's state.
fn tx_request(
    network: Network,
    address: String,
    amount: AtomicUnitsString,
    priority: &str,
    rid: Option<&str>,
) -> Result<TxRequest, SendError> {
    // Empty or over-long text is the page's own mistake, in its own words;
    // an address core refuses is answered for its class.
    validate::validate_address(&address, network).map_err(|err| match err {
        WalletRpcError::InvalidParams(words) => SendError::invalid(words),
        refused => SendError::from_contract_on(refused, Reservation::Gone, network),
    })?;
    let amount = amount.to_atomic_units();
    validate::validate_amount(amount.to_raw()).map_err(SendError::invalid)?;
    let priority = parse_priority(priority)?;
    let rid = rid.map(parse_rid).transpose()?;
    Ok(TxRequest {
        recipients: vec![TxRecipient {
            destination: TxDestination::Address(address),
            amount_atomic_units: amount,
            rid,
        }],
        priority,
    })
}

#[tauri::command]
pub async fn build_pending_tx(
    state: State<'_, AppState>,
    address: String,
    amount: AtomicUnitsString,
    priority: String,
    rid: Option<String>,
) -> Result<BuiltPendingTx, SendError> {
    let network = crate::engine_session::map_network(state.network().await);
    let request = tx_request(network, address, amount, &priority, rid.as_deref())?;
    let gated = crate::at_tip::reached(shared_engine(&state).await?)
        .await
        .map_err(|e| SendError::from_contract(e, Reservation::Gone))?;
    let engine = gated
        .read()
        .await
        .map_err(|e| SendError::from_contract(e, Reservation::Gone))?;
    let pending = engine
        .build_pending_tx(&request)
        .await
        .map_err(|e| SendError::from_contract_on(e.into(), Reservation::Gone, network))?;
    Ok(BuiltPendingTx {
        pending_tx_id: pending.id.raw().to_string(),
        fee: pending.fee_atomic_units.into(),
        content_gen: pending.content_gen,
    })
}

#[tauri::command]
pub async fn submit_pending_tx(
    state: State<'_, AppState>,
    pending_tx_id: String,
    seen_gen: u64,
) -> Result<SubmitResult, SendError> {
    let id = parse_pending_tx_id(&pending_tx_id)?;
    let shared = shared_engine(&state).await?;
    let engine = shared.read().await;
    match engine.submit_pending_tx(id, seen_gen).await {
        Ok(receipt) => {
            let outcome = receipt.outcome;
            let (verdict, confirmed_height) = match &outcome {
                SubmitOutcome::Accepted { .. } => (contract::VERDICT_ACCEPTED, None),
                SubmitOutcome::AlreadyInPool { .. } => (contract::VERDICT_ALREADY_IN_POOL, None),
                SubmitOutcome::AlreadyInChain { height, .. } => {
                    (contract::VERDICT_ALREADY_IN_CHAIN, Some(*height))
                }
                // Delivered and not judged yet: the engine holds the send as
                // an accepted one and collects the verdict itself.
                SubmitOutcome::Queued { .. } => (contract::VERDICT_QUEUED, None),
            };
            Ok(SubmitResult {
                tx_hash: outcome.hash().to_string(),
                verdict,
                verdict_saved: receipt.verdict_saved,
                confirmed_height,
            })
        }
        // Where the reservation stands is the engine's answer: one gone has
        // released its locks, so the wallet discards nothing on its behalf.
        Err(err) => Err(SendError::from_submit(err)),
    }
}

#[tauri::command]
pub async fn discard_pending_tx(
    state: State<'_, AppState>,
    pending_tx_id: String,
) -> Result<(), SendError> {
    let id = parse_pending_tx_id(&pending_tx_id)?;
    let shared = shared_engine(&state).await?;
    let engine = shared.read().await;
    // A refused discard leaves the reservation where it was: the page's.
    engine
        .discard_pending_tx(id)
        .map_err(|e| SendError::from_contract(e.into(), Reservation::Held))
}

#[cfg(test)]
mod tests {
    use super::*;
    use shekyl_units::AtomicUnits;

    /// Every field of a send is checked when its request is made, before the
    /// wallet is asked anything: a malformed one is never answered as a
    /// wallet catching up. Red edit: drop any one check in `tx_request`.
    #[test]
    fn a_malformed_send_is_refused_for_its_shape() {
        let address = shekyl_address::ShekylAddress::new(
            shekyl_address::Network::Testnet,
            [1; 32],
            [2; 32],
            [3; shekyl_address::MSG_SIGN_PK_LEN],
            [5; shekyl_address::CLAIM_ANCHOR_LEN],
            vec![4; shekyl_address::PQC_PAYLOAD_LEN],
        )
        .encode()
        .expect("an address");
        let made = |address: &str, amount: u64, priority: &str, rid: Option<&str>| {
            tx_request(
                shekyl_address::Network::Testnet,
                address.to_owned(),
                AtomicUnits::from_raw(amount).into(),
                priority,
                rid,
            )
        };
        let good = made(&address, 1, FeePriority::NAMES[0], Some("7")).expect("a whole request");
        assert_eq!(good.recipients[0].rid, Some(PaymentRequestId(7)));
        // An address core refuses carries its class's code and the wallet's
        // sentence for it, not the page's INVALID_PARAMS.
        let damaged = shekyl_address::AddressClass::Damaged;
        let err = made("nowhere", 1, FeePriority::NAMES[0], None).expect_err("address: accepted");
        assert_eq!(
            err.code,
            WalletRpcError::Address { class: damaged }.code().name()
        );
        assert_eq!(
            err.message,
            crate::contract_error::address_sentence(damaged, shekyl_address::Network::Testnet)
        );
        // An empty address is the page's mistake, said in the GUI's words.
        let err = made("", 1, FeePriority::NAMES[0], None).expect_err("empty: accepted");
        assert_eq!(err.code, WalletRpcErrorCode::InvalidParams.name());
        assert_eq!(err.message, "Address must not be empty");
        for (what, refused) in [
            ("amount", made(&address, 0, FeePriority::NAMES[0], None)),
            ("priority", made(&address, 1, "SOON", None)),
            (
                "request id",
                made(&address, 1, FeePriority::NAMES[0], Some("07")),
            ),
        ] {
            let err = refused.err().unwrap_or_else(|| panic!("{what}: accepted"));
            assert_eq!(err.code, WalletRpcErrorCode::InvalidParams.name(), "{what}");
        }
    }

    /// The link's request id is validated at this adapter before any build:
    /// the contract grammar and the u48 bound, refused as `INVALID_PARAMS`.
    #[test]
    fn a_links_request_id_is_refused_unless_the_label_can_echo_it() {
        assert_eq!(parse_rid("1").unwrap(), PaymentRequestId(1));
        assert_eq!(
            parse_rid("281474976710655").unwrap(),
            PaymentRequestId((1u64 << 48) - 1)
        );
        for bad in [
            "0",
            "01",
            "+1",
            "-1",
            "abc",
            "1.5",
            "",
            "281474976710656",
            "18446744073709551616",
        ] {
            let err = parse_rid(bad).unwrap_err();
            assert_eq!(
                err.code,
                WalletRpcErrorCode::InvalidParams.name(),
                "{bad:?}"
            );
            assert_eq!(err.reservation, Reservation::Gone);
        }
    }

    #[test]
    fn tiers_are_the_contracts_names_and_nothing_else() {
        assert!(matches!(
            parse_priority("economy"),
            Ok(FeePriority::Economy)
        ));
        assert!(matches!(
            parse_priority("standard"),
            Ok(FeePriority::Standard)
        ));
        assert!(matches!(parse_priority("high"), Ok(FeePriority::High)));
        // One spelling per tier: the uppercase names, the retired
        // `priority`, and anything else are refused.
        for bad in [
            "STANDARD", "Standard", "PRIORITY", "priority", "", "FAST", "2",
        ] {
            let err = parse_priority(bad).unwrap_err();
            assert_eq!(err.code, WalletRpcErrorCode::InvalidParams.name(), "{bad}");
        }
    }

    /// The page never sees a JSON number for an amount: the DTOs the send
    /// commands return carry every atomic value as the contract's decimal
    /// string, so a fee above 2^53 reaches JS exactly.
    #[test]
    fn every_atomic_amount_on_the_wire_is_a_decimal_string() {
        const BEYOND_DOUBLE: u64 = (1u64 << 53) + 1;
        let built = serde_json::to_value(BuiltPendingTx {
            pending_tx_id: "42".into(),
            fee: AtomicUnits::from_raw(BEYOND_DOUBLE).into(),
            content_gen: 0,
        })
        .unwrap();
        assert_eq!(built["fee"], "9007199254740993");
        assert_eq!(built["pending_tx_id"], "42");
        assert_eq!(built["content_gen"], 0);

        let quote = serde_json::to_value(FeeTierQuote {
            economy: AtomicUnits::from_raw(1).into(),
            standard: AtomicUnits::from_raw(2).into(),
            high: AtomicUnits::from_raw(BEYOND_DOUBLE).into(),
            tree_depth: 6,
        })
        .unwrap();
        assert_eq!(quote["economy"], "1");
        assert_eq!(quote["high"], "9007199254740993");
        assert_eq!(quote["tree_depth"], 6);
    }

    #[test]
    fn pending_tx_id_is_the_decimal_reservation_id() {
        assert_eq!(
            parse_pending_tx_id("42").unwrap(),
            ReservationId::from_raw(42)
        );
        assert_eq!(parse_pending_tx_id("x").unwrap_err().code, "INVALID_PARAMS");
    }
}
