import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useDaemon } from "../context/useDaemon";
import type { StandingRefusal } from "../types/daemon";

interface Props {
  /** Why every read is refused, and what ends it (`WalletStatus.refusal`). */
  refusal: StandingRefusal;
  className?: string;
}

/**
 * A refusal every read meets: its words, and "Connect again" when that
 * ends it, which asks the node anew once its operator, or the person, has
 * acted. The wallet never asks again on its own, so this is never said as
 * a wait or a reconnection. A refusal only a restart ends is said in its
 * words alone: connecting again cannot help, so it is not offered.
 */
export default function NodeRefusal({ refusal, className = "" }: Props) {
  const { refresh } = useDaemon();
  const [connecting, setConnecting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function connectAgain() {
    setConnecting(true);
    setFailed(null);
    try {
      await invoke("reconnect_node");
      refresh();
    } catch (e) {
      setFailed(String(e));
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className={`space-y-2 ${className}`}>
      <p role="alert" className="break-words">
        {refusal.words}
      </p>
      {refusal.remedy === "connect_again" && (
        <>
          {failed && <p className="text-amber-200">{failed}</p>}
          <button
            type="button"
            onClick={() => void connectAgain()}
            disabled={connecting}
            className="btn btn-secondary"
          >
            {connecting ? "Connecting..." : "Connect again"}
          </button>
        </>
      )}
    </div>
  );
}
