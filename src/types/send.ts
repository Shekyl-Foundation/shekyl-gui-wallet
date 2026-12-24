/**
 * Wire types for the send flow — the wallet contract's names, not the GUI's.
 *
 * Every atomic amount here is a decimal string (`AtomicUnitsString` in the
 * contract): a JS `number` cannot hold all `u64` values, and a fee or amount
 * rounded at the Tauri edge would defeat the one invariant this flow exists
 * for — the fee the user confirms is the fee that ships. Format with
 * `formatSkl`, parse with `parseSkl`, never through `Number`.
 */

import { catchingUp, catchingUpWords } from "../lib/catchingUp";
export type AtomicUnitsString = string;

/** `get_default_fee_priority`: tier quotes for the canonical 2-in/2-out shape. */
export interface FeeTierQuote {
  economy: AtomicUnitsString;
  standard: AtomicUnitsString;
  high: AtomicUnitsString;
  tree_depth: number;
}

/** The fee tiers, lowercase, one spelling each (IG-Q52). */
export type FeePriorityTier = "economy" | "standard" | "high";

/** The tier a send uses when the user picks none. */
export const DEFAULT_TIER: FeePriorityTier = "standard";

/** `build_pending_tx`: the reservation the user is asked to confirm. */
export interface BuiltPendingTx {
  pending_tx_id: string;
  /** The exact fee of this transaction. */
  fee: AtomicUnitsString;
  /** Pass back as `seenGen` on submit. */
  content_gen: number;
}

/**
 * `queued`: the node has the transaction and has not checked it yet (it is
 * behind the chain, or busy). The wallet holds it as an accepted send and
 * collects the node's answer itself.
 */
export type SubmitVerdict = "accepted" | "already-in-pool" | "already-in-chain" | "queued";

/** `submit_pending_tx` success. */
export interface SubmitResult {
  tx_hash: string;
  verdict: SubmitVerdict;
  /** False when the send went out and stands but the wallet could not save the node's answer. */
  verdict_saved: boolean;
  confirmed_height: number | null;
}

/** The typed rejection every send command uses. `code` is the contract's name. */
export interface SendError {
  code: string;
  message: string;
  /**
   * Where the reservation stands, as the engine says:
   * - `held`: still the page's; nothing was sent. Keep it, to confirm again
   *   once the cause is fixed or to cancel. Forgetting it would leave its
   *   inputs locked with nothing to release them.
   * - `in-flight`: the daemon may have it. Let go, and never discard it.
   * - `gone`: released, or none was touched.
   */
  reservation: "held" | "in-flight" | "gone";
  /**
   * The contract's `data`, when the code carries any. `cause` is why the node
   * refused a `SUBMIT_REJECTED` send. It picks the advice, never what the
   * page does with the reservation.
   */
  data?: { cause?: unknown };
}

export function isSendError(e: unknown): e is SendError {
  return (
    typeof e === "object" &&
    e !== null &&
    typeof (e as SendError).code === "string" &&
    typeof (e as SendError).reservation === "string"
  );
}

export function sendErrorMessage(e: unknown): string {
  const waiting = catchingUp(e);
  if (waiting) return catchingUpWords(waiting);
  return isSendError(e) ? e.message : String(e);
}

/**
 * The chain moved under a reservation the user was reviewing. Shared by
 * Send and stake funding: both confirm one built transaction.
 */
export const CONTENT_CHANGED_NOTICE =
  "The chain moved while you were reviewing and the transaction's fee or change " +
  "would have differed. It has been rebuilt — please check the figures again before confirming.";

/**
 * A submit your node took and that stands, whose answer the wallet could
 * not save (`verdict_saved: false`): it must not be sent again, and the
 * wallet asks about it when it reopens if it stops before its next save.
 * It says the node has it, not that it left: `verdict_saved` is about the
 * wallet's file, and an accepted send may still wait on the node for Tor.
 * Said after the verdict wherever a verdict is shown (Send, a stake's
 * funding).
 */
export const VERDICT_NOT_SAVED =
  "Your node has it: do not send it again. The wallet could not save your node's answer; it will on its next save, and if it stops first it will ask you about this send when it reopens.";

/** `VERDICT_NOT_SAVED` for a result whose answer was not saved, else `null`. */
export function verdictNotSaved(r: SubmitResult): string | null {
  return r.verdict_saved ? null : VERDICT_NOT_SAVED;
}

/** A submit that may be on the network. Never discarded: that could spend twice. */
const IN_FLIGHT_ADVICE = "Refresh your balance and check Transactions before trying again.";

/** A submit that sent nothing; the reservation is still the page's. */
const HELD_ADVICE = "Nothing was sent. Confirm to try again, or cancel to release the funds.";

/**
 * A held send the node refused over the block it was built against. Each is
 * mended by waiting, and confirming at once meets the same refusal.
 */
const HELD_ADVICE_BY_CAUSE = new Map<unknown, string>([
  [
    "stale_root",
    "Nothing was sent. Wait until the top of the wallet says Synced, then confirm again, or cancel to release the funds.",
  ],
  [
    "reference_too_recent",
    "Nothing was sent. Wait a few minutes, then confirm again, or cancel to release the funds.",
  ],
  [
    "reference_not_found",
    "Nothing was sent. Your node may be behind: wait until it has caught up, then confirm again, or cancel to release the funds.",
  ],
]);

/** A send the node refused for good. The wallet has let its funds go. */
const REFUSED_ADVICE = "Nothing was sent, and the funds are released. Review the payment again to rebuild it.";

/** Refused because something else spends the same money: that may be this payment, sent before. */
const SPENT_ELSEWHERE_ADVICE =
  "Nothing was sent. Refresh your balance and check Transactions before you pay again: this payment may already have gone.";

/** `message` as a sentence. The contract's start in lower case and end with no full stop. */
function sentence(message: string): string {
  const text = message.trim();
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
}

/**
 * A failed submit for a person: why, in core's words, then what to do. Where
 * the reservation stands decides which advice can be true; the node's cause
 * only makes it fit. A cause this wallet does not know gets the general one.
 */
export function submitFailureWords(e: unknown): string {
  if (!isSendError(e)) return sendErrorMessage(e);
  const cause = e.data?.cause;
  switch (e.reservation) {
    case "held":
      return `${sentence(e.message)} ${HELD_ADVICE_BY_CAUSE.get(cause) ?? HELD_ADVICE}`;
    case "in-flight":
      return `${sentence(e.message)} ${IN_FLIGHT_ADVICE}`;
    case "gone":
      if (e.code !== "SUBMIT_REJECTED") return sendErrorMessage(e);
      return `${sentence(e.message)} ${cause === "double_spend_conflict" ? SPENT_ELSEWHERE_ADVICE : REFUSED_ADVICE}`;
  }
}

/** Cancel could not release the reservation. It is still this page's. */
export const RELEASE_FAILED_ADVICE =
  "The reservation could not be released; your funds stay reserved until it is. Try Cancel again.";
