import type { CandidateRecipe } from "./shardPreview";

/**
 * One row of `list_shards` (the node's `shard_coverage`).
 * Ranking uses join-adjusted scarcity; the GUI shows `expected_profit_atomic`.
 * That field is a decimal string of atomic units so values above 2^53 stay
 * exact across the Tauri JSON edge, or `null` when the node has not
 * estimated it.
 */
export interface ShardCoverageRow {
  shard_id: number;
  bonded_count: number;
  /** `null` while the node has not priced this shard; `0` means nobody serves it. */
  served_count: number | null;
  freeze_height: number;
  join_scarcity_micro: number;
  expected_profit_atomic: string | null;
}

/**
 * A shard that has closed and is not final yet: it can be neither bonded nor
 * fetched until the chain reaches `final_height`.
 */
export interface UnfinalShardRow {
  shard_id: number;
  closing_height: number;
  final_height: number;
}

/**
 * Full coverage list. `frozen_count === 0` is an honest empty, not a fault.
 * `budget_atomic` and `sigma_work_milli` are `null` before the first
 * settlement pass. Each shard's `expected_profit_atomic` is `null` when the
 * node has no estimate for it; the page reads that per shard.
 */
export interface ShardCoverageList {
  as_of_height: number;
  leaf_count: number;
  frozen_count: number;
  settled_epoch: number;
  budget_atomic: string | null;
  sigma_work_milli: number | null;
  shards: ShardCoverageRow[];
  unfinal_shards: UnfinalShardRow[];
}

/**
 * The wallet contract's `GetShardViewResult`: one closed shard's aggregate,
 * answered by the wallet's daemon after a real fetch from a holder
 * (shekyl-core `docs/design/SHARD_VIEW_FETCH.md`). Every field is a
 * deterministic function of the shard; `close_height` is the cache key's
 * second half — a view whose close height moved is a view across a reorg.
 */
export interface ShardView {
  shard_id: number;
  shard_hash: string;
  archival_len: number;
  block_count: number;
  tx_count: number;
  output_count: number;
  coinbase_output_count: number;
  time_range_seconds: number;
  close_height: number;
}

/** `get_shard_view` on this edge: the view plus the candidate.v1 render. */
export interface ShardViewRender {
  view: ShardView;
  png_base64: string;
  recipe: CandidateRecipe;
  cache_key: string;
}

/**
 * The contract codes a card shows (rule 82). These are `get_shard_view`'s
 * own. `DAEMON_SYNCING`, from `catchingUp`, is the other state a card shows:
 * the node is too far behind to ask a holder. Anything else is a fault with
 * the wallet's own sentence.
 */
export const SHARD_STILL_OPEN = "SHARD_STILL_OPEN";
/** Closed, and not final until a later block. */
export const SHARD_NOT_FINAL = "SHARD_NOT_FINAL";
/** Final, and nobody has bonded it. */
export const SHARD_NO_HOLDER = "SHARD_NO_HOLDER";
/** Holders were asked and none served it this time. */
export const SHARD_UNAVAILABLE = "SHARD_UNAVAILABLE";
/** The node is already fetching a shard, and fetches one at a time. */
export const SHARD_VIEW_BUSY = "SHARD_VIEW_BUSY";
/** The node's own Tor is down, so no holder was asked. It says nothing about the shard. */
export const SHARD_NODE_TOR_DOWN = "SHARD_NODE_TOR_DOWN";
export const SHARD_VIEW_NOT_OFFERED = "SHARD_VIEW_NOT_OFFERED";

/** Bond holdings cap (`ArchivalBondValue::kMaxHoldings`). */
export const MAX_HOLDINGS_SHARDS = 4096;

/**
 * Cards mounted at once on the operator gallery. Selection lives in session
 * state for the full coverage set; this only bounds DOM / observers.
 */
export const GALLERY_PAGE_SIZE = 36;
