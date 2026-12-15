import { createContext } from "react";
import type {
  WalletPhase,
  WalletFileInfo,
  OpenedWallet,
  CreatedWallet,
} from "../types/wallet";

/** What a lock did: closed the wallet, or left it open and said why. */
export type LockOutcome = { locked: true } | { locked: false; refusal: string };

export interface WalletContextValue {
  phase: WalletPhase;
  walletFiles: WalletFileInfo[];
  walletName: string | null;
  error: string | null;

  openWallet: (filename: string, password: string) => Promise<OpenedWallet>;
  createWallet: (name: string, password: string) => Promise<CreatedWallet>;
  /**
   * The contract's `restore_wallet(name, password, mnemonic, restore_height)`.
   * `mnemonic` is the seed backup: its 24 BIP-39 words, on every network.
   */
  restoreWallet: (
    name: string,
    password: string,
    mnemonic: string,
    restoreHeight?: number,
  ) => Promise<OpenedWallet>;
  /**
   * Close the open wallet. A close that cannot finish (a send or a stake
   * still using the wallet, a send built and not submitted) leaves it open,
   * and the outcome carries the backend's sentence for the page to show.
   */
  lockWallet: () => Promise<LockOutcome>;
  setPhase: (phase: WalletPhase) => void;

  /**
   * Currently active wallet directory, as a display string. Updated
   * whenever the Advanced directory picker or reset is used.
   */
  walletDir: string | null;
  /**
   * Set when the persisted custom wallet directory was unreachable at
   * startup (permission denied, target is a file, etc.) and the app
   * silently fell back to the platform default. The UI uses this to
   * show a "your custom location is unavailable" banner; cleared once
   * the user picks a new (working) directory or resets to default.
   */
  walletDirFallbackFrom: string | null;
  /**
   * Override the wallet directory. Creates the directory if it does not
   * exist (mkdir -p semantics). Returns the canonical display path.
   */
  setCustomWalletDir: (dir: string) => Promise<string>;
  /**
   * Reset to the default: the current network's own folder,
   * `wallets/<network>` in the per-account root.
   */
  resetWalletDir: () => Promise<string>;
  /** Re-read the current directory from the backend into `walletDir`. */
  refreshWalletDir: () => Promise<string>;
  /**
   * The network changed before a wallet was open: re-read the folder (each
   * network has its own), its wallets, and the phase they call for.
   */
  networkChanged: () => Promise<void>;
}

/**
 * Tauri command response for `get_wallet_dir`. The backend now returns
 * a struct so it can surface the soft "fell back from override"
 * warning alongside the active directory. `fallback_from` is omitted
 * (undefined) when no fallback occurred.
 */
export interface WalletDirResponse {
  dir: string;
  fallback_from?: string;
}

export const WalletContext = createContext<WalletContextValue>({
  phase: "loading",
  walletFiles: [],
  walletName: null,
  error: null,

  openWallet: () => Promise.reject(new Error("Not initialized")),
  createWallet: () => Promise.reject(new Error("Not initialized")),
  restoreWallet: () => Promise.reject(new Error("Not initialized")),
  lockWallet: () => Promise.reject(new Error("Not initialized")),
  setPhase: () => {},

  walletDir: null,
  walletDirFallbackFrom: null,
  setCustomWalletDir: () => Promise.reject(new Error("Not initialized")),
  resetWalletDir: () => Promise.reject(new Error("Not initialized")),
  refreshWalletDir: () => Promise.reject(new Error("Not initialized")),
  networkChanged: () => Promise.resolve(),
});
