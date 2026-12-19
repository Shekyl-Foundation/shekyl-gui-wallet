/**
 * What a stake commits to, in the wallet contract's three ways
 * (`GetStakeQuoteParams`): money, disk space, or named shards.
 */
export type StakeChoice =
  | { amount: string }
  | { storage_bytes: number }
  | { shard_ids: number[] };

/**
 * The contract's `GetStakeQuoteResult`: the terms shown before a stake is
 * made. A choice of money or disk space draws its shards afresh on every
 * call, so a stake sends this reply's own `shard_ids` and `amount`. Amounts
 * are decimal atomic units.
 */
export interface StakeQuote {
  shard_ids: number[];
  storage_bytes: number;
  bond: string;
  post_fee: string;
  release_fee: string;
  amount: string;
  cover_min: string;
  cover_max: string;
  cooldown_epochs: number;
  epoch_blocks: number;
  slash_missed_epochs: number;
  slash_window_epochs: number;
  /** One epoch's pay, or `null` while it is not known. */
  expected_pay: string | null;
  /** The first block that can carry the bond, or `null` when one can now. */
  admissible_height: number | null;
}

/** The contract's `StakeResult`. */
export interface StakeResult {
  slot: number;
  funding_tx: string;
  shard_ids: number[];
  state: string;
}

/** The contract codes a quote and a stake refuse with that the page words itself. */
export const STAKE_NOTHING_TO_BOND = "STAKE_NOTHING_TO_BOND";
export const STAKE_AMOUNT_CANNOT_BOND = "STAKE_AMOUNT_CANNOT_BOND";
