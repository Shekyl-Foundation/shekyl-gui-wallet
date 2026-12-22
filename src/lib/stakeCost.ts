import type { StakeQuote } from "../types/staking";

/** What a stake takes from the balance, and which part of it comes back. Atomic units. */
export interface StakeCost {
  /** What leaves the balance, before the privacy amount: the bond, the fees and what is left over. */
  taken: bigint;
  /** Comes back when the stake stops. */
  bond: bigint;
  /** The four fees together. They are spent. */
  fees: bigint;
  /** Money past the bond and its fees, which stays in the stake: an amount the person named can have some. */
  leftOver: bigint;
}

/**
 * The quote's own figures, added up for the headline. Core sends each fee by
 * itself and no total. The bond and the fees stay two figures: one comes back
 * and the other does not, and on a young chain the fees are the larger.
 */
export function stakeCost(quote: StakeQuote): StakeCost {
  const bond = BigInt(quote.bond_total);
  const carried = BigInt(quote.post_fee) + BigInt(quote.release_fee) + BigInt(quote.collect_fee);
  const funding = BigInt(quote.funding_fee);
  const amount = BigInt(quote.amount);
  return {
    taken: amount + funding,
    bond,
    fees: carried + funding,
    leftOver: amount - bond - carried,
  };
}
