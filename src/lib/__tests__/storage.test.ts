import { describe, expect, it } from "vitest";
import { checkGigabytes, formatGigabytes } from "../storage";

describe("checkGigabytes", () => {
  // Red edit: multiply a parsed float, and 0.000000015 loses its last byte.
  it.each([
    ["500", 500_000_000_000],
    ["0.5", 500_000_000],
    [" 1. ", 1_000_000_000],
    ["0.000000015", 15],
    ["0.003000001", 3_000_001],
    ["9007199.254740991", Number.MAX_SAFE_INTEGER],
  ])("reads %s as whole bytes", (text, bytes) => {
    expect(checkGigabytes(text)).toEqual({ bytes, words: null });
  });

  it("says nothing about an empty field", () => {
    expect(checkGigabytes("  ")).toEqual({ bytes: null, words: null });
  });

  it.each(["0", "0.0", "-1", "1e3", "500 GB", "1,5", "0.0000000001", "9007199.254740992"])(
    "refuses %s with words",
    (text) => {
      const check = checkGigabytes(text);
      expect(check.bytes).toBeNull();
      expect(check.words).not.toBeNull();
    },
  );
});

describe("formatGigabytes", () => {
  it("never shows something as nothing", () => {
    expect(formatGigabytes(24_000_000)).toBe("0.024 GB");
    expect(formatGigabytes(12_288_000_000)).toBe("12.288 GB");
    expect(formatGigabytes(999_999)).toBe("under 0.001 GB");
  });
});
