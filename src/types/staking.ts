/**
 * What a stake commits to, in the wallet contract's three ways
 * (`StakeChoiceParams`): money, disk space, or named shards.
 */
export type StakeChoice =
  | { amount: string }
  | { archival_size: number }
  | { shard: number[] };

/**
 * The contract's `StakeQuoteResult`: the terms shown before a stake is
 * made. A choice of money or disk space draws its shards afresh on every
 * call, so a stake sends this reply's own `shard` and `amount`. Amounts
 * are decimal atomic units.
 */
export interface StakeQuote {
  shard: number[];
  /** Bytes. */
  archival_size: number;
  bond_total: string;
  post_fee: string;
  release_fee: string;
  /** Collecting the released bond. The stake carries it, as it does the other two. */
  collect_fee: string;
  /** The least fee of the send that funds the stake, paid beside `amount`. Spending several coins costs more. */
  funding_fee: string;
  amount: string;
  padding_min: string;
  padding_max: string;
  /** Counted from the start of the last epoch served. */
  cooldown_blocks: number;
  epoch_blocks: number;
  slash_failure_count: number;
  slash_epoch_count: number;
  /** One epoch's pay, or `null` while it is not known. */
  profit: string | null;
  /** The first block that can carry the bond, or `null` when one can now. */
  admissible_height: number | null;
}

/** The contract's `StakeResult`. */
export interface StakeResult {
  slot: number;
  funding_tx: string;
  shard: number[];
  state: string;
}

/** The contract codes a quote and a stake refuse with that the page words itself. */
export const STAKE_NOTHING_TO_BOND = "STAKE_NOTHING_TO_BOND";
export const STAKE_AMOUNT_CANNOT_BOND = "STAKE_AMOUNT_CANNOT_BOND";
export const STAKE_SCAN_BEHIND = "STAKE_SCAN_BEHIND";
