import type { ChainConstants } from "../types/daemon";

const ATOMIC_PER_SKL = 1_000_000_000n;
const MILLION_SKL_ATOMIC = 1_000_000n * ATOMIC_PER_SKL;
const THOUSAND_SKL_ATOMIC = 1_000n * ATOMIC_PER_SKL;
const ATOMIC_DIVISOR = 1e9;
const FIXED_POINT_SCALE = 1_000_000;
const MAX_SUPPLY = 4_294_967_296;
const ATOMIC_INTEGER = /^-?\d+$/;

/** Atomic units from the Tauri wire (`string` / `bigint`) or remaining JSON-number DTOs. */
export type AtomicAmount = bigint | string | number;

export function atomicAmount(atomic: AtomicAmount): bigint {
  if (typeof atomic === "bigint") {
    return atomic;
  }
  if (typeof atomic === "string") {
    const t = atomic.trim();
    if (!ATOMIC_INTEGER.test(t)) {
      throw new RangeError(`atomic amount is not a decimal integer: ${atomic}`);
    }
    return BigInt(t);
  }
  if (!Number.isFinite(atomic)) {
    throw new RangeError("atomic amount is not finite");
  }
  return BigInt(Math.trunc(atomic));
}

function formatHundredths(hundredths: bigint): string {
  const sign = hundredths < 0n ? "-" : "";
  const abs = hundredths < 0n ? -hundredths : hundredths;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${sign}${whole}.${frac}`;
}

/** Fractional digits in one SKL: an atomic unit is 10^-9 SKL. */
export const SKL_DECIMALS = 9;
/**
 * The grammar of a typed SKL amount, for an `<input pattern>`: digits, then
 * optionally a point and up to `SKL_DECIMALS` digits. `parseSkl` accepts
 * exactly this grammar (a longer fraction is its `too-precise` refusal);
 * the "is the same grammar parseSkl accepts" test holds the two together.
 */
export const SKL_AMOUNT_PATTERN = `\\d+(\\.\\d{0,${SKL_DECIMALS}})?`;
/** Digits, then optionally a point and digits: a decimal, at any precision. */
const DECIMAL_INPUT = /^(\d+)(?:\.(\d*))?$/;

/**
 * Why `parseSkl` refused a typed amount: it is not a decimal at all, or it
 * is one with more fractional digits than an atomic unit has.
 */
export type SklAmountFault = "not-an-amount" | "too-precise";

/** `parseSkl`'s refusal, naming its `fault` for a form to say. */
export class SklAmountError extends RangeError {
  readonly fault: SklAmountFault;
  constructor(fault: SklAmountFault, text: string) {
    super(
      fault === "too-precise"
        ? `more than ${SKL_DECIMALS} decimals: ${JSON.stringify(text)}`
        : `not an SKL amount: ${JSON.stringify(text)}`,
    );
    this.name = "SklAmountError";
    this.fault = fault;
  }
}

/**
 * Parse a user-typed SKL amount into atomic units, losslessly.
 *
 * The send boundary carries amounts as decimal strings of atomic units, the
 * same convention as every other large atomic value on the Tauri wire
 * (`ShardCoverageRow.expected_profit_atomic`), so a balance above 2^53 reaches
 * Rust as the decimal the user typed and never as a rounded `number`.
 *
 * Accepts `"12"`, `"12."`, `"0.5"`; not `".5"` (a leading digit is required,
 * as `SKL_AMOUNT_PATTERN` says). More than `SKL_DECIMALS` fractional digits is
 * a RangeError: the extra digits cannot be represented, and silently
 * truncating them would send a different amount than the one typed. Every
 * refusal is a `SklAmountError` naming which of the two it is.
 */
export function parseSkl(text: string): bigint {
  const m = DECIMAL_INPUT.exec(text.trim());
  if (!m) {
    throw new SklAmountError("not-an-amount", text);
  }
  const [, whole, frac = ""] = m;
  if (frac.length > SKL_DECIMALS) {
    throw new SklAmountError("too-precise", text);
  }
  return BigInt(whole) * ATOMIC_PER_SKL + BigInt(frac.padEnd(SKL_DECIMALS, "0"));
}

/** The most atomic units an amount can carry: the wallet's `u64`. */
const MAX_ATOMIC = (1n << 64n) - 1n;

/**
 * A typed amount as a form reads it while the person types. `atomic` is the
 * amount when it can be sent or asked for. `words` says what is wrong with
 * it, or is `null` when nothing is typed yet: an empty field holds the
 * action back without scolding.
 */
export type AmountCheck = { atomic: bigint; words: null } | { atomic: null; words: string | null };

/** What a form says for each of `parseSkl`'s refusals. */
const AMOUNT_FAULT_WORDS: Readonly<Record<SklAmountFault, string>> = {
  "not-an-amount": "Type an amount in SKL, such as 1.5.",
  "too-precise": `An amount has at most ${SKL_DECIMALS} digits after the point.`,
};

/**
 * The amount rule every form applies as the field changes, so an action is
 * never offered for an amount the wallet will refuse. `parseSkl` is the one
 * parser; the bounds are the wallet's own `validate_amount` (more than
 * zero) and its `u64` wire. The wallet's check stays the final word: this
 * only says the refusal sooner.
 */
export function checkAmount(text: string): AmountCheck {
  if (text.trim().length === 0) return { atomic: null, words: null };
  let atomic: bigint;
  try {
    atomic = parseSkl(text);
  } catch (e) {
    if (e instanceof SklAmountError) return { atomic: null, words: AMOUNT_FAULT_WORDS[e.fault] };
    throw e;
  }
  if (atomic === 0n) return { atomic: null, words: "The amount must be more than zero." };
  if (atomic > MAX_ATOMIC) return { atomic: null, words: "That amount is more than the wallet can hold." };
  return { atomic, words: null };
}

export function formatSkl(atomic: AtomicAmount, precision: 6 | 9 = 6): string {
  const n = atomicAmount(atomic);
  const sign = n < 0n ? "-" : "";
  const abs = n < 0n ? -n : n;
  const whole = abs / ATOMIC_PER_SKL;
  const frac = (abs % ATOMIC_PER_SKL)
    .toString()
    .padStart(9, "0")
    .slice(0, precision);
  return `${sign}${whole}.${frac}`;
}

/** Every digit of an amount and no padding: "0.75", "4.000000001", "2". */
export function formatSklExact(atomic: AtomicAmount): string {
  return formatSkl(atomic, SKL_DECIMALS).replace(/\.?0+$/, "");
}

export function formatSklCompact(atomic: AtomicAmount): string {
  const n = atomicAmount(atomic);
  const abs = n < 0n ? -n : n;
  if (abs >= MILLION_SKL_ATOMIC) {
    return `${formatHundredths((n * 100n) / MILLION_SKL_ATOMIC)}M`;
  }
  if (abs >= THOUSAND_SKL_ATOMIC) {
    return `${formatHundredths((n * 100n) / THOUSAND_SKL_ATOMIC)}K`;
  }
  return formatSkl(n);
}

export function formatPercent(fixedPoint: number, scale = FIXED_POINT_SCALE): string {
  const pct = (fixedPoint / scale) * 100;
  return `${pct.toFixed(2)}%`;
}

export function formatMultiplier(fixedPoint: number, scale = FIXED_POINT_SCALE): string {
  const value = fixedPoint / scale;
  return `${value.toFixed(2)}x`;
}

/** A rate in hashes per second, scaled to its largest whole unit. */
export function formatHashRate(hashRate: number): string {
  if (hashRate >= 1e12) return `${(hashRate / 1e12).toFixed(2)} TH/s`;
  if (hashRate >= 1e9) return `${(hashRate / 1e9).toFixed(2)} GH/s`;
  if (hashRate >= 1e6) return `${(hashRate / 1e6).toFixed(2)} MH/s`;
  if (hashRate >= 1e3) return `${(hashRate / 1e3).toFixed(2)} KH/s`;
  return `${hashRate.toFixed(0)} H/s`;
}

/** `n` of `unit`, singular for exactly one. */
function counted(n: number, unit: string): string {
  return n === 1 ? `1 ${unit}` : `${n} ${unit}s`;
}

export function formatDuration(hours: number): string {
  if (hours >= 24 * 30) return counted(Math.round(hours / (24 * 30)), "month");
  if (hours >= 24) return counted(Math.round(hours / 24), "day");
  return counted(Math.round(hours), "hour");
}

/**
 * A count of blocks as the time it takes: the count times core's target
 * block spacing, in minutes under two hours and in hours, days or months
 * above. Blocks arrive at the target on average, so this is the estimate a
 * person reads ("3 minutes", never "1.5 blocks"; rule 81). Never under a
 * minute: a wait of any blocks is not "now".
 */
export function blocksAsTime(blocks: number, blockSpacing: number): string {
  return secondsAsTime(blocks * blockSpacing);
}

/** Seconds in the same words as {@link blocksAsTime}. */
export function secondsAsTime(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 120 ? counted(minutes, "minute") : formatDuration(minutes / 60);
}

export function emissionProgress(generatedCoins: string): number {
  const generated = parseInt(generatedCoins, 10) || 0;
  const supply = generated / ATOMIC_DIVISOR;
  return Math.min((supply / MAX_SUPPLY) * 100, 100);
}

/**
 * The tooltip every block number carries. Blocks are numbered from 0, so a
 * block's number is one less than the count of blocks up to and including it.
 */
export const BLOCK_NUMBER_TIP =
  "The number of a block. Blocks are numbered from 0, the genesis block, so block 1,199 is the newest of 1,200 blocks.";

/**
 * The block number of the last block a count covers: a count of blocks (the
 * wallet's synced height, a scan's exclusive frontier) shown as the newest
 * block it includes. `null` for 0: no block yet. The one place a count
 * becomes a block number.
 */
export function blockNumberOfCount(count: number): number | null {
  return count > 0 ? count - 1 : null;
}

/**
 * How long a mined reward waits before it can be spent: core's lock window
 * and the time it takes at core's block spacing, both constants of this
 * build (`get_chain_constants`, known without the node). `null` only while
 * the constants are unread.
 */
export function coinbaseLockText(constants: ChainConstants | null): string | null {
  if (constants === null) return null;
  const lock = constants.coinbase_lock_window;
  return `${lock.toLocaleString()} blocks (about ${blocksAsTime(lock, constants.block_spacing)})`;
}
