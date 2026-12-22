import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import { CancelStakeButton } from "./CancelStake";
import StakeTerms from "./StakeTerms";
import { useChainClock } from "../../hooks/useChainClock";
import { describeError } from "../../lib/errors";
import { refusalCode, stageRefusalWords, stakeRefusalWords, type ChainClock } from "../../lib/stakeRefusal";
import {
  STAKE_AMOUNT_CANNOT_BOND,
  STAKE_STAGE_MISMATCH,
  STAKE_SUPERSEDED,
  WAITING_STAKE,
  type StakeQuote,
} from "../../types/staking";

/** What the ready stake is doing. Quote, agreement and cancel share one lock. */
type StakeStep = "quoting" | "confirming" | "cancelling";

/**
 * The stake whose shards are held and that asks for agreement again
 * (shekyl-core `MARKET_STAKE_ENTRY.md` SL-D19): read its terms as they are
 * now, agree, or cancel it.
 *
 * Nothing here writes to the console: the terms name the shards of a bond
 * (SL-D12).
 */
export default function OpenStake({
  onChanged,
  onCancelled,
}: {
  onChanged: () => void;
  onCancelled: () => void;
}) {
  const clock = useChainClock();
  const [quote, setQuote] = useState<StakeQuote | null>(null);
  const [busy, setBusy] = useState<StakeStep | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (doing: StakeStep, work: () => Promise<void>) => {
    if (busy !== null) return;
    setError(null);
    setBusy(doing);
    try {
      await work();
    } catch (err) {
      setError(stepWords(err, doing, clock));
      const code = refusalCode(err);
      if (code === STAKE_STAGE_MISMATCH) {
        // The stake has moved on from asking: its terms go, and the panel
        // reads where it is now.
        setQuote(null);
        onChanged();
      } else if (doing !== "cancelling" && (code === STAKE_AMOUNT_CANNOT_BOND || code === STAKE_SUPERSEDED)) {
        // These terms can no longer be had: only new ones can go on.
        setQuote(null);
      }
    } finally {
      setBusy(null);
    }
  };

  const onQuote = () =>
    run("quoting", async () => setQuote(await invoke<StakeQuote>("stake_quote", { choice: WAITING_STAKE })));
  const onConfirm = (amount: string) =>
    run("confirming", async () => {
      await invoke("stake_confirm", { amount });
      setQuote(null);
      onChanged();
    });
  const onCancel = () =>
    run("cancelling", async () => {
      await invoke("stake_cancel");
      setQuote(null);
      onCancelled();
    });

  // This app makes market stakes only, and its terms are written for one.
  const elsewhere = quote !== null && quote.posture !== "market";
  return (
    <div className="mt-2 space-y-2">
      {quote !== null && !elsewhere && (
        <StakeTerms
          quote={quote}
          clock={clock}
          agreeing={busy === "confirming"}
          agree="Pay for this stake"
          onAgree={() => void onConfirm(quote.amount)}
          onBack={() => setQuote(null)}
        />
      )}
      {elsewhere && (
        <p className="text-amber-200">
          This stake keeps every shard there is, more as the chain grows, and it never earns. It was not made in this
          app, so it cannot be agreed to here. Agree to it with &quot;stake confirm&quot; in shekyl-cli, or cancel it.
        </p>
      )}
      <div className="flex gap-2">
        {quote === null && (
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void onQuote()}>
            {busy === "quoting" && <Loader2 className="h-4 w-4 animate-spin" />}
            See the terms
          </button>
        )}
        <CancelStakeButton
          cancelling={busy === "cancelling"}
          disabled={busy !== null}
          onCancel={() => void onCancel()}
        />
      </div>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

/** A quote or an agreement speaks as a stake. Cancelling speaks as a stage. */
function stepWords(err: unknown, doing: StakeStep, clock: ChainClock): string {
  if (doing === "cancelling") return stageRefusalWords(err) ?? describeError(err);
  return stakeRefusalWords(err, doing === "quoting" ? "quote" : "stake", clock);
}
