import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { describeError } from "../../lib/errors";
import { parseSkl } from "../../lib/format";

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
    case "STOPPED":
      return result.onion_down
        ? "Your stake stopped and will not be served again. The wallet releases it when its cooldown ends, then brings the funds back by itself. It can do that only while it is open."
        : "Your stake stopped and will not be served again, though it had not finished going offline when this answer came. The wallet releases it when its cooldown ends, then brings the funds back by itself. It can do that only while it is open.";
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

function isClaimsOwed(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === COLLECT_CLAIMS_OWED;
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
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmUnstake, setConfirmUnstake] = useState(false);

  const clear = () => {
    setError(null);
    setNotice(null);
  };

  const doReturn = async () => {
    clear();
    let atomic: bigint;
    try {
      atomic = parseSkl(returnAmount);
    } catch (err) {
      setError(describeError(err));
      return;
    }
    if (atomic === 0n) {
      setError("The amount must be greater than zero.");
      return;
    }
    setBusy(true);
    try {
      const result = await invoke<SealedReceipt>("drain", { amount: atomic.toString() });
      setNotice(
        result.verdict === "ALREADY_IN_CHAIN"
          ? `An earlier return is already confirmed (${result.tx_hash}).`
          : `Return sent (${result.tx_hash}). It arrives in your balance after confirmation.`,
      );
      setReturnAmount("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const doUnstake = async () => {
    clear();
    setBusy(true);
    try {
      const result = await invoke<UnstakeReceipt>("unstake");
      setNotice(unstakeNote(result));
      setConfirmUnstake(false);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const doCollect = async () => {
    clear();
    setBusy(true);
    try {
      const result = await invoke<CollectReceipt>("collect_unstaked");
      setNotice(collectNote(result));
    } catch (err) {
      // A wait the wallet ends by itself, so it does not read as a failure.
      if (isClaimsOwed(err)) {
        setNotice(
          "Your stake's last rewards are still being claimed. Once they confirm, the wallet brings them back with your bond by itself. Keep it open; there is no need to collect again.",
        );
      } else {
        setError(describeError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-4">
      <h2 className="text-sm font-semibold text-purple-200">Move funds</h2>
      <p className="text-xs text-purple-300">
        Return brings staking funds back to this wallet. Unstake stops your
        stake for good; the wallet releases it when its cooldown ends, then
        brings the funds back by itself. Collect asks for them at once, after
        the release confirms.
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
              staking again later means a new stake. The wallet releases it
              when its cooldown ends, then brings the funds back to this wallet
              by itself. If your stake has not been sent yet, this withdraws it
              instead: nothing is posted, and its funds come back to this wallet by themselves.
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

      {error && <p className="text-xs text-red-300">{error}</p>}
      {notice && <p className="text-xs text-emerald-200">{notice}</p>}
    </div>
  );
}
