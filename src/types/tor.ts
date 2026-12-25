/**
 * The node's Tor state for the page (`get_tor_status`, the app's command;
 * `src-tauri/src/tor_status.rs`).
 */

/** What happens to a transaction this wallet sends through the node now. */
export type Sends = "hidden" | "held" | "open-network" | "offline" | "unknown" | "withheld";

/** A fix the person takes in the wallet: its act is a button beside core's words. */
export type ActFixKeyword = "restore-managed" | "operator" | "clearnet-on" | "clearnet-only";

/**
 * A fix the person takes outside the wallet (shekyl-core #2056): install or
 * upgrade the system's Tor package, or upgrade Shekyl. Core's words say
 * what to do, and the wallet shows them with no act.
 */
export type OutsideFixKeyword = "system-package" | "upgrade-shekyl";

/** A fix the node's read offers, by core's keyword and in core's words. */
export interface OfferedFix {
  keyword: ActFixKeyword | OutsideFixKeyword;
  sentence: string;
}

/** Whether the wallet has an act for this fix. */
export function isActFix(keyword: OfferedFix["keyword"]): keyword is ActFixKeyword {
  return keyword !== "system-package" && keyword !== "upgrade-shekyl";
}

export interface TorRead {
  /** Whether the node showed its Tor state. */
  shown: boolean;
  /** Core's rendering, verbatim; or that the state is withheld. */
  text: string;
  /** Whether core's rendering of `text` includes the clock sentence. */
  names_clock: boolean;
  sends: Sends;
  /** The fixes the read offers, in its order. */
  fixes: OfferedFix[];
}

/**
 * The Tor fix in force, as the wallet's settings keep it
 * (`src-tauri/src/tor_fix.rs`). `null` is the node's defaults with the
 * bundled Tor.
 */
export type TorFix =
  | { fix: "restore-managed"; tor_file: string }
  | { fix: "operator"; tor_socks: string }
  | { fix: "clearnet-on" }
  | { fix: "clearnet-only" };
