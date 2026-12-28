import { describe, expect, it } from "vitest";
import { contractCode, contractSentence } from "../errors";

describe("contract refusal", () => {
  it("reads the code and the sentence from one refusal", () => {
    const refusal = { code: "COLLECT_DUST_REMAINDER", message: "too small to move" };
    expect(contractCode(refusal)).toBe("COLLECT_DUST_REMAINDER");
    expect(contractSentence(refusal)).toBe("too small to move");
  });

  it("is null for anything that is not that refusal", () => {
    expect(contractCode("nope")).toBeNull();
    expect(contractCode(new Error("boom"))).toBeNull();
    expect(contractCode(null)).toBeNull();
    expect(contractCode({ message: "no code" })).toBeNull();
    expect(contractCode({ code: "", message: "empty code" })).toBeNull();
    expect(contractSentence("nope")).toBeNull();
    expect(contractSentence({ code: "X", message: "   " })).toBeNull();
    // An empty code is still a string, so the sentence reader keeps its message.
    expect(contractSentence({ code: "", message: "empty code" })).toBe("empty code");
  });
});
