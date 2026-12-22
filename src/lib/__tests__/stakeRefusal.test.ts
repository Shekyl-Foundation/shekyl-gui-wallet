import { describe, expect, it } from "vitest";
import { formatSklExact } from "../format";
import { stageRefusalWords, stakeRefusalWords, type ChainClock } from "../stakeRefusal";
import WIRE from "../../test/stakeWire.json";

const CLOCK: ChainClock = { height: 1_000, blockSpacing: 120 };
const NO_CLOCK: ChainClock = { height: null, blockSpacing: 120 };

const refused = (code: string, data?: unknown) => ({ code, message: "the wallet's sentence", data });

describe("stakeRefusalWords", () => {
  // Red edit: show the contract's sentence for every cause.
  it("says what each cause of nothing to stake on waits for", () => {
    const { open, unfinal, unpriced } = WIRE.nothing_to_bond;
    const nothing = (data: object) => stakeRefusalWords(refused("STAKE_NOTHING_TO_BOND", data), "quote", CLOCK);
    expect(nothing(open)).toMatch(/has not filled its first shard/);
    expect(nothing(unfinal)).toMatch(/final from block 1,030, in about 60 minutes/);
    expect(nothing(unpriced)).toMatch(/bonded from block 20,000, in about 26 days.*or choose the shards yourself now/);
  });

  // Red edit: drop the null-height arm of blockWithWait.
  it("gives no time while the node is away or syncing", () => {
    const words = stakeRefusalWords(
      refused("STAKE_NOTHING_TO_BOND", { cause: "unfinal", height: 1_030 }),
      "quote",
      NO_CLOCK,
    );
    expect(words).toMatch(/final from block 1,030\./);
    expect(words).not.toMatch(/about/);
  });

  it("keeps the wallet's sentence for a cause it does not know", () => {
    expect(
      stakeRefusalWords(refused("STAKE_NOTHING_TO_BOND", { cause: "new_one", height: null }), "quote", CLOCK),
    ).toBe("the wallet's sentence");
  });

  // The contract's own sentence counts atomic units. Red edit: show it.
  it("names a shortfall in SKL, and a fee that rose under the shown terms", () => {
    const short = refused("STAKE_AMOUNT_CANNOT_BOND", { required: "4750000000", shortfall: "1500000000" });
    expect(stakeRefusalWords(short, "quote", CLOCK)).toBe(
      "A stake needs at least 4.75 SKL at today's network fee, 1.5 SKL more than this. Nothing was sent.",
    );
    expect(stakeRefusalWords(short, "stake", CLOCK)).toMatch(/^The network fee rose after these terms were shown.*4\.75 SKL/);
  });

  // The contract's sentence is "insufficient funds", and the amount shown
  // looks covered. Red edit: show that sentence, or drop the figures.
  it("says how far a balance falls short, and what it must cover", () => {
    const words = (data?: object) => stakeRefusalWords(refused("INSUFFICIENT_FUNDS", data), "stake", CLOCK);
    expect(words(WIRE.funds_short)).toMatch(/^Your balance is 0\.25 SKL short\. It must cover 9\.36 SKL: the amount, the largest privacy amount/);
    expect(words()).toMatch(/^Your balance does not cover this stake.*the network fee\. Nothing was sent/);
  });

  // The sentence is the action that applies. Cancel, Unstake, and Pay all
  // show it. Red edit: name the button that was pressed. Pay would say the
  // stake cannot be cancelled, and Unstake would say nothing is waiting to
  // be paid for.
  it("names the action that applies, for every button that can meet it", () => {
    const { none_open, returning, not_funded, funded, signed } = WIRE.stage_mismatch;
    const said = (data: object) => {
      const err = refused("STAKE_STAGE_MISMATCH", data);
      const byPay = stakeRefusalWords(err, "stake", CLOCK);
      expect(stakeRefusalWords(err, "quote", CLOCK)).toBe(byPay);
      expect(stageRefusalWords(err)).toBe(byPay);
      return byPay;
    };
    expect(said(none_open)).toBe(
      "Nothing is in progress on a stake. Start one under Stake, or see Recently ended under Your stake.",
    );
    expect(said(returning)).toMatch(/still on its way back to your balance/);
    expect(said(not_funded)).toBe("This stake has not been paid for yet. Cancel it under Your stake.");
    expect(said(funded)).toBe("This stake's SKL is already committed. Unstake withdraws it.");
    expect(said(signed)).toMatch(/Wait until the bond confirms or ends/);
    expect(said(not_funded)).not.toMatch(/unstake/i);
    expect(said(funded)).not.toMatch(/cancel/i);
    // A verb this app knows still says what applies when the stage word is new.
    expect(said({ stage: "later", verb: "unstake" })).toBe(said(funded));
    // A wait at a stage this sentence does not know keeps the wallet's words.
    const unread = refused("STAKE_STAGE_MISMATCH", { stage: "later", verb: null });
    expect(stageRefusalWords(unread)).toBeNull();
    expect(stakeRefusalWords(unread, "stake", CLOCK)).toBe("the wallet's sentence");
    const gatheringWait = refused("STAKE_STAGE_MISMATCH", { stage: "gathering", verb: null });
    expect(stageRefusalWords(gatheringWait)).toBeNull();
    // Red edit: route every refusal through the stake copy, which would say the fee rose.
    expect(stageRefusalWords(refused("STAKE_AMOUNT_CANNOT_BOND", { required: "1", shortfall: "1" }))).toBeNull();
    expect(stakeRefusalWords(refused(WIRE.superseded), "stake", CLOCK)).toMatch(
      /^This stake was replaced .* Nothing was agreed to/,
    );
  });

  // Red edit: show the contract's sentence, which names no shard.
  it("names the shard that has not closed", () => {
    expect(
      stakeRefusalWords(refused("SHARD_STILL_OPEN", { shard_id: 9, detail: "shard 9 has not closed yet" }), "stake", CLOCK),
    ).toBe("Shard 9 has not closed yet. Nothing was sent. Take it out of your choice.");
  });

  it("names the shard that is not final", () => {
    expect(
      stakeRefusalWords(refused("SHARD_NOT_FINAL", { shard_id: 7, final_height: 1_030 }), "quote", CLOCK),
    ).toMatch(/^Shard 7 is not final until block 1,030, in about 60 minutes\. Nothing was sent\./);
  });

  it.each([["a plain string"], [refused("WALLET_NOT_SYNCED")], [null]])(
    "keeps the words of a refusal it does not know (%j)",
    (err) => {
      expect(stakeRefusalWords(err, "stake", CLOCK)).toBe(
        err === null ? "null" : typeof err === "string" ? err : "the wallet's sentence",
      );
    },
  );
});

describe("formatSklExact", () => {
  it("shows every digit and no padding", () => {
    expect(formatSklExact("750000000")).toBe("0.75");
    expect(formatSklExact("4000000001")).toBe("4.000000001");
    expect(formatSklExact("10000000000")).toBe("10");
    expect(formatSklExact("0")).toBe("0");
  });
});
