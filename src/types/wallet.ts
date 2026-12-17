import { hasRecoveryPhraseShape } from "../constants/wallet";

export interface WalletFileInfo {
  name: string;
  path: string;
  modified: number;
}

/** The contract's `CapabilityMode`. `FULL` is the only capability. */
export type CapabilityMode = "FULL";

export type WalletNetwork = "MAINNET" | "TESTNET" | "STAGENET";

/** The contract's `WalletHandle`: returned by every lifecycle call that leaves a wallet open. */
export interface WalletHandle {
  name: string;
  capability: CapabilityMode;
  network: WalletNetwork;
  /**
   * Present when a restore used a floor above genesis, or when open rebuilt
   * the ledger (including a zero floor). Absent on create, on a genesis
   * restore, and on a cache-hit open.
   */
  restore_height_hint?: number;
}

/** `open_wallet` / `restore_wallet`. The address comes from `get_primary_address`. */
export interface OpenedWallet {
  wallet: WalletHandle;
}

/**
 * `OpenRefusalKind` in `src-tauri/src/engine_errors.rs`. One list, so a new
 * kind fails [`openRefusalAction`] until someone names the action it takes.
 */
const OPEN_REFUSAL_KINDS = [
  "earlier_release",
  "version_unsupported",
  "wrong_password",
  "other",
] as const;

export type OpenRefusalKind = (typeof OPEN_REFUSAL_KINDS)[number];

/**
 * Why `open_wallet` refused. `message` is the sentence to show, for every
 * kind. The page reads `kind` only to choose the next action.
 */
export interface OpenRefusal {
  kind: OpenRefusalKind;
  message: string;
}

function isOpenRefusalKind(kind: unknown): kind is OpenRefusalKind {
  return (
    typeof kind === "string" &&
    (OPEN_REFUSAL_KINDS as readonly string[]).includes(kind)
  );
}

/**
 * A rejected `open_wallet` as an [`OpenRefusal`]. Anything without a known
 * `kind` is `other`, keeping its `message` when it has one (a transport
 * error is an object with a message and no kind).
 */
export function asOpenRefusal(e: unknown): OpenRefusal {
  if (typeof e === "object" && e !== null) {
    const { kind, message } = e as { kind?: unknown; message?: unknown };
    if (typeof message === "string") {
      if (isOpenRefusalKind(kind)) {
        return { kind, message };
      }
      return { kind: "other", message };
    }
  }
  return { kind: "other", message: String(e) };
}

/**
 * The one thing the Unlock page offers besides `message`.
 *
 * `new_wallet` replaces the password hint: those words cannot bring an
 * earlier release's file back. `restore` replaces it too: the file is not
 * locked by a forgotten password, and the recovery phrase is the way back.
 * `password_hint` is every other refusal, and the page when nothing has
 * been refused yet.
 */
export type OpenRefusalAction = "new_wallet" | "restore" | "password_hint";

/** The action for this refusal. No refusal keeps the password hint. */
export function openRefusalAction(
  refusal: OpenRefusal | null,
): OpenRefusalAction {
  switch (refusal?.kind) {
    case "earlier_release":
      return "new_wallet";
    case "version_unsupported":
      return "restore";
    case "wrong_password":
    case "other":
    case undefined:
      return "password_hint";
  }
}

/**
 * Wire object `create_wallet` returns. The contract carries the backup once,
 * as `mnemonic` — the seed's 24 BIP-39 words, on every network.
 * [`createdWalletFromWire`] is what the app holds.
 */
export interface CreatedWalletWire {
  wallet: WalletHandle;
  mnemonic?: string;
  /** The height the new wallet's scan starts at, as core chose it. */
  restore_height: number;
}

/** `create_wallet` after the wire object has been checked: the 24-word phrase. */
export interface CreatedWallet {
  wallet: WalletHandle;
  mnemonic: string;
}

/** Shown when create succeeded but the backup was not a 24-word phrase. */
export const CREATED_WALLET_BACKUP_UNUSABLE =
  "The new wallet did not return a usable backup. Do not continue — without the backup the funds cannot be recovered.";

/**
 * Accept the contract object only when its backup is a 24-word phrase. A
 * missing, empty or short phrase is a contract violation, refused whatever
 * the handle's network.
 */
export function createdWalletFromWire(wire: CreatedWalletWire): CreatedWallet {
  const mnemonic = wire.mnemonic?.trim() ?? "";
  if (!hasRecoveryPhraseShape(mnemonic)) {
    throw new Error(CREATED_WALLET_BACKUP_UNUSABLE);
  }
  return { wallet: wire.wallet, mnemonic };
}

export type WalletPhase =
  | "loading"
  | "no_wallet"
  | "select_wallet"
  | "unlock"
  | "ready";

export interface WalletState {
  phase: WalletPhase;
  walletFiles: WalletFileInfo[];
  walletName: string | null;
  error: string | null;
}

/** `get_primary_address`: one address, no index — Shekyl has no subaddresses. */
export interface PrimaryAddress {
  address: string;
}
