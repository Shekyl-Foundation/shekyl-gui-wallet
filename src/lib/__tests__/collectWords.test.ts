import { describe, expect, it } from "vitest";
import { COLLECT_ASK, COLLECT_FUNDS_REMAIN } from "../collectWords";

describe("collect words", () => {
  /**
   * Collect is offered at once, and the wallet also does it while open.
   * Red edit: drop "while it is open", or bring back a wait for the last rewards.
   */
  it("says the wallet collects by itself while it is open", () => {
    expect(COLLECT_ASK).toContain("while it is open");
    expect(COLLECT_ASK).not.toMatch(/last rewards|keep it open/i);
  });

  /**
   * Funds a pass left are collected later, after this pass confirms.
   * Red edit: say the funds are another stake's, or drop "once this pass confirms".
   */
  it("says to collect what remains once this pass confirms", () => {
    expect(COLLECT_FUNDS_REMAIN).toContain("while it is open");
    expect(COLLECT_FUNDS_REMAIN).toContain("once this pass confirms");
    expect(COLLECT_FUNDS_REMAIN).not.toMatch(/another stake/i);
  });
});
