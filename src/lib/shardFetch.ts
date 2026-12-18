/**
 * What the wallet contract's refusal of a picture (`get_shard_view`) carries
 * beside its code and sentence.
 */
function dataOf(err: unknown): Record<string, unknown> {
  const data = typeof err === "object" && err !== null ? (err as { data?: unknown }).data : undefined;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
}

/**
 * A `SHARD_UNAVAILABLE` refusal's account of the fetch, in core's words: how
 * many holders were tried, in how many attempts, and how each attempt ended,
 * in order. `null` when the refusal carries none.
 */
export function fetchSummary(err: unknown): string | null {
  const { detail } = dataOf(err);
  return typeof detail === "string" && detail !== "" ? detail : null;
}

/** The block a `SHARD_NOT_FINAL` archive is final from, or `null`. */
export function finalHeight(err: unknown): number | null {
  const { final_height } = dataOf(err);
  return typeof final_height === "number" && Number.isSafeInteger(final_height) && final_height >= 0
    ? final_height
    : null;
}
