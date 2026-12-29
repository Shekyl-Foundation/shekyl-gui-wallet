import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { COLLECT_ASK, COLLECT_FUNDS_REMAIN } from "../../lib/collectWords";
import { describeError } from "../../lib/errors";
import { stageRefusalWords } from "../../lib/stakeRefusal";

/**
 * What one Unstake or Collect says. The three kinds cannot show
 * together: a wait is a transaction the node has not checked yet, a fault
 * is any refusal, and done is a move that completed.
 * A done or wait move may carry `follows`, the funds a collect left,
 * shown under the move. A fault is one sentence.
 */
type FundsLeft = typeof COLLECT_FUNDS_REMAIN;

type MoveNotice =
  | { kind: "fault"; text: string }
  | { kind: "done" | "wait"; text: string; follows: FundsLeft | null };

function done(text: string, follows: FundsLeft | null = null): MoveNotice {
  return { kind: "done", text, follows };
}

function fault(err: unknown): MoveNotice {
  return { kind: "fault", text: describeError(err) };
}

/**
 * A Collect the node has and has not checked yet (`queued`). It is never
 * called sent. The wallet offers it again only while it is open, so the
 * text promises no more than that.
 */
function queued(txHash: string): string {
  return `Collection delivered to your node (${txHash}). It will check it once it has caught up or is free; you don't need to send it again. While this wallet is open, it offers the same transaction until your node has checked it. If the network never takes it, the funds become free to move again.`;
}

/** The tone for a move's notice. A wait uses the status tone. */
function noticeClass(kind: MoveNotice["kind"]): string {
  switch (kind) {
    case "done":
      return "text-emerald-200";
    case "wait":
      return "text-purple-200";
    case "fault":
      return "text-red-300";
  }
}

/** The move, then its second fact when it has one. A fault is one sentence. */
function MoveNoticeText({ notice }: { notice: MoveNotice }) {
  const tone = `text-xs ${noticeClass(notice.kind)}`;
  const follows = notice.kind === "fault" ? null : notice.follows;
  return (
    <div className="space-y-1">
      <p className={tone}>{notice.text}</p>
      {follows !== null && <p className={tone}>{follows}</p>}
    </div>
  );
}

/**
 * The stop's follow-through, after "The wallet" or "the wallet". The
 * card, the confirmation, and the result share it, including the
 * condition that the return runs only while this wallet is open.
 */
const RELEASE_THEN_RETURN =
  "releases it when its cooldown ends, then brings the funds back by itself. It can do that only while it is open.";

function walletReleases(lead: "The wallet" | "the wallet"): string {
  return `${lead} ${RELEASE_THEN_RETURN}`;
}

/**
 * `unstake`: the stop of a serving stake, or a stake withdrawn before it
 * was sent. Neither sends a transaction.
 */
type UnstakeReceipt =
  | { verdict: "stopped"; onion_down: boolean }
  | { verdict: "withdrawn" };

/** What an unstake says, by its verdict. */
function unstakeNote(result: UnstakeReceipt): string {
  switch (result.verdict) {
    case "stopped": {
      const stopped = result.onion_down
        ? "Your stake stopped and will not be served again."
        : "Your stake stopped and will not be served again, though it had not finished going offline when this answer came.";
      return `${stopped} ${walletReleases("The wallet")}`;
    }
    case "withdrawn":
      return "Your stake's bond had not been posted yet, so it was withdrawn. Nothing was posted, and its funds come back to this wallet by themselves.";
  }
}

type CollectReceipt =
  | {
      status: "swept" | "queued";
      tx_hash: string;
      swept: string;
      another_pool_remains: boolean;
    }
  | { status: "nothing-left" };

function collectNotice(result: CollectReceipt): MoveNotice {
  if (result.status === "nothing-left") return done("Nothing left to collect.");
  const follows = result.another_pool_remains ? COLLECT_FUNDS_REMAIN : null;
  switch (result.status) {
    case "swept":
      return done(
        follows === null ? "Collection sent. Once it confirms, nothing further remains." : "This pass was sent.",
        follows,
      );
    case "queued":
      return { kind: "wait", text: queued(result.tx_hash), follows };
  }
}

/**
 * Unstake and collect. A new stake is the Stake card's; each
 * stake is funded once, when it is made (`SINGLE_STAKE_ENTRY.md` SV-Q1).
 */
export default function StakeActions() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<MoveNotice | null>(null);
  const [confirmUnstake, setConfirmUnstake] = useState(false);

  const clear = () => setNotice(null);

  const doUnstake = async () => {
    clear();
    setBusy(true);
    try {
      const result = await invoke<UnstakeReceipt>("unstake");
      setNotice(done(unstakeNote(result)));
      setConfirmUnstake(false);
    } catch (err) {
      setNotice({ kind: "fault", text: stageRefusalWords(err) ?? describeError(err) });
    } finally {
      setBusy(false);
    }
  };

  const doCollect = async () => {
    clear();
    setBusy(true);
    try {
      const result = await invoke<CollectReceipt>("collect_unstaked");
      setNotice(collectNotice(result));
    } catch (err) {
      setNotice(fault(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-4">
      <h2 className="text-sm font-semibold text-purple-200">Move funds</h2>
      <p className="text-xs text-purple-300">
        Rewards stay with the stake and come back with its funds when it ends.
        Unstake stops your stake for good; {walletReleases("the wallet")} {COLLECT_ASK}
      </p>

      <div className="space-y-2">
        <p className="text-xs font-semibold text-purple-200">Unstake</p>
        {!confirmUnstake ? (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmUnstake(true)}>
            Unstake
          </button>
        ) : (
          <div className="space-y-2 text-xs text-amber-100">
            <p>
              Unstake stops this stake for good: it is not served again, and
              staking again later means a new stake. {walletReleases("The wallet")} If
              your stake has not been sent yet, this withdraws it instead: nothing
              is posted, and its funds come back to this wallet by themselves.
            </p>
            <div className="flex gap-2">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void doUnstake()}>
                Unstake permanently
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmUnstake(false)}>
                Keep stake
              </button>
            </div>
          </div>
        )}
      </div>

      <div>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void doCollect()}>
          Collect
        </button>
      </div>

      {notice && <MoveNoticeText notice={notice} />}
    </div>
  );
}
