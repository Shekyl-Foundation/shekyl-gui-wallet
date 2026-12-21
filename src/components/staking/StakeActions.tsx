import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { contractCode, contractSentence, describeError } from "../../lib/errors";
import { parseSkl } from "../../lib/format";

/**
 * What one Return, Unstake, or Collect says. The three kinds cannot show
 * together: a wait is a contract refusal the wallet finishes, a fault is
 * any other refusal, and done is a move that completed.
 */
type MoveNotice = { kind: "done" | "wait" | "fault"; text: string };

function done(text: string): MoveNotice {
  return { kind: "done", text };
}

function fault(err: unknown): MoveNotice {
  return { kind: "fault", text: describeError(err) };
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

interface SealedReceipt {
  tx_hash: string;
  verdict: "BROADCAST" | "ALREADY_IN_CHAIN";
  confirmed_height?: number;
}

/**
 * `unstake`: the stop of a serving stake, or a stake withdrawn before it
 * was sent. Neither sends a transaction.
 */
type UnstakeReceipt =
  | { verdict: "STOPPED"; onion_down: boolean }
  | { verdict: "WITHDRAWN" };

/** What an unstake says, by its verdict. */
function unstakeNote(result: UnstakeReceipt): string {
  switch (result.verdict) {
    case "STOPPED": {
      const stopped = result.onion_down
        ? "Your stake stopped and will not be served again."
        : "Your stake stopped and will not be served again, though it had not finished going offline when this answer came.";
      return `${stopped} ${walletReleases("The wallet")}`;
    }
    case "WITHDRAWN":
      return "Your stake had not been sent yet, so it was withdrawn. Nothing was posted, and its funds come back to this wallet by themselves.";
  }
}

type CollectReceipt =
  | {
      status: "SWEPT";
      tx_hash: string;
      swept: string;
      remainder: string;
      another_pool_remains: boolean;
    }
  | { status: "NOTHING_LEFT" };

/** The contract's refusal of a collect while the stake's last claims are unsettled. */
const COLLECT_CLAIMS_OWED = "COLLECT_CLAIMS_OWED";

/**
 * What this window adds to that refusal's sentence. The contract says the
 * wallet returns the funds; it does not say to leave this wallet open.
 */
const COLLECT_WAIT_NEXT = "Keep it open; there is no need to collect again.";

/**
 * `COLLECT_CLAIMS_OWED` as a wait whose text is the contract sentence plus
 * the next step, or null when `err` is any other failure. A code with no
 * sentence stays a fault: the page does not invent the contract's words.
 */
function collectClaimsWait(err: unknown): MoveNotice | null {
  if (contractCode(err) !== COLLECT_CLAIMS_OWED) return null;
  const sentence = contractSentence(err);
  if (sentence === null) return null;
  return { kind: "wait", text: `${sentence} ${COLLECT_WAIT_NEXT}` };
}

function collectNote(result: CollectReceipt): string {
  if (result.status === "NOTHING_LEFT") return "Nothing left to collect.";
  const immature = result.remainder !== "0";
  const another = result.another_pool_remains;
  if (immature && another) {
    return "This pass was sent. Some funds are not spendable yet, and released funds from another stake still remain. Collect again after this confirms.";
  }
  if (another) {
    return "This pass was sent. Released funds from another stake still remain. Collect again after this confirms.";
  }
  if (immature) {
    return "This pass was sent. Some funds are not spendable yet. Collect again after this confirms.";
  }
  return "Collection sent. Once it confirms, nothing further remains.";
}

/**
 * Return, unstake, and collect. A new stake is the Stake card's; each
 * stake is funded once, when it is made (`SINGLE_STAKE_ENTRY.md` SV-Q1).
 */
export default function StakeActions() {
  const [returnAmount, setReturnAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<MoveNotice | null>(null);
  const [confirmUnstake, setConfirmUnstake] = useState(false);

  const clear = () => setNotice(null);

  const doReturn = async () => {
    clear();
    let atomic: bigint;
    try {
      atomic = parseSkl(returnAmount);
    } catch (err) {
      setNotice(fault(err));
      return;
    }
    if (atomic === 0n) {
      setNotice(fault("The amount must be greater than zero."));
      return;
    }
    setBusy(true);
    try {
      const result = await invoke<SealedReceipt>("drain", { amount: atomic.toString() });
      setNotice(
        done(
          result.verdict === "ALREADY_IN_CHAIN"
            ? `An earlier return is already confirmed (${result.tx_hash}).`
            : `Return sent (${result.tx_hash}). It arrives in your balance after confirmation.`,
        ),
      );
      setReturnAmount("");
    } catch (err) {
      setNotice(fault(err));
    } finally {
      setBusy(false);
    }
  };

  const doUnstake = async () => {
    clear();
    setBusy(true);
    try {
      const result = await invoke<UnstakeReceipt>("unstake");
      setNotice(done(unstakeNote(result)));
      setConfirmUnstake(false);
    } catch (err) {
      setNotice(fault(err));
    } finally {
      setBusy(false);
    }
  };

  const doCollect = async () => {
    clear();
    setBusy(true);
    try {
      const result = await invoke<CollectReceipt>("collect_unstaked");
      setNotice(done(collectNote(result)));
    } catch (err) {
      setNotice(collectClaimsWait(err) ?? fault(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-4">
      <h2 className="text-sm font-semibold text-purple-200">Move funds</h2>
      <p className="text-xs text-purple-300">
        Return brings staking funds back to this wallet. Unstake stops your
        stake for good; {walletReleases("the wallet")} Collect asks for them at
        once, after the release confirms.
      </p>

      <div className="space-y-2">
        <p className="text-xs font-semibold text-purple-200">Return</p>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <label className="text-xs font-medium text-purple-200" htmlFor="stake-return-amount">
              Amount to return (SKL)
            </label>
            <input
              id="stake-return-amount"
              className="input"
              inputMode="decimal"
              placeholder="Amount (SKL)"
              value={returnAmount}
              onChange={(e) => setReturnAmount(e.target.value)}
              disabled={busy}
            />
          </div>
          <button type="button" className="btn btn-ghost" disabled={busy || returnAmount.length === 0} onClick={() => void doReturn()}>
            Return
          </button>
        </div>
      </div>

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
