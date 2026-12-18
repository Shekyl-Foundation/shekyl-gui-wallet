import { describe, expect, it } from "vitest";
import { fetchSummary, finalHeight } from "../shardFetch";

describe("fetchSummary", () => {
  it("is core's sentence, or null when the refusal carries none", () => {
    const detail = "2 holders tried in 3 attempts: no answer in time; no answer in time; did not have the shard";
    expect(fetchSummary({ code: "SHARD_UNAVAILABLE", message: "m", data: { detail } })).toBe(detail);
    for (const bad of [undefined, null, {}, { detail: "" }, { detail: 7 }]) {
      expect(fetchSummary({ code: "SHARD_UNAVAILABLE", message: "m", data: bad })).toBeNull();
    }
    expect(fetchSummary("text")).toBeNull();
  });
});

describe("finalHeight", () => {
  it("is the block, or null when the refusal names none", () => {
    expect(finalHeight({ data: { final_height: 1588 } })).toBe(1588);
    for (const bad of [{}, { final_height: "1588" }, { final_height: -1 }, { final_height: 1.5 }]) {
      expect(finalHeight({ data: bad })).toBeNull();
    }
    expect(finalHeight("text")).toBeNull();
  });
});
