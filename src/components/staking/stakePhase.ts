import type { StakeChoice, StakeQuote, StakeResult } from "../../types/staking";

/**
 * Where the Stake card is. A quote and a stake in flight each carry the
 * choice that asked, and a stake in flight keeps that quote until the call
 * settles. A different choice drops a quote: the terms are a reading of the
 * chain at one moment, so coming back to the same shards asks again.
 */
export type StakePhase =
  | { kind: "compose"; fault: string | null }
  | { kind: "quoting"; choice: StakeChoice }
  | { kind: "terms"; choice: StakeChoice; quote: StakeQuote; fault: string | null }
  | { kind: "staking"; choice: StakeChoice; quote: StakeQuote }
  | { kind: "saved"; result: StakeResult; bondFrom: number | null };

/** What a finished stake did to the terms it was sent on. */
export type StakeSettlement =
  | { kind: "saved"; result: StakeResult; bondFrom: number | null }
  /** The terms still hold. A wrong password is this. */
  | { kind: "keep"; fault: string }
  /** The terms cannot be had again. A fee that rose is this. */
  | { kind: "drop"; fault: string };

export const COMPOSE: StakePhase = { kind: "compose", fault: null };

/** The two choices are the same request. The caller sorts a shard list. */
export function sameChoice(a: StakeChoice, b: StakeChoice): boolean {
  if ("amount" in a && "amount" in b) return a.amount === b.amount;
  if ("archival_size" in a && "archival_size" in b) return a.archival_size === b.archival_size;
  if ("shard" in a && "shard" in b) {
    return a.shard.length === b.shard.length && a.shard.every((id, index) => id === b.shard[index]);
  }
  return false;
}

function matches(held: StakeChoice, live: StakeChoice | null): boolean {
  return live !== null && sameChoice(held, live);
}

/**
 * A displayed quote, and a quote still being read, belong to one choice.
 * Any other choice drops them. A stake in flight is left as it is: its
 * terms stay up until the call settles, whichever shards are picked now.
 */
export function choiceMoved(phase: StakePhase, choice: StakeChoice | null): StakePhase {
  if (phase.kind === "terms" && !matches(phase.choice, choice)) {
    return { kind: "compose", fault: phase.fault };
  }
  if (phase.kind === "quoting" && !matches(phase.choice, choice)) {
    return COMPOSE;
  }
  return phase;
}

export function beginQuote(choice: StakeChoice): StakePhase {
  return { kind: "quoting", choice };
}

/** The quote is shown only while that request is still the one in flight. */
export function quoteAnswered(phase: StakePhase, choice: StakeChoice, quote: StakeQuote): StakePhase {
  if (phase.kind === "quoting" && sameChoice(phase.choice, choice)) {
    return { kind: "terms", choice, quote, fault: null };
  }
  return phase;
}

/** A refused quote is said only while that request is still the one in flight. */
export function quoteRefused(phase: StakePhase, choice: StakeChoice, fault: string): StakePhase {
  if (phase.kind === "quoting" && sameChoice(phase.choice, choice)) {
    return { kind: "compose", fault };
  }
  return phase;
}

export function beginStake(phase: StakePhase): StakePhase {
  if (phase.kind !== "terms") return phase;
  return { kind: "staking", choice: phase.choice, quote: phase.quote };
}

/** Applied only to the stake that is in flight. */
export function stakeSettled(phase: StakePhase, settlement: StakeSettlement): StakePhase {
  if (phase.kind !== "staking") return phase;
  switch (settlement.kind) {
    case "saved":
      return { kind: "saved", result: settlement.result, bondFrom: settlement.bondFrom };
    case "keep":
      return { kind: "terms", choice: phase.choice, quote: phase.quote, fault: settlement.fault };
    case "drop":
      return { kind: "compose", fault: settlement.fault };
  }
}

/** Editing the form returns to compose, unless a quote or a stake is in flight. */
export function edited(phase: StakePhase): StakePhase {
  if (phase.kind === "quoting" || phase.kind === "staking") return phase;
  return COMPOSE;
}
