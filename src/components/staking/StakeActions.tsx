import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { describeError } from "../../lib/errors";
import { stageRefusalWords } from "../../lib/stakeRefusal";

/**
 * What one Unstake or Collect says. The three kinds cannot show
 * together: a wait is a transaction the node has not checked yet, a fault
 * is any refusal, and done is a move that completed.
 */
type MoveNotice = { kind: "done" | "wait" | "fault"; text: string };

function done(text: string): MoveNotice {
  return { kind: "done", text };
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

/**
 * What a pass leaves to collect, or null when nothing further remains. A
 * pass drains one slot's exit keys and may not take all of them: another
 * slot can still hold funds, or this slot can hold outputs still maturing,
 * waiting on the tree, or past the input limit. The page names none of those; it
 * says funds remain and who collects them.
 */
function whatRemains(anotherPool: boolean): string | null {
  return anotherPool
    ? "Some released funds are not collected yet. The wallet collects them by itself while it is open, or you can collect again later."
    : null;
}

function collectNotice(result: CollectReceipt): MoveNotice {
  if (result.status === "nothing-left") return done("Nothing left to collect.");
  const remains = whatRemains(result.another_pool_remains);
  switch (result.status) {
    case "swept":
      return done(
        remains === null
          ? "Collection sent. Once it confirms, nothing further remains."
          : `This pass was sent. ${remains}`,
      );
    case "queued": {
      const text = queued(result.tx_hash);
      return { kind: "wait", text: remains === null ? text : `${text} ${remains}` };
    }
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
        Unstake stops your stake for good; {walletReleases("the wallet")}{" "}
        Collect asks for them at once, after the release confirms.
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

      {notice && <p className={`text-xs ${noticeClass(notice.kind)}`}>{notice.text}</p>}
    </div>
  );
}
