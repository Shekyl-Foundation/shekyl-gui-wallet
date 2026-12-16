import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLatestRead } from "../hooks/useLatestRead";
import { catchingUp, catchingUpWords, type CatchingUp } from "../lib/catchingUp";
import { describeError } from "../lib/errors";
import { atomicAmount, blocksAsTime, formatSkl } from "../lib/format";
import { useChainConstants } from "../hooks/useChainConstants";
import type { Balance } from "../types/daemon";

/** Shown in place of a staking figure the engine could not read (absent on the wire). */
const STAKING_UNAVAILABLE =
  "The wallet's staking state could not be read, so this figure is unavailable — it is not zero. Your spendable balance is unaffected.";

/**
 * How often to re-read the balance. Every figure moves as blocks arrive and
 * as the wallet catches up: syncing and incoming money becomes spendable,
 * a send leaves outgoing. The transaction history reads on the same beat.
 */
const REFRESH_MS = 15_000;

type BalanceRead =
  | { kind: "loading" }
  | { kind: "ready"; balance: Balance }
  | { kind: "catching-up"; state: CatchingUp }
  | { kind: "fault"; message: string };

/**
 * One figure's three render states: no figure (still loading, or the read
 * failed) is a dash, a present amount is formatted SKL, and an amount the wire
 * left absent is "Unavailable" — never a zero (rule 82: a non-value is not a
 * value). `precision` 9 keeps dust visible where dust is the whole point.
 */
function figure(atomic: string | undefined, read: BalanceRead, precision: 6 | 9 = 6): string {
  if (read.kind !== "ready") return "— SKL";
  if (atomic === undefined) return "Unavailable";
  return `${formatSkl(atomic, precision)} SKL`;
}

/**
 * The contract's `get_balance` at a glance. The headline is `balance`
 * (spendable + syncing + incoming); the grid shows each leg once, money still
 * syncing under Spendable when there is any, with the
 * staking figures beside them, and outgoing sends below. The incoming wait
 * is shown as a time, its blocks times core's block spacing (rule 81). The
 * card re-reads on a beat and when the window regains focus, so money still
 * syncing moves to Spendable without leaving the page. A failed read is
 * shown with a retry, not swallowed into zeros.
 */
export default function BalanceCard() {
  const [read, setRead] = useState<BalanceRead>({ kind: "loading" });
  const constants = useChainConstants();
  /** Reads once, and shows the answer only while it is the latest read. */
  const readBalance = useCallback(async (current: () => boolean) => {
    try {
      const balance = await invoke<Balance>("get_balance");
      if (current()) setRead({ kind: "ready", balance });
    } catch (err: unknown) {
      if (!current()) return;
      const state = catchingUp(err);
      setRead(state ? { kind: "catching-up", state } : { kind: "fault", message: describeError(err) });
    }
  }, []);
  const readNow = useLatestRead(readBalance, REFRESH_MS);

  /** A retry says it is reading again, then reads. */
  const retryBalance = useCallback(() => {
    setRead({ kind: "loading" });
    readNow();
  }, [readNow]);

  useEffect(() => {
    window.addEventListener("focus", readNow);
    return () => window.removeEventListener("focus", readNow);
  }, [readNow]);

  const balance = read.kind === "ready" ? read.balance : undefined;
  const stakingRead = balance?.staked !== undefined;
  const syncing = balance && atomicAmount(balance.syncing) > 0n ? balance.syncing : undefined;
  const unspendable = balance && atomicAmount(balance.unspendable) > 0n ? balance.unspendable : undefined;
  const outgoing = balance && atomicAmount(balance.outgoing) > 0n ? balance.outgoing : undefined;

  return (
    <div className="card space-y-4">
      <div className="flex items-center gap-3">
        <img src="/assets/shekyl_symbol.svg" alt="SKL" className="h-8 w-8" />
        <div>
          <p className="text-xs text-purple-300">Balance</p>
          <p className="text-2xl font-bold text-gold-400">{figure(balance?.balance, read)}</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 border-t border-purple-700/50 pt-4">
        <div>
          <p className="text-xs text-purple-300" title="What a send can use now.">
            Spendable
          </p>
          <p className="text-sm font-semibold text-white">{figure(balance?.spendable, read)}</p>
          {syncing && (
            <p
              className="text-[11px] text-purple-300"
              title="In your balance, but not spendable yet: the wallet is still syncing. It becomes spendable once the wallet has caught up."
              data-testid="syncing"
            >
              + {figure(syncing, read)} still syncing
            </p>
          )}
        </div>
        <div>
          <p
            className="text-xs text-purple-300"
            title="Received and not spendable yet, and the change of your sends in flight."
          >
            Incoming
          </p>
          <p className="text-sm font-semibold text-white">{figure(balance?.incoming, read)}</p>
          {balance?.incoming_wait !== undefined && constants !== null && (
            <p className="text-[11px] text-purple-300" data-testid="incoming-wait">
              first spendable in about {blocksAsTime(balance.incoming_wait, constants.block_spacing)}
            </p>
          )}
        </div>
        <div>
          <p
            className="text-xs text-purple-300"
            title={
              stakingRead
                ? "Bond principal under your confirmed and in-flight bonds. The Staking page shows the legs."
                : STAKING_UNAVAILABLE
            }
          >
            Staked
          </p>
          <p className="text-sm font-semibold text-white">{figure(balance?.staked, read)}</p>
        </div>
        <div>
          <p
            className="text-xs text-purple-300"
            title={stakingRead ? "Emission rewards received and still unspent." : STAKING_UNAVAILABLE}
          >
            Rewards
          </p>
          <p className="text-sm font-semibold text-white">{figure(balance?.claimable_rewards, read)}</p>
        </div>
      </div>

      {outgoing && (
        <p
          className="text-[11px] text-purple-300"
          title="Sends on their way, with their fees. Not in your balance."
          data-testid="outgoing"
        >
          Outgoing: {figure(outgoing, read)}
        </p>
      )}

      {unspendable && (
        <p
          className="text-[11px] text-purple-300"
          title="Received on chain, but this wallet can never spend it. It is counted in no other figure."
          data-testid="unspendable"
        >
          Unspendable: {figure(unspendable, read, 9)}
        </p>
      )}

      {read.kind === "catching-up" && (
        <p className="text-xs text-purple-200" role="status" data-testid="catching-up">
          {catchingUpWords(read.state)}
        </p>
      )}

      {read.kind === "fault" && (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2"
        >
          <p className="text-xs text-red-200">Balance could not be read: {read.message}</p>
          <button
            type="button"
            onClick={retryBalance}
            className="text-xs font-medium text-purple-200 underline underline-offset-2 hover:text-white"
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
