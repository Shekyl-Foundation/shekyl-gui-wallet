/**
 * Why an archive could not be drawn, read from the wallet contract's
 * refusal (`get_shard_view`). Each state has its own next step, so each is
 * its own kind: wait for a block, wait for a holder, or try again.
 */

/** A failed fetch: what was tried, and how each attempt ended. */
export interface FetchFailure {
  /** The wallet's own summary, in plain words. */
  summary: string;
  /** Distinct holders asked. */
  holders: number;
  /** Requests made; asking one holder again is another attempt. */
  attempts: number;
  /** How each attempt ended, in the order they were made. */
  outcomes: string[];
}

/** What the contract's outcome words mean to a person. */
const OUTCOME_WORDS: Readonly<Record<string, string>> = {
  timeout: "timed out",
  unreachable: "could not be reached",
  "cut-short": "the connection dropped partway",
  "tor-down": "this node's Tor was not running",
  missing: "did not have this archive",
  refused: "refused the request",
  faulted: "had a fault of its own",
  unsigned: "sent no signature",
  malformed: "sent a reply that could not be read",
  "bad-countersignature": "sent a signature that did not check",
  mismatch: "sent data that did not match the archive",
};

/**
 * One attempt's outcome in plain words. A word this build does not know
 * still counts as an attempt that failed; the summary says what happened.
 */
export function outcomeWords(outcome: string): string {
  return Object.hasOwn(OUTCOME_WORDS, outcome) ? OUTCOME_WORDS[outcome] : "failed for another reason";
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function dataOf(err: unknown): Record<string, unknown> {
  const data = typeof err === "object" && err !== null ? (err as { data?: unknown }).data : undefined;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
}

/** The fetch failure in a `SHARD_UNAVAILABLE` refusal, or `null` when it carries none. */
export function fetchFailure(err: unknown): FetchFailure | null {
  const { holders, attempts, outcomes, detail } = dataOf(err);
  if (!isCount(holders) || !isCount(attempts) || typeof detail !== "string") return null;
  if (!Array.isArray(outcomes) || !outcomes.every((o): o is string => typeof o === "string")) return null;
  return { summary: detail, holders, attempts, outcomes };
}

/** When a `SHARD_NOT_FINAL` refusal says the archive is final, or `null`. */
export function finality(err: unknown): { finalHeight: number; currentHeight: number } | null {
  const { final_height, current_height } = dataOf(err);
  return isCount(final_height) && isCount(current_height)
    ? { finalHeight: final_height, currentHeight: current_height }
    : null;
}

/** "3 attempts, 2 holders": attempts and holders are separate counts. */
export function triedWords({ holders, attempts }: FetchFailure): string {
  const some = (n: number, noun: string) => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;
  return `${some(attempts, "attempt")}, ${some(holders, "holder")}`;
}
