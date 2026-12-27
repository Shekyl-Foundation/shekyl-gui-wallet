// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Input validation for Tauri bridge commands.
//!
//! Every command that accepts user input must validate before it reaches
//! the Engine backend. A malformed destination address or amount that slips
//! through is a correctness hazard at best and a denial-of-service at worst.

use shekyl_address::{Network, PaymentAddress};
use shekyl_wallet_contract::error::WalletRpcError;

const MAX_WALLET_NAME_LEN: usize = 255;
const MAX_PASSWORD_LEN: usize = 1024;

/// An address this wallet can pay on `network`.
///
/// Empty or over-long text is the page's own mistake (`INVALID_PARAMS`).
/// Anything else core refuses comes back as its class
/// ([`WalletRpcError::Address`]), whose code and sentence say what the
/// person holding the address should do: the network is core's to compare,
/// and the display form is refused as a form that cannot be paid.
pub fn validate_address(address: &str, network: Network) -> Result<PaymentAddress, WalletRpcError> {
    if address.is_empty() {
        return Err(WalletRpcError::InvalidParams(
            "Address must not be empty".into(),
        ));
    }
    if address.len() > 4096 {
        return Err(WalletRpcError::InvalidParams("Address is too long".into()));
    }
    PaymentAddress::decode(address, network)
        .map_err(|err| WalletRpcError::Address { class: err.class() })
}

/// Validate a transfer amount (in atomic units).
pub fn validate_amount(amount: u64) -> Result<(), String> {
    if amount == 0 {
        return Err("Amount must be greater than zero".into());
    }
    Ok(())
}

/// Validate a wallet filename **after** it has been normalized by
/// [`crate::wallet_name::sanitize`].
///
/// Filename policy (path-separator rejection, leading-dot stripping,
/// Windows-reserved-char replacement, null-byte rejection, Unicode-
/// letter preservation) is owned entirely by `sanitize` —
/// see its rustdoc for the full set. By the time a name reaches this
/// function it is already filesystem-safe; the only failure modes left
/// are "input collapsed to empty" and "input exceeds
/// [`MAX_WALLET_NAME_LEN`]".
///
/// Callers must wrap raw user input as:
///
/// ```text
/// let sanitized = wallet_name::sanitize(&raw);
/// validate::validate_wallet_name(&sanitized)?;
/// ```
///
/// Passing raw (unsanitized) input here means accepting whatever the
/// user typed and letting `sanitize`'s policy do the work; this
/// function is intentionally permissive about ASCII shape so that a
/// previously-stored wallet whose name uses an idiosyncratic character
/// set still loads.
pub fn validate_wallet_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("Wallet name must not be empty".into());
    }
    if name.len() > MAX_WALLET_NAME_LEN {
        return Err(format!(
            "Wallet name too long (max {MAX_WALLET_NAME_LEN} chars)"
        ));
    }
    Ok(())
}

