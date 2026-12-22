import { describeError } from "./errors";
import { blocksAsTime, formatSklExact } from "./format";
import {
  INSUFFICIENT_FUNDS,
  STAKE_AMOUNT_CANNOT_BOND,
  STAKE_NOTHING_TO_BOND,
  STAKE_STAGE_MISMATCH,
  STAKE_SUPERSEDED,
} from "../types/staking";
import { SHARD_NOT_FINAL, SHARD_STILL_OPEN } from "../types/shards";

/** What turns a block into a wait: the chain's height now, and its pace. */
export interface ChainClock {
  /** `null` while the node is away or syncing: no time can be given then. */
  height: number | null;
  /** Seconds between blocks, or `null` while unread. */
  blockSpacing: number | null;
}

/** "block 1,588, in about 10 minutes"; the time is left out when not known. */
export function blockWithWait(block: number, clock: ChainClock): string {
  const named = `block ${block.toLocaleString("en-US")}`;
  if (clock.height === null || clock.blockSpacing === null || block <= clock.height) return named;
  return `${named}, in about ${blocksAsTime(block - clock.height, clock.blockSpacing)}`;
}

/** The refusal's code, when it is the contract's. */
export function refusalCode(err: unknown): string | null {
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : null;
}

/** The contract's `data` object, or none when the refusal carries no record. */
function refusalRecord(err: unknown): Record<string, unknown> {
  if (typeof err !== "object" || err === null) return {};
  const data = (err as { data?: unknown }).data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
  return data as Record<string, unknown>;
}

/** Where the contract says the stake stands. A word added later is `unlisted`. */
const STAKE_STAGE_NAMES = ["idle", "gathering", "ready", "pending", "dispatched", "refused"] as const;
type StakeStageName = (typeof STAKE_STAGE_NAMES)[number];
type StakeStage = StakeStageName | "unlisted";

/**
 * The contract's `verb`: the method that applies at that stage.
 * `null` means nothing applies but waiting.
 */
type ApplicableVerb = "stake" | "stake_cancel" | "unstake";

/** A stage mismatch this app can read. The sentence is a function of this alone. */
interface StageMismatch {
  stage: StakeStage;
  verb: ApplicableVerb | null;
}

function stakeStage(value: unknown): StakeStage | null {
  if (typeof value !== "string") return null;
  for (const name of STAKE_STAGE_NAMES) {
    if (value === name) return name;
  }
  return "unlisted";
}

function applicableVerb(value: unknown): ApplicableVerb | null | undefined {
  switch (value) {
    case "stake":
    case "stake_cancel":
    case "unstake":
      return value;
    case null:
      return null;
    default:
      return undefined;
  }
}

/** The contract's `{ stage, verb }`, or `null` when the record is not that pair. */
function readStageMismatch(data: Record<string, unknown>): StageMismatch | null {
  const verb = applicableVerb(data.verb);
  const stage = stakeStage(data.stage);
  if (verb === undefined || stage === null) return null;
  return { stage, verb };
}

/**
 * Why a quote or a stake was refused, and what to do about it. Read from the
 * contract's code and `data`, never from its sentence. A refusal this does
 * not know keeps the wallet's own words.
 */
