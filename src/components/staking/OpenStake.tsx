import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import StakeTerms from "./StakeTerms";
import { useChainClock } from "../../hooks/useChainClock";
import { refusalCode, stakeRefusalWords } from "../../lib/stakeRefusal";
import {
  STAKE_AMOUNT_CANNOT_BOND,
  STAKE_SUPERSEDED,
  WAITING_STAKE,
  type StakeQuote,
} from "../../types/staking";

/**
 * What the person can do with the stake that waits to be funded (shekyl-core
 * `MARKET_STAKE_ENTRY.md` SL-D11, SL-D19): cancel it, and, when the wallet
 * asks for their agreement again, read its terms as they are now and agree.
 *
 * Cancelling asks the node nothing, so the panel keeps this on the page when
 * its own read is refused.
 *
 * Nothing here writes to the console: the terms name the shards of a bond
 * (SL-D12).
 */
export default function OpenStake({
  asks,
  onChanged,
  onCancelled,
}: {
  asks: boolean;
  onChanged: () => void;
  onCancelled: () => void;
}) {
  const clock = useChainClock();
  const [quote, setQuote] = useState<StakeQuote | null>(null);
  const [busy, setBusy] = useState<"quoting" | "confirming" | "cancelling" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Agreed to here. The wallet sends on its own, so the row reads as it did
  // until that is done, and would seem to ask again.
  const [agreed, setAgreed] = useState(false);

  const run = async (doing: NonNullable<typeof busy>, work: () => Promise<void>) => {
    if (busy !== null) return;
    setError(null);
    setBusy(doing);
    try {
      await work();
    } catch (e) {
      setError(stakeRefusalWords(e, doing === "quoting" ? "quote" : "stake", clock));
      // These terms can no longer be had: only new ones can go on.
      const code = refusalCode(e);
      if (code === STAKE_AMOUNT_CANNOT_BOND || code === STAKE_SUPERSEDED) setQuote(null);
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
      setAgreed(true);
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
      {asks && quote !== null && !elsewhere && (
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
        {asks && quote === null && (
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void onQuote()}>
            {busy === "quoting" && <Loader2 className="h-4 w-4 animate-spin" />}
            See the terms
          </button>
        )}
        <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void onCancel()}>
          {busy === "cancelling" && <Loader2 className="h-4 w-4 animate-spin" />}
          Cancel this stake
        </button>
      </div>
      {asks && agreed && quote === null && !error && (
        <p role="status" className="text-emerald-200">
          You agreed, and the wallet is sending the SKL. This can take a few minutes. If it still asks after that, see
          the terms again: they may have changed.
        </p>
      )}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