/// Screen untrusted password text before it becomes a credential.
///
/// Length cap and no NUL. A passing value is still just text: the caller
/// wraps it in `Zeroizing` at the moment it is used. The parameter is
/// `password_text` so this screen is not itself a use of a credential.
pub fn validate_password(password_text: &str) -> Result<(), String> {
    if password_text.len() > MAX_PASSWORD_LEN {
        return Err(format!("Password too long (max {MAX_PASSWORD_LEN} chars)"));
    }
    if password_text.contains('\0') {
        return Err("Password must not contain null bytes".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract_error::{address_sentence, contract_message_on};
    use shekyl_address::{
        AddressClass, ShekylAddress, CLAIM_ANCHOR_LEN, MSG_SIGN_PK_LEN, PQC_PAYLOAD_LEN,
    };

    /// What the page would show for refusing `address` on testnet.
    fn said(address: &str) -> String {
        contract_message_on(
            &validate_address(address, Network::Testnet).unwrap_err(),
            Network::Testnet,
        )
    }

    fn testnet_address() -> ShekylAddress {
        ShekylAddress::new(
            Network::Testnet,
            [1; 32],
            [2; 32],
            [3; MSG_SIGN_PK_LEN],
            [5; CLAIM_ANCHOR_LEN],
            vec![4; PQC_PAYLOAD_LEN],
        )
    }

    fn class_of(address: &str, network: Network) -> Option<AddressClass> {
        match validate_address(address, network) {
            Err(WalletRpcError::Address { class }) => Some(class),
            _ => None,
        }
    }

    #[test]
    fn reject_empty_address() {
        assert!(matches!(
            validate_address("", Network::Testnet),
            Err(WalletRpcError::InvalidParams(_))
        ));
    }

    #[test]
    fn reject_oversized_address() {
        let long = "a".repeat(5000);
        assert!(matches!(
            validate_address(&long, Network::Testnet),
            Err(WalletRpcError::InvalidParams(_))
        ));
    }

    /// A full address of the wallet's network is one it can pay; the same
    /// address is refused on another network, its display form is refused as
    /// a form that cannot be paid, and one changed character is damage. Each
    /// refusal carries its class's own sentence. Red edits: decode without
    /// the network, or with `ShekylAddress::decode` (the display form passes).
    #[test]
    fn an_address_is_refused_by_its_class() {
        let full = testnet_address().encode().expect("an address");
        assert!(validate_address(&full, Network::Testnet).is_ok());
        assert_eq!(
            class_of(&full, Network::Mainnet),
            Some(AddressClass::WrongNetwork)
        );
        let display = testnet_address()
            .encode_classical_display()
            .expect("a display form");
        assert_eq!(
            class_of(&display, Network::Testnet),
            Some(AddressClass::DisplayOnly)
        );
        let mut changed: Vec<char> = full.chars().collect();
        let at = changed.len() / 4;
        changed[at] = if changed[at] == 'q' { 'p' } else { 'q' };
        let changed: String = changed.into_iter().collect();
        assert_eq!(
            class_of(&changed, Network::Testnet),
            Some(AddressClass::Damaged)
        );
        assert_eq!(
            said(&changed),
            address_sentence(AddressClass::Damaged, Network::Testnet)
        );
        // The whole address in capitals is its own class; on another
        // network it is that network's refusal first.
        let shouted = full.to_uppercase();
        assert_eq!(
            class_of(&shouted, Network::Testnet),
            Some(AddressClass::Uppercase)
        );
        assert_eq!(
            class_of(&shouted, Network::Mainnet),
            Some(AddressClass::WrongNetwork)
        );
    }

    #[test]
    fn reject_zero_amount() {
        assert!(validate_amount(0).is_err());
    }

    #[test]
    fn accept_nonzero_amount() {
        assert!(validate_amount(1).is_ok());
        assert!(validate_amount(u64::MAX).is_ok());
    }

    #[test]
    fn reject_empty_wallet_name() {
        // Post-sanitize empty (e.g. all-forbidden input like "////")
        // surfaces here as the empty-string check.
        assert!(validate_wallet_name("").is_err());
    }

    #[test]
    fn reject_oversize_wallet_name() {
        let long = "a".repeat(MAX_WALLET_NAME_LEN + 1);
        assert!(validate_wallet_name(&long).is_err());
    }

    #[test]
    fn accept_valid_wallet_name() {
        assert!(validate_wallet_name("my_wallet").is_ok());
        assert!(validate_wallet_name("MyWallet").is_ok());
        assert!(validate_wallet_name("café_wallet").is_ok());
    }

    // Path-separator / leading-dot / null-byte rejection now lives in
    // `wallet_name::sanitize` (single source of truth). The tests for
    // those behaviours have moved to `src/wallet_name.rs`:
    //
    //   - sanitize_replaces_path_separators
    //   - sanitize_strips_leading_dots
    //   - sanitize_replaces_null_bytes
    //   - sanitize_strips_windows_reserved_chars
    //   - sanitize_output_contains_only_allowed_chars (proptest)
    //
    // Production code paths in `commands.rs` already pipe raw user
    // input through `sanitize` *before* calling `validate_wallet_name`,
    // so the policy is enforced end-to-end.

    #[test]
    fn reject_null_in_password() {
        assert!(validate_password("pass\0word").is_err());
    }

    // ── Gate 6: Canary-based secret leak detection ──
    //
    // These tests plant known canary byte patterns in input fields that could
    // plausibly be secrets, feed them to validation functions that reject them,
    // and assert the returned error strings contain NONE of the canaries.
    // This catches secrets leaking through debug-print, format strings, or
    // error message interpolation.

    const CANARY_HEX: &str = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
    const CANARY_SHORT: &str = "deadbeef";

    fn assert_no_canary(err: &str, canaries: &[&str]) {
        for canary in canaries {
            assert!(
                !err.to_lowercase().contains(&canary.to_lowercase()),
                "error message leaked canary '{}' in: {}",
                canary,
                err
            );
        }
    }

    #[test]
    fn address_error_does_not_leak_input() {
        let bad_addr = format!("shekyl1{CANARY_HEX}");
        let err = said(&bad_addr);
        assert_no_canary(&err, &[CANARY_HEX, CANARY_SHORT]);
    }

    #[test]
    fn wallet_name_error_does_not_leak_canary() {
        // `validate_wallet_name` only rejects empty / oversize after
        // `wallet_name::sanitize` has scrubbed path traversal,
        // separators, null bytes, etc. (see this module's rustdoc).
        // The leak-canary guarantee remains: the oversize error
        // message does not echo any of the input back to the caller.
        let evil = format!("{}{CANARY_HEX}", "X".repeat(MAX_WALLET_NAME_LEN));
        let err = validate_wallet_name(&evil).unwrap_err();
        assert_no_canary(&err, &[CANARY_HEX, CANARY_SHORT, "XXXXX"]);
    }

    #[test]
    fn password_null_error_does_not_leak_content() {
        let evil_pass = format!("{CANARY_SHORT}\0rest_of_password");
        let err = validate_password(&evil_pass).unwrap_err();
        assert_no_canary(&err, &[CANARY_SHORT, "rest_of_password"]);
    }

    #[test]
    fn oversized_address_error_does_not_leak_content() {
        let big = "X".repeat(5000);
        let err = said(&big);
        assert!(
            !err.contains("XXXXX"),
            "error leaked oversized input content"
        );
    }

    #[test]
    fn adversarial_format_string_in_address() {
        let evil = "shekyl1%s%s%s%n%n%n{:?}{{}}";
        let err = said(evil);
        assert!(!err.contains("%n"), "format string injection not sanitized");
        assert!(!err.contains("{:?}"), "Rust debug format specifier leaked");
    }

    // ── Proptest: fuzz validators never panic or leak input ──

    mod prop {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            #[test]
            fn validate_address_never_panics(s in "\\PC{0,5000}") {
                let _ = validate_address(&s, Network::Testnet);
            }

            #[test]
            fn validate_amount_never_panics(a: u64) {
                let _ = validate_amount(a);
            }

            #[test]
            fn validate_wallet_name_never_panics(s in "\\PC{0,500}") {
                let _ = validate_wallet_name(&s);
            }

            #[test]
            fn validate_password_never_panics(s in "\\PC{0,2000}") {
                let _ = validate_password(&s);
            }

            #[test]
            fn error_messages_never_contain_full_input(s in "[a-f0-9]{64,128}") {
                if let Err(e) = validate_address(&s, Network::Testnet) {
                    let e = contract_message_on(&e, Network::Testnet);
                    assert!(
                        !e.contains(&s),
                        "address error leaked full input"
                    );
                }
                if let Err(e) = validate_wallet_name(&s) {
                    assert!(
                        !e.contains(&s),
                        "wallet_name error leaked full input"
                    );
                }
            }
        }
    }
}
