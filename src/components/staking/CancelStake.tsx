import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import { describeError } from "../../lib/errors";
import { stageRefusalWords } from "../../lib/stakeRefusal";

/**
 * End the stake that waits to be funded (shekyl-core `MARKET_STAKE_ENTRY.md`
 * SL-D11). It asks the node nothing, so it stays on the page when the read
 * is refused and while the shards are still being fetched.
 *
 * The button is the same one the ready stake shows beside its terms: those
 * three actions share one lock, so the agreement renders this button itself.
 */
export function CancelStakeButton({
  cancelling,
  disabled,
  onCancel,
}: {
  /** This cancel is on its way. */
  cancelling: boolean;
  disabled: boolean;
  onCancel: () => void;
}) {
  return (
    <button type="button" className="btn btn-ghost" disabled={disabled} onClick={onCancel}>
      {cancelling && <Loader2 className="h-4 w-4 animate-spin" />}
      Cancel this stake
    </button>
  );
}

/** The wallet's sentence, except a stage mismatch, which names this app's button. */
function cancelWords(err: unknown): string {
  return stageRefusalWords(err) ?? describeError(err);
}

export default function CancelStake({ onCancelled }: { onCancelled: () => void }) {
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onCancel = async () => {
    if (cancelling) return;
    setError(null);
    setCancelling(true);
    try {
      await invoke("stake_cancel");
      onCancelled();
    } catch (err) {
      setError(cancelWords(err));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="space-y-2">
      <CancelStakeButton cancelling={cancelling} disabled={cancelling} onCancel={() => void onCancel()} />
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
