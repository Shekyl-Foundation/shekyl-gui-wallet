/** Bytes in a gigabyte, as disks are sold. */
const BYTES_PER_GB = 1_000_000_000n;
const GB_DECIMALS = 9;
const GB_INPUT = /^(\d+)(?:\.(\d*))?$/;

/** A typed amount of disk space, read while the person types (as `checkAmount`). */
export type StorageCheck = { bytes: number; words: null } | { bytes: null; words: string | null };

/** Gigabytes as typed, in whole bytes. An empty field says nothing. */
export function checkGigabytes(text: string): StorageCheck {
  const typed = text.trim();
  if (typed.length === 0) return { bytes: null, words: null };
  const m = GB_INPUT.exec(typed);
  if (!m || (m[2] ?? "").length > GB_DECIMALS) {
    return { bytes: null, words: "Type a size in gigabytes, such as 500 or 0.5." };
  }
  const bytes = BigInt(m[1]) * BYTES_PER_GB + BigInt((m[2] ?? "").padEnd(GB_DECIMALS, "0"));
  if (bytes === 0n) return { bytes: null, words: "The size must be more than zero." };
  // The reply's sizes are JSON numbers, exact up to here: 9 million GB.
  if (bytes > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { bytes: null, words: "That size is more than a stake can use." };
  }
  return { bytes: Number(bytes), words: null };
}

/** Bytes as gigabytes, to the megabyte. Never "0.000 GB" for something. */
export function formatGigabytes(bytes: number): string {
  if (bytes > 0 && bytes < 1_000_000) return "under 0.001 GB";
  return `${(bytes / 1e9).toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} GB`;
}
