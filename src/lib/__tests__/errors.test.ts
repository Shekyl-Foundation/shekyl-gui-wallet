import { describe, expect, it } from "vitest";
import { contractSentence } from "../errors";

describe("contract refusal", () => {
  it("reads the sentence from a refusal", () => {
    expect(contractSentence({ code: "COLLECT_DUST_REMAINDER", message: "too small to move" })).toBe(
      "too small to move",
    );
  });

  it("is null for anything that is not that refusal", () => {
    expect(contractSentence("nope")).toBeNull();
    expect(contractSentence(new Error("boom"))).toBeNull();
    expect(contractSentence(null)).toBeNull();
    expect(contractSentence({ message: "no code" })).toBeNull();
    expect(contractSentence({ code: "X", message: "   " })).toBeNull();
    // An empty code is still a string, so the sentence reader keeps its message.
    expect(contractSentence({ code: "", message: "empty code" })).toBe("empty code");
  });
});
