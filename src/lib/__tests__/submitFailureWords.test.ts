import { describe, it, expect } from "vitest";
import { submitFailureWords, type SendError } from "../../types/send";

const refused = (reservation: SendError["reservation"], cause?: string): SendError => ({
  code: "SUBMIT_REJECTED",
  message: "the reason",
  reservation,
  data: cause === undefined ? undefined : { cause },
});

describe("submitFailureWords", () => {
  // Red edit: give every held refusal the general advice, and a wallet that
  // is behind is told to confirm again into the same refusal.
  it.each([
    ["stale_root", /^The reason\. Nothing was sent\. Wait until the top of the wallet says Synced, then confirm again/],
    ["reference_too_recent", /^The reason\. Nothing was sent\. Wait a few minutes, then confirm again/],
    ["reference_not_found", /^The reason\. Nothing was sent\. Your node may be behind: wait/],
  ])("tells a send held over %s what to wait for", (cause, words) => {
    expect(submitFailureWords(refused("held", cause))).toMatch(words);
    expect(submitFailureWords(refused("held", cause))).toMatch(/or cancel to release the funds\.$/);
  });

  // Red edit: say only the reason for a send that is gone.
  it.each(["fee_too_low", "malformed", "consensus_rule", "unrecognized"])(
    "says a send refused for %s is over and can be rebuilt",
    (cause) => {
      expect(submitFailureWords(refused("gone", cause))).toBe(
        "The reason. Nothing was sent, and the funds are released. Review the payment again to rebuild it.",
      );
    },
  );

  // Red edit: drop the arm, and the person is told to pay a second time.
  it("sends the person to their history when the money is spent elsewhere", () => {
    const words = submitFailureWords(refused("gone", "double_spend_conflict"));
    expect(words).toMatch(/check Transactions before you pay again/);
    expect(words).not.toMatch(/rebuild/);
  });

  // Red edit: let the cause pick the advice before the reservation does.
  it("never lets the cause say where the reservation stands", () => {
    expect(submitFailureWords(refused("gone", "stale_root"))).not.toMatch(/confirm again/);
    expect(submitFailureWords(refused("held", "fee_too_low"))).toMatch(/Confirm to try again, or cancel/);
    expect(submitFailureWords(refused("in-flight", "stale_root"))).toBe(
      "The reason. Refresh your balance and check Transactions before trying again.",
    );
  });

  it.each([undefined, "a_cause_from_a_later_core"])("gives the general advice for the cause %s", (cause) => {
    expect(submitFailureWords(refused("held", cause))).toMatch(/Confirm to try again, or cancel/);
    expect(submitFailureWords(refused("gone", cause))).toMatch(/Review the payment again/);
  });

  it("adds no second full stop, and leaves other failures as they are", () => {
    expect(submitFailureWords({ ...refused("held"), message: "It failed." })).toMatch(/^It failed\. Nothing/);
    expect(submitFailureWords({ code: "X", message: "m", reservation: "gone" })).toBe("m");
    expect(submitFailureWords("a string")).toBe("a string");
  });
});
