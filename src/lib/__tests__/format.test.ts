import { describe, it, expect } from "vitest";
import {
  checkAmount,
  SklAmountError,
  atomicAmount,
  formatSkl,
  parseSkl,
  SKL_AMOUNT_PATTERN,
  formatSklCompact,
  formatPercent,
  formatMultiplier,
  formatHashRate,
  blockNumberOfCount,
  blocksAsTime,
  coinbaseLockText,
  formatDuration,
  emissionProgress,
} from "../format";

describe("formatSkl", () => {
  it("converts atomic units using 1e9 divisor with 6 decimal truncation", () => {
    expect(formatSkl(5_000_000_000)).toBe("5.000000");
    expect(formatSkl(1_234_567_890)).toBe("1.234567");
    expect(formatSkl(999)).toBe("0.000000");
  });

  it("supports 9-decimal precision", () => {
    expect(formatSkl(1_234_567_891, 9)).toBe("1.234567891");
  });

  it("truncates rather than rounds", () => {
    expect(formatSkl(1_999_999_999)).toBe("1.999999");
  });

  it("handles zero", () => {
    expect(formatSkl(0)).toBe("0.000000");
  });

  it("does not round a string above 2^53 the way JSON number would", () => {
    expect(formatSkl("9007199254740993", 9)).toBe("9007199.254740993");
    const asJsonNumber = JSON.parse("9007199254740993") as number;
    expect(asJsonNumber).toBe(Number.MAX_SAFE_INTEGER + 1);
    expect(formatSkl(asJsonNumber, 9)).toBe("9007199.254740992");
  });
});

describe("formatSklCompact", () => {
  it("formats millions with M suffix", () => {
    expect(formatSklCompact(2_500_000_000_000_000)).toBe("2.50M");
  });

  it("formats thousands with K suffix", () => {
    expect(formatSklCompact(5_000_000_000_000)).toBe("5.00K");
  });

  it("formats small values as regular SKL", () => {
    expect(formatSklCompact(500_000_000)).toBe("0.500000");
  });
});

describe("atomicAmount", () => {
  it("keeps 2^53+1 exact from a decimal string", () => {
    expect(atomicAmount("9007199254740993")).toBe(9007199254740993n);
  });

  it("rejects a non-integer string", () => {
    expect(() => atomicAmount("1.5")).toThrow(/decimal integer/);
  });
});

describe("formatPercent", () => {
  it("converts fixed-point (SCALE=1M) to percentage", () => {
    expect(formatPercent(50_000)).toBe("5.00%");
    expect(formatPercent(1_000_000)).toBe("100.00%");
  });
});

describe("formatMultiplier", () => {
  it("converts fixed-point to Nx format", () => {
    expect(formatMultiplier(1_120_000)).toBe("1.12x");
    expect(formatMultiplier(2_000_000)).toBe("2.00x");
  });
});

describe("formatHashRate", () => {
  it("formats H/s for small values", () => {
    expect(formatHashRate(10)).toBe("10 H/s");
  });

  it("takes a rate, not a difficulty", () => {
    expect(formatHashRate(1200)).toBe("1.20 KH/s");
  });

  it("formats MH/s for medium values", () => {
    expect(formatHashRate(1_000_000)).toBe("1.00 MH/s");
  });

  it("formats GH/s for large values", () => {
    expect(formatHashRate(1_000_000_000)).toBe("1.00 GH/s");
  });
});

describe("formatDuration", () => {
  it("formats hours", () => {
    expect(formatDuration(12)).toBe("12 hours");
  });

  it("formats days", () => {
    expect(formatDuration(72)).toBe("3 days");
  });

  it("formats months", () => {
    expect(formatDuration(24 * 90)).toBe("3 months");
  });

  it("names one of a unit in the singular", () => {
    expect(formatDuration(1)).toBe("1 hour");
    expect(formatDuration(30)).toBe("1 day");
    expect(formatDuration(24 * 40)).toBe("1 month");
  });
});

describe("blocksAsTime", () => {
  it("is the blocks times the spacing, in minutes under two hours", () => {
    expect(blocksAsTime(4, 120)).toBe("8 minutes");
    expect(blocksAsTime(59, 120)).toBe("118 minutes");
  });

  it("is hours, days or months above two hours", () => {
    expect(blocksAsTime(60, 120)).toBe("2 hours");
    expect(blocksAsTime(720, 120)).toBe("1 day");
    expect(blocksAsTime(21_600, 120)).toBe("1 month");
  });

  it("names one minute in the singular, and never less", () => {
    expect(blocksAsTime(1, 60)).toBe("1 minute");
    expect(blocksAsTime(1, 10)).toBe("1 minute");
  });
});

describe("emissionProgress", () => {
  it("calculates percentage of max supply", () => {
    const generated = String(1_000_000_000 * 1_000_000_000);
    const progress = emissionProgress(generated);
    expect(progress).toBeGreaterThan(0);
    expect(progress).toBeLessThanOrEqual(100);
  });

  it("returns 0 for empty input", () => {
    expect(emissionProgress("")).toBe(0);
  });
});

