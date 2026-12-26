import { describe, it, expect } from "vitest";
import { stakeReturnedDetail } from "../stakeReturnedWords";

describe("stakeReturnedDetail", () => {
  /**
   * The wallet retries a return only while it is open: the retry runs on chain advances. Every
   * sentence that promises a retry says so, so nobody closes the wallet believing it is handled.
   * Red edit: drop "while it is open" from the failed or abandoned sentence.
   */
  it("promises a retry only while the wallet is open", () => {
    for (const state of ["FAILED", "DROPPED", "ABANDONED"] as const) {
      expect(stakeReturnedDetail(state, "0.01 SKL", false)).toMatch(
        /the wallet sends (it|your stake) back again on its own while it is open\.$/,
      );
    }
  });

  /**
   * An abandoned return either confirms later or is sent again; an unwatched one shows where it
   * stands once the wallet sees the stake again. Neither reads as final.
   */
  it("says what happens next to an abandoned or unwatched return", () => {
    expect(stakeReturnedDetail("ABANDONED", "0.01 SKL", false)).toBe(
      "You told the wallet to stop tracking this return. If the network confirms it later, it will show as Confirmed. If it never does, the wallet sends your stake back again on its own while it is open.",
    );
    expect(stakeReturnedDetail("UNWATCHED", "0.01 SKL", false)).toBe(
      "This wallet can no longer see the stake this return moved, so it cannot tell whether the return reached the chain. Once it sees it again, this row shows where the return stands.",
    );
  });

  /** Held applies to a pending return only; a confirmed one reads as arrived either way. */
  it("reads a held return as held only while it is pending", () => {
    expect(stakeReturnedDetail("CONFIRMED", "0.01 SKL", true)).toBe(
      "Your stake came back to this wallet. Network fee: 0.01 SKL.",
    );
  });
});