export function stakeRefusalWords(err: unknown, at: "quote" | "stake", clock: ChainClock): string {
  const data = refusalRecord(err);
  switch (refusalCode(err)) {
    case STAKE_NOTHING_TO_BOND: {
      const height = typeof data.height === "number" ? blockWithWait(data.height, clock) : null;
      if (data.cause === "open") {
        return "There is nothing to stake on yet: the chain has not filled its first shard. Nothing was sent. Try again once the Shards page lists one.";
      }
      if (data.cause === "unfinal" && height !== null) {
        return `There is nothing to stake on yet: no shard is final. The first is final from ${height}. Nothing was sent.`;
      }
      if (data.cause === "unpriced" && height !== null) {
        return `The wallet has no shard to choose for you yet: none has a price. The first can be bonded from ${height}. Nothing was sent. You can wait, or choose the shards yourself now: their bond is posted once a block can carry it.`;
      }
      return describeError(err);
    }
    case STAKE_AMOUNT_CANNOT_BOND: {
      if (typeof data.required !== "string" || typeof data.shortfall !== "string") return describeError(err);
      const required = formatSklExact(data.required);
      return at === "stake"
        ? `The network fee rose after these terms were shown: this stake now needs ${required} SKL. Nothing was sent. See the new terms to go on.`
        : `A stake needs at least ${required} SKL at today's network fee, ${formatSklExact(data.shortfall)} SKL more than this. Nothing was sent.`;
    }
    // `data` is null where the contract has no figures.
    case INSUFFICIENT_FUNDS: {
      const required = data.required;
      const shortfall = data.shortfall;
      const known = typeof required === "string" && typeof shortfall === "string";
      const short = known
        ? `Your balance is ${formatSklExact(shortfall)} SKL short. It must cover ${formatSklExact(required)} SKL`
        : "Your balance does not cover this stake. It must cover more than the amount shown";
      return `${short}: the amount, the largest privacy amount that can be drawn, and the network fee. Nothing was sent. Stake less, or wait until more of your SKL can be spent.`;
    }
    case STAKE_STAGE_MISMATCH:
      return stageRefusalWords(err) ?? describeError(err);
    case STAKE_SUPERSEDED:
      return "This stake was replaced after these terms were shown. Nothing was agreed to. See the terms of the one that waits now.";
    case SHARD_STILL_OPEN:
      return typeof data.shard_id === "number"
        ? `Shard ${data.shard_id} has not closed yet. Nothing was sent. Take it out of your choice.`
        : describeError(err);
    case SHARD_NOT_FINAL:
      return typeof data.shard_id === "number" && typeof data.final_height === "number"
        ? `Shard ${data.shard_id} is not final until ${blockWithWait(data.final_height, clock)}. Nothing was sent. Take it out of your choice, or wait.`
        : describeError(err);
    case null:
    default:
      return describeError(err);
  }
}

/**
 * Why a staking action was used at another stage, in this app's own buttons,
 * or `null` when the refusal is not that one or its record cannot be read.
 * Cancel, Unstake, and Pay all show this sentence, so it names the action
 * that applies and not the button that was pressed. Their other refusals
 * keep the wallet's sentence.
 */
export function stageRefusalWords(err: unknown): string | null {
  if (refusalCode(err) !== STAKE_STAGE_MISMATCH) return null;
  const mismatch = readStageMismatch(refusalRecord(err));
  if (mismatch === null) return null;
  return stageWords(mismatch);
}

/**
 * What applies instead. `verb` is the contract's method, or `null` when
 * there is nothing to do but wait. A wait whose stage is not one this
 * sentence knows returns `null`, and the caller keeps the wallet's words
 * rather than inventing a signed bond.
 */
function stageWords(mismatch: StageMismatch): string | null {
  switch (mismatch.verb) {
    case "stake":
      return "Nothing is in progress on a stake. Start one under Stake, or see Recently ended under Your stake.";
    case "stake_cancel":
      return "This stake has not been paid for yet. Cancel it under Your stake.";
    case "unstake":
      return "This stake's SKL is already committed. Unstake withdraws it.";
    case null:
      return wordsForAWait(mismatch.stage);
  }
}

/** A stake that can only be waited for. The stage says which wait it is. */
function wordsForAWait(stage: StakeStage): string | null {
  switch (stage) {
    case "idle":
      return "No stake is waiting to be paid for. What the last one set aside is still on its way back to your balance.";
    case "pending":
    case "dispatched":
    case "refused":
      return "This stake's SKL is committed and its bond is signed. Wait until the bond confirms or ends.";
    case "gathering":
    case "ready":
    case "unlisted":
      return null;
  }
}