describe("parseSkl", () => {
  it("is exact at and beyond 2^53 atomic units", () => {
    // 2^53 + 1 atomic: the first value a JS number cannot hold.
    expect(parseSkl("9007199.254740993")).toBe(9007199254740993n);
    expect(parseSkl("4294967296")).toBe(4294967296n * 1_000_000_000n);
  });

  it("pads short fractions and accepts a bare integer", () => {
    expect(parseSkl("1.5")).toBe(1_500_000_000n);
    expect(parseSkl("12")).toBe(12_000_000_000n);
    expect(parseSkl("12.")).toBe(12_000_000_000n);
    expect(parseSkl("0.000000001")).toBe(1n);
  });

  it("refuses what it cannot represent rather than truncating", () => {
    for (const bad of ["0.0000000001", "", "abc", "-1", ".5", "1e9", "1,5"]) {
      expect(() => parseSkl(bad), bad).toThrow(RangeError);
    }
  });

  it("round-trips through formatSkl at full precision", () => {
    for (const s of ["0.000000001", "1.5", "9007199.254740993"]) {
      expect(formatSkl(parseSkl(s), 9)).toBe(
        s.includes(".") ? s.padEnd(s.indexOf(".") + 1 + 9, "0") : `${s}.000000000`,
      );
    }
  });
});

describe("SKL_AMOUNT_PATTERN", () => {
  it("is the same grammar parseSkl accepts", () => {
    const pattern = new RegExp(`^(?:${SKL_AMOUNT_PATTERN})$`);
    for (const s of ["12", "12.", "1.5", "0.000000001", "9007199.254740993"]) {
      expect(pattern.test(s), s).toBe(true);
      expect(() => parseSkl(s), s).not.toThrow();
    }
    for (const s of ["0.0000000001", ".5", "-1", "1e9", "1,5", ""]) {
      expect(pattern.test(s), s).toBe(false);
      expect(() => parseSkl(s), s).toThrow(RangeError);
    }
  });
});

describe("blockNumberOfCount", () => {
  it("is no block for an empty count", () => {
    expect(blockNumberOfCount(0)).toBeNull();
  });

  it("is genesis for one block", () => {
    expect(blockNumberOfCount(1)).toBe(0);
  });

  it("is the newest block's number", () => {
    expect(blockNumberOfCount(1200)).toBe(1199);
  });
});

describe("coinbaseLockText", () => {
  it("reads the window and its time at the constants' spacing", () => {
    expect(coinbaseLockText({ coinbase_lock_window: 60, block_spacing: 120 })).toBe(
      "60 blocks (about 2 hours)",
    );
    expect(coinbaseLockText({ coinbase_lock_window: 10, block_spacing: 60 })).toBe(
      "10 blocks (about 10 minutes)",
    );
  });

  it("names nothing while the constants are unread", () => {
    expect(coinbaseLockText(null)).toBeNull();
  });
});

/**
 * **The amount rule forms apply as the field changes is the wallet's own:
 * more than zero, within `u64`, at most nine decimals.** An empty field is
 * no amount and no complaint. Red edit: accept zero in `checkAmount`.
 */
describe("checkAmount", () => {
  it.each([
    ["1.5", 1_500_000_000n],
    ["0.000000001", 1n],
    ["12.", 12_000_000_000n],
    ["18446744073.709551615", 18_446_744_073_709_551_615n],
  ])("takes %s", (typed, atomic) => {
    expect(checkAmount(typed)).toEqual({ atomic, words: null });
  });

  it.each([
    ["0", "The amount must be more than zero."],
    ["0.000", "The amount must be more than zero."],
    ["-1", "Type an amount in SKL, such as 1.5."],
    ["abc", "Type an amount in SKL, such as 1.5."],
    [".5", "Type an amount in SKL, such as 1.5."],
    ["1.0000000001", "An amount has at most 9 digits after the point."],
    ["18446744073.709551616", "That amount is more than the wallet can hold."],
  ])("refuses %s, saying why", (typed, words) => {
    expect(checkAmount(typed)).toEqual({ atomic: null, words });
  });

  it("an empty field is no amount and no complaint", () => {
    expect(checkAmount("")).toEqual({ atomic: null, words: null });
    expect(checkAmount("   ")).toEqual({ atomic: null, words: null });
  });
});

/**
 * **`parseSkl` names why it refused, so a form says it without a second
 * parser.** A non-decimal is `not-an-amount`; a decimal finer than an
 * atomic unit is `too-precise`. Red edit: throw `not-an-amount` for both.
 */
describe("parseSkl's refusals", () => {
  it.each([
    ["abc", "not-an-amount"],
    ["-1", "not-an-amount"],
    [".5", "not-an-amount"],
    ["1.2.3", "not-an-amount"],
    ["1.0000000001", "too-precise"],
  ])("%s is %s", (typed, fault) => {
    let thrown: unknown;
    try {
      parseSkl(typed);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(SklAmountError);
    expect(thrown).toBeInstanceOf(RangeError);
    expect((thrown as SklAmountError).fault).toBe(fault);
  });
});
