/**
 * What a stake commits to, in the wallet contract's three ways
 * (`StakeChoiceParams`): money, disk space, or named shards.
 */
export type StakeChoice =
  | { amount: string }
  | { archival_size: number }
  | { shard: number[] };

/** The choice that names nothing: a quote of the stake that waits to be funded. */
export const WAITING_STAKE = {};

/**
 * The contract's `StakeQuoteResult`: the terms shown before a stake is
 * made. A choice of money or disk space draws its shards afresh on every
 * call, so a stake sends this reply's own `shard` and `amount`. Amounts
 * are decimal atomic units.
 */
export interface StakeQuote {
  /** `market`, or `support-complete-tree` for a stake made outside this app. */
  posture: string;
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

/** The contract's `StakeResult`: the stake is saved, and nothing is sent yet. */
export interface StakeResult {
  slot: number;
  shard: number[];
  state: string;
}

/** The contract codes a quote and a stake refuse with that the page words itself. */
export const STAKE_NOTHING_TO_BOND = "STAKE_NOTHING_TO_BOND";
export const STAKE_AMOUNT_CANNOT_BOND = "STAKE_AMOUNT_CANNOT_BOND";
export const INSUFFICIENT_FUNDS = "INSUFFICIENT_FUNDS";
/** A staking action used at another stage: `data` is `{ stage, verb }`. */
export const STAKE_STAGE_MISMATCH = "STAKE_STAGE_MISMATCH";
export const STAKE_SUPERSEDED = "STAKE_SUPERSEDED";
/**
 * The wallet's staking records did not load at its open: nothing about its
 * stakes can be read or done in this session, and a refresh does not lift
 * it. `data` is `{ cause }`, `unreadable` or `conflicting`.
 */
export const STAKE_RECORDS_UNLOADED = "STAKE_RECORDS_UNLOADED";

/** The states of a stake not yet funded, as `get_staking_view` names them. */
export const GATHERING = "gathering";
export const READY = "ready";
