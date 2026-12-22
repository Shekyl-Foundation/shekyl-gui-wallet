import { describe, expect, it } from "vitest";
import {
  beginQuote,
  beginStake,
  choiceMoved,
  COMPOSE,
  edited,
  quoteAnswered,
  quoteRefused,
  sameChoice,
  stakeSettled,
  type StakePhase,
} from "../stakePhase";
import type { StakeChoice, StakeQuote } from "../../../types/staking";
import WIRE from "../../../test/stakeWire.json";

const QUOTE = WIRE.quote as StakeQuote;
const AMOUNT: StakeChoice = { amount: "9" };
const SHARDS: StakeChoice = { shard: [7] };
const MORE: StakeChoice = { shard: [2, 7] };

const terms = (choice: StakeChoice, fault: string | null = null): StakePhase => ({
  kind: "terms",
  choice,
  quote: QUOTE,
  fault,
});

describe("sameChoice", () => {
  it("matches a choice to itself and not to another way", () => {
    expect(sameChoice(AMOUNT, { amount: "9" })).toBe(true);
    expect(sameChoice(AMOUNT, { amount: "8" })).toBe(false);
    expect(sameChoice(SHARDS, MORE)).toBe(false);
    expect(sameChoice({ archival_size: 15 }, { archival_size: 15 })).toBe(true);
    expect(sameChoice(AMOUNT, SHARDS)).toBe(false);
  });
});

describe("choiceMoved", () => {
  // Red edit: hide the quote and show it again when the selection returns.
  it("drops a quote when the choice changes, and coming back does not restore it", () => {
    const dropped = choiceMoved(terms(SHARDS), MORE);
    expect(dropped).toEqual(COMPOSE);
    expect(choiceMoved(dropped, SHARDS)).toEqual(COMPOSE);
  });

  it("drops an in-flight quote the same way, and keeps a stake that is already sent", () => {
    expect(choiceMoved(beginQuote(SHARDS), MORE)).toEqual(COMPOSE);
    const staking = beginStake(terms(SHARDS));
    expect(choiceMoved(staking, MORE)).toBe(staking);
  });

  it("keeps a refusal when the terms are dropped", () => {
    expect(choiceMoved(terms(SHARDS, "incorrect password"), null)).toEqual({
      kind: "compose",
      fault: "incorrect password",
    });
  });
});

describe("a quote in flight", () => {
  it("is shown only while that request is still current", () => {
    const quoting = beginQuote(SHARDS);
    expect(quoteAnswered(quoting, SHARDS, QUOTE)).toEqual(terms(SHARDS));
    expect(quoteAnswered(COMPOSE, SHARDS, QUOTE)).toBe(COMPOSE);
    expect(quoteRefused(quoting, SHARDS, "nothing yet")).toEqual({ kind: "compose", fault: "nothing yet" });
    expect(quoteRefused(beginQuote(MORE), SHARDS, "nothing yet").kind).toBe("quoting");
  });
});

describe("stakeSettled", () => {
  const staking = beginStake(terms(SHARDS));

  it("keeps the terms for a wrong password and drops them when the fee rose", () => {
    expect(stakeSettled(staking, { kind: "keep", fault: "incorrect password" })).toEqual(
      terms(SHARDS, "incorrect password"),
    );
    expect(stakeSettled(staking, { kind: "drop", fault: "the fee rose" })).toEqual({
      kind: "compose",
      fault: "the fee rose",
    });
  });

  it("records a stake that was sent, and ignores a settlement for any other phase", () => {
    const sent = stakeSettled(staking, { kind: "sent", result: { slot: 0, funding_tx: "ab", shard: [7], state: "pending" }, bondFrom: null });
    expect(sent.kind).toBe("sent");
    expect(stakeSettled(COMPOSE, { kind: "drop", fault: "late" })).toBe(COMPOSE);
  });
});

describe("edited", () => {
  it("returns to compose, and leaves a quote or a stake that is in flight", () => {
    expect(edited(terms(SHARDS, "incorrect password"))).toEqual(COMPOSE);
    expect(edited({ kind: "sent", result: { slot: 0, funding_tx: "ab", shard: [7], state: "pending" }, bondFrom: 1 })).toEqual(
      COMPOSE,
    );
    const quoting = beginQuote(AMOUNT);
    expect(edited(quoting)).toBe(quoting);
  });
});
