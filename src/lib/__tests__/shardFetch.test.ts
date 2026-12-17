import { describe, expect, it } from "vitest";
import { fetchFailure, finality, outcomeWords, triedWords } from "../shardFetch";

const data = {
  shard_id: 2,
  holders: 2,
  attempts: 3,
  outcomes: ["timeout", "timeout", "missing"],
  detail: "Two holders were asked and neither sent the archive.",
};

describe("fetchFailure", () => {
  it("keeps holders and attempts apart, and the outcomes in order", () => {
    const failure = fetchFailure({ code: "SHARD_UNAVAILABLE", message: "m", data });
    expect(failure).toEqual({
      summary: data.detail,
      holders: 2,
      attempts: 3,
      outcomes: ["timeout", "timeout", "missing"],
    });
    expect(failure && triedWords(failure)).toBe("3 attempts, 2 holders");
    expect(triedWords({ summary: "", holders: 1, attempts: 1, outcomes: [] })).toBe("1 attempt, 1 holder");
  });

  it("is null for a refusal without the whole explanation, never a guessed count", () => {
    for (const bad of [
      undefined,
      null,
      { detail: "x" },
      { ...data, holders: "2" },
      { ...data, attempts: -1 },
      { ...data, outcomes: ["timeout", 7] },
      { ...data, detail: undefined },
    ]) {
      expect(fetchFailure({ code: "SHARD_UNAVAILABLE", message: "m", data: bad })).toBeNull();
    }
    expect(fetchFailure("text")).toBeNull();
  });
});

describe("outcomeWords", () => {
  it("says a known outcome in plain words and never shows an unknown word", () => {
    expect(outcomeWords("timeout")).toBe("timed out");
    expect(outcomeWords("missing")).toBe("did not have this archive");
    for (const unknown of ["new-word", "constructor", ""]) {
      expect(outcomeWords(unknown)).toBe("failed for another reason");
    }
  });
});

describe("finality", () => {
  it("reads both heights, or neither", () => {
    expect(finality({ data: { final_height: 1588, current_height: 1000 } })).toEqual({
      finalHeight: 1588,
      currentHeight: 1000,
    });
    expect(finality({ data: { final_height: 1588 } })).toBeNull();
    expect(finality("text")).toBeNull();
  });
});
